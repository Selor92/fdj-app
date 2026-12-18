import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { journaliser, verifierChaine } from '../audit.js';
import { exiger, utilisateur } from '../garde.js';

export async function routesAudit(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;

  // Admins et Super Admins consultent le journal, du plus récent au plus ancien (pagination par "avant").
  app.get('/audit', { preHandler: exiger(ctx, 'super_admin', 'admin') }, async (req) => {
    const q = z.object({
      limite: z.coerce.number().int().min(1).max(500).default(100),
      avant: z.coerce.number().int().positive().optional(),
      action: z.string().max(60).optional(),
      acteur: z.uuid().optional(),
    }).parse(req.query);
    const filtres: string[] = [];
    const params: unknown[] = [];
    if (q.avant) { filtres.push('a.id < ?'); params.push(q.avant); }
    if (q.action) { filtres.push('a.action LIKE ?'); params.push(`${q.action.replace(/[%_]/g, '')}%`); }
    if (q.acteur) { filtres.push('a.acteur_id = ?'); params.push(q.acteur); }
    const lignes = await ctx.pool.query(
      `SELECT a.id, a.horodatage, a.action, a.resultat, a.acteur_id AS acteurId, c.email AS acteurEmail,
              a.poste_id AS posteId, a.cible_type AS cibleType, a.cible_id AS cibleId, a.ip, a.details
       FROM audit a LEFT JOIN comptes c ON c.id = a.acteur_id
       ${filtres.length ? 'WHERE ' + filtres.join(' AND ') : ''}
       ORDER BY a.id DESC LIMIT ?`,
      [...params, q.limite],
    );
    return lignes.map((l: { details: unknown }) => ({ ...l, details: typeof l.details === 'string' ? JSON.parse(l.details) : l.details }));
  });

  // Super Admin : vérifie qu'aucune entrée n'a été modifiée ou supprimée.
  app.get('/audit/verification', { preHandler: exiger(ctx, 'super_admin') }, async (req) => {
    const r = await verifierChaine(ctx.pool);
    const u = utilisateur(req);
    await journaliser(ctx.pool, { action: 'audit.verification', resultat: r.rupture ? 'erreur' : 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, details: r });
    return { intact: r.rupture === null, ...r };
  });
}
