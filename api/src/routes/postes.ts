// Postes desktop : un Admin crée le poste et obtient un code à usage unique (24 h) ;
// l'app desktop l'échange contre un secret de poste qu'elle garde chiffré localement.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { journaliser } from '../audit.js';
import { introuvable, nonAuthentifie } from '../erreurs.js';
import { exiger, utilisateur } from '../garde.js';
import { codeEnrolement, jetonAleatoire, normaliserCode, sha256 } from '../securite/aleatoire.js';
import { revoquerSessions } from '../sessions.js';
import { transaction } from '../db.js';

export async function routesPostes(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  const admins = { preHandler: exiger(ctx, 'super_admin', 'admin') };

  app.get('/postes', admins, async () => {
    // Version publiée (mises à jour automatiques) : on signale les postes en retard.
    const [v] = await ctx.pool.query('SELECT version FROM versions_app WHERE publiee = 1 LIMIT 1');
    const publiee: string | null = v?.version ?? null;
    const postes: { versionApp: string | null }[] = await ctx.pool.query(
      `SELECT p.id, p.nom, p.statut, p.plateforme, p.version_app AS versionApp, p.cree_le AS creeLe,
              p.code_expire_le AS codeExpireLe, p.enrole_le AS enroleLe, p.revoque_le AS revoqueLe,
              p.derniere_activite AS derniereActivite, c.nom AS creePar
       FROM postes p LEFT JOIN comptes c ON c.id = p.cree_par
       ORDER BY FIELD(p.statut, 'actif', 'en_attente', 'revoque'), p.nom`,
    );
    return postes.map((p) => ({ ...p, versionPubliee: publiee, aJour: publiee && p.versionApp ? p.versionApp === publiee : null }));
  });

  app.post('/postes', admins, async (req, rep) => {
    const u = utilisateur(req);
    const corps = z.object({ nom: z.string().trim().min(1).max(120) }).parse(req.body);
    const id = randomUUID();
    const code = codeEnrolement();
    const expire = new Date(Date.now() + ctx.config.dureeCodePosteSec * 1000);
    await ctx.pool.query('INSERT INTO postes (id, nom, code_hash, code_expire_le, cree_par) VALUES (?, ?, ?, ?, ?)', [id, corps.nom, sha256(code), expire, u.id]);
    await journaliser(ctx.pool, { action: 'poste.creation', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'poste', cibleId: id, details: { nom: corps.nom } });
    rep.code(201);
    return { id, nom: corps.nom, codeEnrolement: code, expireLe: expire };
  });

  // Appelé par l'app desktop, sans compte : seul le code fait foi.
  app.post('/postes/enroler', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const corps = z.object({ code: z.string().max(20), plateforme: z.string().max(60).optional(), versionApp: z.string().max(40).optional() }).parse(req.body);
    const h = sha256(normaliserCode(corps.code));
    const secret = jetonAleatoire();
    const poste = await transaction(ctx.pool, async (c) => {
      const [p] = await c.query("SELECT id, nom FROM postes WHERE code_hash = ? AND statut = 'en_attente' AND code_expire_le > NOW(3) FOR UPDATE", [h]);
      if (!p) return null;
      await c.query(
        "UPDATE postes SET statut = 'actif', code_hash = NULL, code_expire_le = NULL, secret_hash = ?, plateforme = ?, version_app = ?, enrole_le = NOW(3), derniere_activite = NOW(3) WHERE id = ?",
        [sha256(secret), corps.plateforme ?? null, corps.versionApp ?? null, p.id],
      );
      return p as { id: string; nom: string };
    });
    if (!poste) {
      await journaliser(ctx.pool, { action: 'poste.enrolement', resultat: 'refus', ip: req.ip });
      throw nonAuthentifie('code_invalide', 'Code d’enrôlement incorrect, déjà utilisé ou expiré.');
    }
    await journaliser(ctx.pool, { action: 'poste.enrolement', resultat: 'ok', posteId: poste.id, ip: req.ip, cibleType: 'poste', cibleId: poste.id, details: { plateforme: corps.plateforme ?? null } });
    return { posteId: poste.id, nom: poste.nom, secretPoste: secret };
  });

  app.post('/postes/:id/revoquer', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const r = await ctx.pool.query(
      "UPDATE postes SET statut = 'revoque', revoque_le = NOW(3), revoque_par = ?, code_hash = NULL, secret_hash = NULL WHERE id = ? AND statut <> 'revoque'",
      [u.id, id],
    );
    if (!r.affectedRows) {
      const [p] = await ctx.pool.query('SELECT id FROM postes WHERE id = ?', [id]);
      if (!p) throw introuvable('Poste introuvable.');
      return { ok: true, sessionsRevoquees: 0 };
    }
    const n = await revoquerSessions(ctx.pool, 'poste_id = ?', [id], 'poste_revoque');
    await journaliser(ctx.pool, { action: 'poste.revocation', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'poste', cibleId: id, details: { sessions: n } });
    return { ok: true, sessionsRevoquees: n };
  });
}
