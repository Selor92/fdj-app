// Sessions et jetons. Une session naît après le MFA ; elle est liée au poste desktop
// quand la connexion vient d'un poste enrôlé. Les jetons de rafraîchissement tournent
// à chaque usage ; la réutilisation d'un jeton consommé révoque la session.
import { randomUUID } from 'node:crypto';
import type { Contexte } from './contexte.js';
import { transaction, type Connexion, type Pool } from './db.js';
import { jetonAleatoire, sha256 } from './securite/aleatoire.js';
import { nonAuthentifie } from './erreurs.js';
import { journaliser } from './audit.js';

export interface PaireJetons {
  jetonAcces: string;
  jetonRafraichissement: string;
  expireDans: number;
  sessionId: string;
}

// Session sans poste (portail web des Admins) : durée max plus courte.
const DUREE_SESSION_SANS_POSTE_SEC = 12 * 3600;

async function emettreRafraichissement(c: Connexion, ctx: Contexte, sessionId: string, finSession: Date): Promise<string> {
  const jeton = jetonAleatoire();
  const expire = new Date(Math.min(Date.now() + ctx.config.dureeJetonRafraichissementSec * 1000, finSession.getTime()));
  await c.query('INSERT INTO jetons_rafraichissement (hash, session_id, expire_le) VALUES (?, ?, ?)', [sha256(jeton), sessionId, expire]);
  return jeton;
}

export async function ouvrirSession(
  ctx: Contexte,
  o: { compteId: string; posteId: string | null; methode: 'totp' | 'passkey'; ip: string; agent?: string },
): Promise<PaireJetons> {
  const id = randomUUID();
  const duree = o.posteId ? ctx.config.dureeSessionSec : Math.min(ctx.config.dureeSessionSec, DUREE_SESSION_SANS_POSTE_SEC);
  const fin = new Date(Date.now() + duree * 1000);
  const jetonRafraichissement = await transaction(ctx.pool, async (c) => {
    await c.query(
      'INSERT INTO sessions (id, compte_id, poste_id, methode_mfa, ip, agent, expire_le) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, o.compteId, o.posteId, o.methode, o.ip, o.agent?.slice(0, 255) ?? null, fin],
    );
    await c.query('UPDATE comptes SET derniere_connexion = NOW(3), echecs_connexion = 0, bloque_jusqu_a = NULL WHERE id = ?', [o.compteId]);
    if (o.posteId) await c.query('UPDATE postes SET derniere_activite = NOW(3) WHERE id = ?', [o.posteId]);
    return emettreRafraichissement(c, ctx, id, fin);
  });
  await journaliser(ctx.pool, { action: 'session.ouverte', resultat: 'ok', acteurId: o.compteId, posteId: o.posteId, cibleType: 'session', cibleId: id, ip: o.ip, details: { methode: o.methode } });
  return { jetonAcces: await ctx.jetons.acces(o.compteId, id), jetonRafraichissement, expireDans: ctx.config.dureeJetonAccesSec, sessionId: id };
}

export async function rafraichir(
  ctx: Contexte,
  jeton: string,
  posteFourni: string | null,
  ip: string,
): Promise<PaireJetons> {
  const h = sha256(jeton);
  const resultat = await transaction(ctx.pool, async (c) => {
    const [j] = await c.query(
      `SELECT j.session_id, j.expire_le, j.utilise_le, s.compte_id, s.poste_id, s.expire_le AS fin_session, s.revoquee_le,
              cp.actif, p.statut AS statut_poste
       FROM jetons_rafraichissement j
       JOIN sessions s ON s.id = j.session_id
       JOIN comptes cp ON cp.id = s.compte_id
       LEFT JOIN postes p ON p.id = s.poste_id
       WHERE j.hash = ? FOR UPDATE`,
      [h],
    );
    if (!j) return { erreur: 'inconnu' as const };
    if (j.utilise_le) {
      // Jeton déjà consommé : quelqu'un d'autre l'a peut-être copié. On coupe la session.
      await revoquerSessions(c, 'id = ?', [j.session_id], 'reutilisation_jeton');
      return { erreur: 'reutilise' as const, j };
    }
    if (j.revoquee_le || new Date(j.expire_le) <= new Date() || new Date(j.fin_session) <= new Date() || !j.actif)
      return { erreur: 'expire' as const, j };
    if (j.poste_id && (j.poste_id !== posteFourni || j.statut_poste !== 'actif')) return { erreur: 'poste' as const, j };
    await c.query('UPDATE jetons_rafraichissement SET utilise_le = NOW(3) WHERE hash = ?', [h]);
    await c.query('UPDATE sessions SET derniere_activite = NOW(3) WHERE id = ?', [j.session_id]);
    const nouveau = await emettreRafraichissement(c, ctx, j.session_id, new Date(j.fin_session));
    return { j, nouveau };
  });

  if ('erreur' in resultat) {
    const j = resultat.j;
    await journaliser(ctx.pool, {
      action: 'jeton.rafraichissement', resultat: 'refus', acteurId: j?.compte_id ?? null, posteId: j?.poste_id ?? null,
      cibleType: 'session', cibleId: j?.session_id ?? null, ip, details: { motif: resultat.erreur },
    });
    throw nonAuthentifie('jeton_invalide', 'Session expirée ou révoquée : reconnecte-toi.');
  }
  const { j, nouveau } = resultat;
  return { jetonAcces: await ctx.jetons.acces(j.compte_id, j.session_id), jetonRafraichissement: nouveau, expireDans: ctx.config.dureeJetonAccesSec, sessionId: j.session_id };
}

/** Révoque les sessions actives qui correspondent au filtre SQL (ex. 'compte_id = ?'). */
export async function revoquerSessions(c: Connexion | Pool, filtre: string, params: unknown[], motif: string): Promise<number> {
  const r = await c.query(
    `UPDATE sessions SET revoquee_le = NOW(3), motif_revocation = ? WHERE revoquee_le IS NULL AND ${filtre}`,
    [motif, ...params],
  );
  return r.affectedRows as number;
}
