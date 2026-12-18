// Scènes partagées (« compositions ») : un fond + des couches (images, vidéos, textes).
// Les Admins les préparent depuis l'app desktop ; une scène publiée part sur tous les postes,
// avec les médias qu'elle utilise (publiés en même temps).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { journaliser } from '../audit.js';
import { introuvable } from '../erreurs.js';
import { exiger, utilisateur } from '../garde.js';

export const MAX_CATALOGUES = 50;

const coord = z.number().finite().min(-20000).max(20000);
const couleur = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const commun = {
  id: z.string().min(1).max(80),
  nom: z.string().max(200),
  x: coord, y: coord, l: coord, h: coord,
  opacite: z.number().min(0).max(1),
  visible: z.boolean(),
  verrou: z.boolean(),
};
const couche = z.discriminatedUnion('genre', [
  z.object({ ...commun, genre: z.literal('media'), mediaId: z.uuid(), son: z.boolean() }),
  z.object({
    ...commun,
    genre: z.literal('texte'),
    contenu: z.string().max(5000),
    style: z.object({
      police: z.string().min(1).max(80),
      taille: z.number().min(4).max(2000),
      couleur,
      alignement: z.enum(['left', 'center', 'right']),
      gras: z.boolean(),
      italique: z.boolean(),
      ombre: z.boolean(),
      contour: z.boolean(),
      couleurContour: couleur,
    }),
  }),
]);
export const schemaComposition = z.object({
  titre: z.string().trim().min(1).max(200),
  catalogue: z.number().int().min(1).max(MAX_CATALOGUES),
  place: z.number().int().min(0).max(9999),
  fond: z.object({ couleur, mediaId: z.uuid().nullable() }),
  couches: z.array(couche).max(60),
  publie: z.boolean().optional(),
});

interface Ligne {
  id: string; titre: string; catalogue: number; place: number; donnees: string;
  publie: number; modifieLe: Date; modifiePar: string | null;
}
const formater = (l: Ligne) => {
  const d = JSON.parse(l.donnees) as { fond: unknown; couches: unknown[] };
  return { id: l.id, titre: l.titre, catalogue: l.catalogue, place: l.place, fond: d.fond, couches: d.couches, publie: !!l.publie, modifieLe: l.modifieLe, modifiePar: l.modifiePar };
};
const COLONNES = `k.id, k.titre, k.catalogue, k.place, k.donnees, k.publie, k.modifie_le AS modifieLe, c.nom AS modifiePar`;

/** Publie les médias utilisés par un contenu publié (sinon les postes auraient des trous). */
export async function publierMediasDe(pool: { query: (sql: string, v?: unknown[]) => Promise<any> }, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const r = await pool.query(`UPDATE medias SET publie = 1 WHERE publie = 0 AND id IN (${ids.map(() => '?').join(',')})`, ids);
  return Number(r.affectedRows ?? 0);
}

type Corps = z.infer<typeof schemaComposition>;
export const mediasDe = (c: Pick<Corps, 'fond' | 'couches'>) => [...new Set([
  ...(c.fond.mediaId ? [c.fond.mediaId] : []),
  ...c.couches.flatMap((k) => (k.genre === 'media' ? [k.mediaId] : [])),
])];

export async function routesCompositions(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  const admins = { preHandler: exiger(ctx, 'super_admin', 'admin') };
  const connecte = { preHandler: exiger(ctx) };

  const publierMedias = (ids: string[]) => publierMediasDe(ctx.pool, ids);

  app.get('/compositions', connecte, async (req) => {
    const u = utilisateur(req);
    const lignes: Ligne[] = await ctx.pool.query(
      `SELECT ${COLONNES} FROM compositions k LEFT JOIN comptes c ON c.id = k.modifie_par
       ${u.role === 'user' ? 'WHERE k.publie = 1' : ''} ORDER BY k.catalogue, k.place`,
    );
    return lignes.map(formater);
  });

  // Créer ou remplacer une scène (l'identifiant est choisi par l'app, qui travaille aussi hors ligne).
  app.put('/compositions/:id', { ...admins, bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const c = schemaComposition.parse(req.body);
    const donnees = JSON.stringify({ fond: c.fond, couches: c.couches });
    const [avant] = await ctx.pool.query('SELECT publie FROM compositions WHERE id = ?', [id]);
    const publie = c.publie ?? (avant ? !!avant.publie : false);
    await ctx.pool.query(
      `INSERT INTO compositions (id, titre, catalogue, place, donnees, publie, cree_par, modifie_par) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE titre = VALUES(titre), catalogue = VALUES(catalogue), place = VALUES(place),
         donnees = VALUES(donnees), publie = VALUES(publie), modifie_par = VALUES(modifie_par)`,
      [id, c.titre, c.catalogue, c.place, donnees, publie ? 1 : 0, u.id, u.id],
    );
    const mediasPublies = publie ? await publierMedias(mediasDe(c)) : 0;
    if (!avant || publie !== !!avant.publie) {
      await journaliser(ctx.pool, {
        action: !avant ? 'composition.creation' : publie ? 'composition.publication' : 'composition.depublication',
        resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'composition', cibleId: id,
        details: { titre: c.titre, ...(mediasPublies ? { mediasPublies } : {}) },
      });
    }
    const [l] = await ctx.pool.query(`SELECT ${COLONNES} FROM compositions k LEFT JOIN comptes c ON c.id = k.modifie_par WHERE k.id = ?`, [id]);
    return { ...formater(l), mediasPublies };
  });

  app.delete('/compositions/:id', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const [k] = await ctx.pool.query('SELECT titre FROM compositions WHERE id = ?', [id]);
    if (!k) throw introuvable('Scène introuvable.');
    await ctx.pool.query('DELETE FROM compositions WHERE id = ?', [id]);
    await journaliser(ctx.pool, { action: 'composition.suppression', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'composition', cibleId: id, details: { titre: k.titre } });
    return { ok: true };
  });
}
