// Contrôle d'accès : chaque requête authentifiée relit en base la session, le compte
// et le poste. Un compte désactivé ou un poste révoqué est donc coupé immédiatement,
// sans attendre l'expiration du jeton.
import type { FastifyRequest } from 'fastify';
import type { Contexte, Role, Utilisateur } from './contexte.js';
import { ErreurApi, interdit, nonAuthentifie } from './erreurs.js';
import { egaliteConstante, sha256 } from './securite/aleatoire.js';

// Routes accessibles tant que le mot de passe temporaire n'a pas été changé.
const ROUTES_MDP_TEMPORAIRE = new Set(['/moi', '/moi/mot-de-passe', '/auth/deconnexion']);

export async function authentifier(ctx: Contexte, req: FastifyRequest): Promise<Utilisateur> {
  const entete = req.headers.authorization;
  if (!entete?.startsWith('Bearer ')) throw nonAuthentifie();
  let lu: { compteId: string; sessionId: string };
  try {
    lu = await ctx.jetons.lireAcces(entete.slice(7));
  } catch {
    throw nonAuthentifie('jeton_invalide', 'Jeton expiré ou invalide.');
  }
  const [l] = await ctx.pool.query(
    `SELECT c.id, c.email, c.nom, c.role, c.actif, c.doit_changer_mdp,
            s.poste_id, s.expire_le, s.revoquee_le, p.statut AS statut_poste
     FROM sessions s JOIN comptes c ON c.id = s.compte_id LEFT JOIN postes p ON p.id = s.poste_id
     WHERE s.id = ? AND s.compte_id = ?`,
    [lu.sessionId, lu.compteId],
  );
  if (!l || l.revoquee_le || new Date(l.expire_le) <= new Date() || !l.actif || (l.poste_id && l.statut_poste !== 'actif'))
    throw nonAuthentifie('session_revoquee', 'Session expirée ou révoquée : reconnecte-toi.');

  const u: Utilisateur = {
    id: l.id, email: l.email, nom: l.nom, role: l.role, sessionId: lu.sessionId,
    posteId: l.poste_id, doitChangerMdp: !!l.doit_changer_mdp,
  };
  const route = req.routeOptions.url ?? '';
  if (u.doitChangerMdp && !ROUTES_MDP_TEMPORAIRE.has(route))
    throw new ErreurApi(403, 'changement_mdp_requis', 'Change d’abord ton mot de passe temporaire.');
  req.utilisateur = u;
  return u;
}

/** Hook Fastify : exige une session valide et, si précisé, un des rôles donnés. */
export function exiger(ctx: Contexte, ...roles: Role[]) {
  return async (req: FastifyRequest) => {
    const u = await authentifier(ctx, req);
    if (roles.length && !roles.includes(u.role)) throw interdit();
  };
}

export function utilisateur(req: FastifyRequest): Utilisateur {
  if (!req.utilisateur) throw nonAuthentifie();
  return req.utilisateur;
}

/** Vérifie les identifiants d'un poste desktop enrôlé. Renvoie son id. */
export async function verifierPoste(ctx: Contexte, poste: { id: string; secret: string }): Promise<string> {
  const [p] = await ctx.pool.query('SELECT id, statut, secret_hash FROM postes WHERE id = ?', [poste.id]);
  if (!p || p.statut !== 'actif' || !p.secret_hash || !egaliteConstante(p.secret_hash, sha256(poste.secret)))
    throw nonAuthentifie('poste_invalide', 'Ce poste n’est pas enrôlé ou a été révoqué.');
  return p.id;
}

/** Hiérarchie : un Super Admin gère tout le monde, un Admin ne gère que les Users. */
export function peutGerer(acteur: Role, cible: Role): boolean {
  if (acteur === 'super_admin') return true;
  if (acteur === 'admin') return cible === 'user';
  return false;
}
