import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { journaliser } from '../audit.js';
import { invalide, nonAuthentifie, conflit } from '../erreurs.js';
import { exiger, utilisateur } from '../garde.js';
import { MDP_MAX, hacherMotDePasse, problemeMotDePasse, verifierMotDePasse } from '../securite/motdepasse.js';
import { revoquerSessions } from '../sessions.js';
import { facteursMfa } from '../comptes.js';

export async function routesMoi(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  const connecte = { preHandler: exiger(ctx) };

  app.get('/moi', connecte, async (req) => {
    const u = utilisateur(req);
    const totp = await ctx.pool.query('SELECT active, cree_le FROM mfa_totp WHERE compte_id = ? AND active = 1', [u.id]);
    const passkeys = await ctx.pool.query('SELECT id, nom, cree_le, derniere_utilisation FROM mfa_passkeys WHERE compte_id = ? ORDER BY cree_le', [u.id]);
    return {
      id: u.id, email: u.email, nom: u.nom, role: u.role, posteId: u.posteId,
      doitChangerMotDePasse: u.doitChangerMdp,
      mfa: { totp: totp.length > 0, passkeys },
    };
  });

  app.post('/moi/mot-de-passe', { ...connecte, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const u = utilisateur(req);
    const corps = z.object({ actuel: z.string().max(MDP_MAX), nouveau: z.string().max(MDP_MAX) }).parse(req.body);
    const [c] = await ctx.pool.query('SELECT mot_de_passe_hash FROM comptes WHERE id = ?', [u.id]);
    if (!(await verifierMotDePasse(c.mot_de_passe_hash, corps.actuel))) {
      await journaliser(ctx.pool, { action: 'compte.mot_de_passe', resultat: 'refus', acteurId: u.id, posteId: u.posteId, ip: req.ip });
      throw nonAuthentifie('identifiants_invalides', 'Mot de passe actuel incorrect.');
    }
    const probleme = problemeMotDePasse(corps.nouveau, u.email);
    if (probleme) throw invalide('mot_de_passe_faible', probleme);
    if (corps.nouveau === corps.actuel) throw invalide('mot_de_passe_identique', 'Choisis un mot de passe différent de l’actuel.');
    await ctx.pool.query('UPDATE comptes SET mot_de_passe_hash = ?, doit_changer_mdp = 0 WHERE id = ?', [await hacherMotDePasse(corps.nouveau), u.id]);
    // Les autres sessions sont coupées ; celle-ci continue.
    await revoquerSessions(ctx.pool, 'compte_id = ? AND id <> ?', [u.id, u.sessionId], 'changement_mot_de_passe');
    await journaliser(ctx.pool, { action: 'compte.mot_de_passe', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip });
    return { ok: true };
  });

  // Retirer un facteur MFA : seulement s'il en reste un autre.
  app.delete('/moi/mfa/totp', connecte, async (req) => {
    const u = utilisateur(req);
    const f = await facteursMfa(ctx.pool, u.id);
    if (!f.totp) return { ok: true };
    if (f.passkeys === 0) throw conflit('dernier_facteur', 'Ajoute d’abord une passkey : la double authentification est obligatoire.');
    await ctx.pool.query('DELETE FROM mfa_totp WHERE compte_id = ?', [u.id]);
    await journaliser(ctx.pool, { action: 'mfa.totp.suppression', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip });
    return { ok: true };
  });

  app.delete('/moi/mfa/passkeys/:id', connecte, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.string().max(255) }).parse(req.params);
    const f = await facteursMfa(ctx.pool, u.id);
    if (!f.totp && f.passkeys <= 1) throw conflit('dernier_facteur', 'Ajoute d’abord un autre facteur : la double authentification est obligatoire.');
    const r = await ctx.pool.query('DELETE FROM mfa_passkeys WHERE id = ? AND compte_id = ?', [id, u.id]);
    if (r.affectedRows) await journaliser(ctx.pool, { action: 'mfa.passkey.suppression', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'passkey', cibleId: id });
    return { ok: true };
  });
}
