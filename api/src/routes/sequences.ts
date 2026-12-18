// Séquences de l'équipe (enchaînements de scènes et de médias) et onglets du plateau.
// Les Admins les préparent dans l'app desktop ; les Users lancent les séquences publiées
// telles quelles, ou en font une copie personnelle.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { journaliser } from '../audit.js';
import { ErreurApi, introuvable } from '../erreurs.js';
import { exiger, utilisateur } from '../garde.js';
import { MAX_CATALOGUES, mediasDe, publierMediasDe, schemaComposition } from './compositions.js';

const element = z.object({
  id: z.string().min(1).max(80),
  duree: z.number().min(1).max(3600),
  source: z.discriminatedUnion('genre', [
    z.object({ genre: z.literal('media'), mediaId: z.uuid() }),
    z.object({ genre: z.literal('composition'), compositionId: z.uuid() }),
  ]),
});
const schemaSequence = z.object({
  titre: z.string().trim().min(1).max(200),
  catalogue: z.number().int().min(1).max(MAX_CATALOGUES).nullable(),
  place: z.number().int().min(0).max(9999).nullable(),
  boucle: z.boolean(),
  elements: z.array(element).max(300),
  publie: z.boolean().optional(),
});

interface Ligne {
  id: string; titre: string; catalogue: number | null; place: number | null; donnees: string;
  publie: number; modifieLe: Date; modifiePar: string | null;
}
const formater = (l: Ligne) => {
  const d = JSON.parse(l.donnees) as { boucle: boolean; elements: unknown[] };
  return { id: l.id, titre: l.titre, catalogue: l.catalogue, place: l.place, boucle: d.boucle, elements: d.elements, publie: !!l.publie, modifieLe: l.modifieLe, modifiePar: l.modifiePar };
};
const COLONNES = `s.id, s.titre, s.catalogue, s.place, s.donnees, s.publie, s.modifie_le AS modifieLe, c.nom AS modifiePar`;

export async function routesSequences(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  const admins = { preHandler: exiger(ctx, 'super_admin', 'admin') };
  const connecte = { preHandler: exiger(ctx) };

  // ----- Onglets du plateau -----
  app.get('/catalogues', connecte, async () => ctx.pool.query('SELECT numero, nom FROM catalogues ORDER BY numero'));

  app.put('/catalogues/:numero', admins, async (req) => {
    const u = utilisateur(req);
    const { numero } = z.object({ numero: z.coerce.number().int().min(1).max(MAX_CATALOGUES) }).parse(req.params);
    const { nom } = z.object({ nom: z.string().trim().min(1).max(60) }).parse(req.body);
    await ctx.pool.query('INSERT INTO catalogues (numero, nom) VALUES (?, ?) ON DUPLICATE KEY UPDATE nom = VALUES(nom)', [numero, nom]);
    await journaliser(ctx.pool, { action: 'catalogue.modification', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'catalogue', cibleId: String(numero), details: { nom } });
    return { numero, nom };
  });

  app.delete('/catalogues/:numero', admins, async (req) => {
    const u = utilisateur(req);
    const { numero } = z.object({ numero: z.coerce.number().int().min(1).max(MAX_CATALOGUES) }).parse(req.params);
    const [n] = await ctx.pool.query(
      'SELECT (SELECT COUNT(*) FROM compositions WHERE catalogue = ?) + (SELECT COUNT(*) FROM sequences WHERE catalogue = ?) AS n, (SELECT COUNT(*) FROM catalogues) AS total',
      [numero, numero],
    );
    if (Number(n.n) > 0) throw new ErreurApi(409, 'catalogue_non_vide', 'Ce catalogue contient encore des scènes ou des séquences.');
    if (Number(n.total) <= 1) throw new ErreurApi(409, 'dernier_catalogue', 'Il faut garder au moins un catalogue.');
    const r = await ctx.pool.query('DELETE FROM catalogues WHERE numero = ?', [numero]);
    if (!r.affectedRows) throw introuvable('Catalogue introuvable.');
    await journaliser(ctx.pool, { action: 'catalogue.suppression', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'catalogue', cibleId: String(numero) });
    return { ok: true };
  });

  // ----- Séquences -----
  app.get('/sequences', connecte, async (req) => {
    const u = utilisateur(req);
    const lignes: Ligne[] = await ctx.pool.query(
      `SELECT ${COLONNES} FROM sequences s LEFT JOIN comptes c ON c.id = s.modifie_par ${u.role === 'user' ? 'WHERE s.publie = 1' : ''} ORDER BY s.titre`,
    );
    return lignes.map(formater);
  });

  app.put('/sequences/:id', { ...admins, bodyLimit: 1024 * 1024 }, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const s = schemaSequence.parse(req.body);
    const [avant] = await ctx.pool.query('SELECT publie FROM sequences WHERE id = ?', [id]);
    const publie = s.publie ?? (avant ? !!avant.publie : false);
    await ctx.pool.query(
      `INSERT INTO sequences (id, titre, catalogue, place, donnees, publie, cree_par, modifie_par) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE titre = VALUES(titre), catalogue = VALUES(catalogue), place = VALUES(place),
         donnees = VALUES(donnees), publie = VALUES(publie), modifie_par = VALUES(modifie_par)`,
      [id, s.titre, s.catalogue, s.catalogue === null ? null : s.place, JSON.stringify({ boucle: s.boucle, elements: s.elements }), publie ? 1 : 0, u.id, u.id],
    );
    // Une séquence publiée publie aussi ses scènes et tous les médias utilisés.
    let scenesPubliees = 0;
    let mediasPublies = 0;
    if (publie) {
      const scenes = [...new Set(s.elements.flatMap((e) => (e.source.genre === 'composition' ? [e.source.compositionId] : [])))];
      const medias = new Set(s.elements.flatMap((e) => (e.source.genre === 'media' ? [e.source.mediaId] : [])));
      if (scenes.length) {
        const lignes: { id: string; donnees: string; publie: number }[] = await ctx.pool.query(
          `SELECT id, donnees, publie FROM compositions WHERE id IN (${scenes.map(() => '?').join(',')})`, scenes);
        for (const l of lignes) {
          const d = schemaComposition.pick({ fond: true, couches: true }).parse(JSON.parse(l.donnees));
          for (const m of mediasDe(d)) medias.add(m);
        }
        const r = await ctx.pool.query(`UPDATE compositions SET publie = 1 WHERE publie = 0 AND id IN (${scenes.map(() => '?').join(',')})`, scenes);
        scenesPubliees = Number(r.affectedRows ?? 0);
      }
      mediasPublies = await publierMediasDe(ctx.pool, [...medias]);
    }
    if (!avant || publie !== !!avant.publie) {
      await journaliser(ctx.pool, {
        action: !avant ? 'sequence.creation' : publie ? 'sequence.publication' : 'sequence.depublication',
        resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'sequence', cibleId: id,
        details: { titre: s.titre, ...(scenesPubliees ? { scenesPubliees } : {}), ...(mediasPublies ? { mediasPublies } : {}) },
      });
    }
    const [l] = await ctx.pool.query(`SELECT ${COLONNES} FROM sequences s LEFT JOIN comptes c ON c.id = s.modifie_par WHERE s.id = ?`, [id]);
    return { ...formater(l), mediasPublies, scenesPubliees };
  });

  app.delete('/sequences/:id', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const [s] = await ctx.pool.query('SELECT titre FROM sequences WHERE id = ?', [id]);
    if (!s) throw introuvable('Séquence introuvable.');
    await ctx.pool.query('DELETE FROM sequences WHERE id = ?', [id]);
    await journaliser(ctx.pool, { action: 'sequence.suppression', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'sequence', cibleId: id, details: { titre: s.titre } });
    return { ok: true };
  });
}
