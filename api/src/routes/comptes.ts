// Gestion des comptes. Super Admin : tous les comptes. Admin : les Users seulement.
// On ne supprime pas un compte (traçabilité) : on le désactive.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { journaliser } from '../audit.js';
import { creerCompte } from '../comptes.js';
import { interdit, introuvable, invalide } from '../erreurs.js';
import { exiger, peutGerer, utilisateur } from '../garde.js';
import { hacherMotDePasse, motDePasseTemporaire } from '../securite/motdepasse.js';
import { revoquerSessions } from '../sessions.js';
import type { Contexte, Role, Utilisateur } from '../contexte.js';

const SchemaRole = z.enum(['super_admin', 'admin', 'user']);
const SchemaId = z.object({ id: z.uuid() });

async function cibleGerable(ctx: Contexte, acteur: Utilisateur, id: string): Promise<{ id: string; role: Role; email: string }> {
  const [c] = await ctx.pool.query('SELECT id, role, email FROM comptes WHERE id = ?', [id]);
  if (!c) throw introuvable('Compte introuvable.');
  if (c.id === acteur.id) throw interdit('Utilise « Mon compte » pour modifier ton propre compte.');
  if (!peutGerer(acteur.role, c.role)) throw interdit();
  return c;
}

export async function routesComptes(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  const admins = { preHandler: exiger(ctx, 'super_admin', 'admin') };

  app.get('/comptes', admins, async () => {
    return ctx.pool.query(
      `SELECT c.id, c.email, c.nom, c.role, c.actif = 1 AS actif, c.doit_changer_mdp = 1 AS doitChangerMotDePasse,
              c.cree_le AS creeLe, c.derniere_connexion AS derniereConnexion,
              (c.bloque_jusqu_a IS NOT NULL AND c.bloque_jusqu_a > NOW(3)) AS bloque,
              (EXISTS(SELECT 1 FROM mfa_totp t WHERE t.compte_id = c.id AND t.active = 1)
               OR EXISTS(SELECT 1 FROM mfa_passkeys k WHERE k.compte_id = c.id)) AS mfaConfiguree
       FROM comptes c ORDER BY FIELD(c.role, 'super_admin', 'admin', 'user'), c.nom`,
    ).then((l: Record<string, unknown>[]) => l.map((c: Record<string, unknown>) => ({ ...c, actif: !!c.actif, doitChangerMotDePasse: !!c.doitChangerMotDePasse, bloque: !!c.bloque, mfaConfiguree: !!c.mfaConfiguree })));
  });

  app.post('/comptes', admins, async (req, rep) => {
    const u = utilisateur(req);
    const corps = z.object({ email: z.email().max(254), nom: z.string().trim().min(1).max(120), role: SchemaRole }).parse(req.body);
    if (!peutGerer(u.role, corps.role)) throw interdit('Un Admin ne peut créer que des comptes User.');
    const r = await creerCompte(ctx.pool, { ...corps, creePar: u.id });
    await journaliser(ctx.pool, { action: 'compte.creation', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'compte', cibleId: r.id, details: { role: corps.role, email: corps.email.toLowerCase() } });
    rep.code(201);
    return { id: r.id, motDePasseTemporaire: r.motDePasseTemporaire };
  });

  app.patch('/comptes/:id', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = SchemaId.parse(req.params);
    const corps = z.object({ nom: z.string().trim().min(1).max(120).optional(), role: SchemaRole.optional(), actif: z.boolean().optional() }).parse(req.body);
    const cible = await cibleGerable(ctx, u, id);
    if (corps.role && !peutGerer(u.role, corps.role)) throw interdit('Un Admin ne peut pas attribuer ce rôle.');
    if (corps.nom === undefined && corps.role === undefined && corps.actif === undefined) throw invalide('rien_a_modifier', 'Aucune modification demandée.');
    await ctx.pool.query(
      'UPDATE comptes SET nom = COALESCE(?, nom), role = COALESCE(?, role), actif = COALESCE(?, actif) WHERE id = ?',
      [corps.nom ?? null, corps.role ?? null, corps.actif === undefined ? null : corps.actif ? 1 : 0, id],
    );
    // Désactivation ou changement de rôle : les sessions en cours sont coupées.
    if (corps.actif === false || (corps.role && corps.role !== cible.role))
      await revoquerSessions(ctx.pool, 'compte_id = ?', [id], corps.actif === false ? 'compte_desactive' : 'changement_role');
    await journaliser(ctx.pool, { action: 'compte.modification', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'compte', cibleId: id, details: { ...corps, roleAvant: cible.role } });
    return { ok: true };
  });

  app.post('/comptes/:id/reinitialiser-mot-de-passe', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = SchemaId.parse(req.params);
    await cibleGerable(ctx, u, id);
    const mdp = motDePasseTemporaire();
    await ctx.pool.query('UPDATE comptes SET mot_de_passe_hash = ?, doit_changer_mdp = 1, echecs_connexion = 0, bloque_jusqu_a = NULL WHERE id = ?', [await hacherMotDePasse(mdp), id]);
    await revoquerSessions(ctx.pool, 'compte_id = ?', [id], 'reinitialisation_mot_de_passe');
    await journaliser(ctx.pool, { action: 'compte.reinitialisation_mot_de_passe', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'compte', cibleId: id });
    return { motDePasseTemporaire: mdp };
  });

  // Téléphone perdu : on efface les facteurs MFA ; la prochaine connexion demandera d'en enrôler un.
  app.post('/comptes/:id/reinitialiser-mfa', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = SchemaId.parse(req.params);
    await cibleGerable(ctx, u, id);
    await ctx.pool.query('DELETE FROM mfa_totp WHERE compte_id = ?', [id]);
    await ctx.pool.query('DELETE FROM mfa_passkeys WHERE compte_id = ?', [id]);
    await revoquerSessions(ctx.pool, 'compte_id = ?', [id], 'reinitialisation_mfa');
    await journaliser(ctx.pool, { action: 'compte.reinitialisation_mfa', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'compte', cibleId: id });
    return { ok: true };
  });

  app.post('/comptes/:id/debloquer', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = SchemaId.parse(req.params);
    await cibleGerable(ctx, u, id);
    await ctx.pool.query('UPDATE comptes SET echecs_connexion = 0, bloque_jusqu_a = NULL WHERE id = ?', [id]);
    await journaliser(ctx.pool, { action: 'compte.deblocage', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'compte', cibleId: id });
    return { ok: true };
  });

  app.post('/comptes/:id/revoquer-sessions', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = SchemaId.parse(req.params);
    await cibleGerable(ctx, u, id);
    const n = await revoquerSessions(ctx.pool, 'compte_id = ?', [id], 'revocation_admin');
    await journaliser(ctx.pool, { action: 'compte.revocation_sessions', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'compte', cibleId: id, details: { sessions: n } });
    return { sessionsRevoquees: n };
  });
}
