// Médiathèque : les Admins ajoutent des fichiers (images, vidéos, sons) et choisissent
// lesquels sont publiés. Les postes desktop téléchargent les médias publiés pour les
// diffuser, y compris hors ligne. Les fichiers transitent par l'API (pas d'accès S3 direct).
import { randomUUID, createHash } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { journaliser } from '../audit.js';
import { ErreurApi, introuvable, invalide } from '../erreurs.js';
import { exiger, utilisateur } from '../garde.js';

/** Formats lisibles par l'app desktop (Chromium), et leur type de média. */
export const FORMATS: Record<string, 'image' | 'video' | 'son'> = {
  'image/png': 'image',
  'image/jpeg': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'video/mp4': 'video',
  'video/webm': 'video',
  'audio/mpeg': 'son',
  'audio/mp4': 'son',
  'audio/wav': 'son',
  'audio/x-wav': 'son',
  'audio/ogg': 'son',
};

/** « FDJ-Events-Desktop/0.4.0 (win32) » → « 0.4.0 ». */
export function versionDepuisAgent(agent: string | undefined): string | null {
  const m = /FDJ-Events-Desktop\/(\d+\.\d+\.\d+[0-9A-Za-z.-]*)/.exec(agent ?? '');
  return m ? m[1]!.slice(0, 40) : null;
}

const TAILLE_MAX = 4 * 1024 ** 3; // 4 Go, comme la limite de Caddy sur le domaine S3.

const COLONNES = `m.id, m.titre, m.type, m.mime, m.nom_fichier AS nomFichier, m.taille, m.sha256,
  m.publie, m.cree_le AS creeLe, m.modifie_le AS modifieLe`;

interface LigneMedia {
  id: string; titre: string; type: string; mime: string; nomFichier: string;
  taille: number; sha256: string; publie: number | boolean; creeLe: Date; modifieLe: Date; creePar?: string | null;
}
const formater = (m: LigneMedia) => ({ ...m, publie: !!m.publie });

const nettoyerNom = (s: string) => s.replace(/[\u0000-\u001f\\/]/g, '_').trim().slice(0, 255);

/** Compte les octets et calcule l'empreinte au passage, en coupant au-delà de la taille max. */
function compteur(max: number) {
  const hash = createHash('sha256');
  let taille = 0;
  const flux = new Transform({
    transform(morceau: Buffer, _enc, suite) {
      taille += morceau.length;
      if (taille > max) return suite(new ErreurApi(413, 'fichier_trop_gros', 'Fichier trop gros (4 Go maximum).'));
      hash.update(morceau);
      suite(null, morceau);
    },
  });
  return { flux, resultat: () => ({ taille, sha256: hash.digest('hex') }) };
}

export async function routesMedias(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  const admins = { preHandler: exiger(ctx, 'super_admin', 'admin') };
  const connecte = { preHandler: exiger(ctx) };

  // Le corps des envois de fichiers est lu en flux (jamais chargé en mémoire).
  app.addContentTypeParser(/^(image|video|audio)\//, (_req, flux, fini) => fini(null, flux));

  // Liste : tout pour les Admins, seulement les médias publiés pour les Users.
  app.get('/medias', connecte, async (req) => {
    const u = utilisateur(req);
    const voitTout = u.role !== 'user' && (req.query as { publies?: string }).publies === undefined;
    const lignes: LigneMedia[] = await ctx.pool.query(
      `SELECT ${COLONNES}, c.nom AS creePar FROM medias m LEFT JOIN comptes c ON c.id = m.cree_par
       ${voitTout ? '' : 'WHERE m.publie = 1'} ORDER BY m.titre, m.cree_le`,
    );
    // Chaque synchro d'un poste met à jour son activité et la version de l'app installée.
    if (u.posteId) await ctx.pool.query('UPDATE postes SET derniere_activite = NOW(3), version_app = COALESCE(?, version_app) WHERE id = ?', [versionDepuisAgent(req.headers['user-agent']), u.posteId]);
    return lignes.map(formater);
  });

  // Ajout : POST /medias?titre=…&nom=… avec le fichier brut en corps et son type MIME en Content-Type.
  app.post('/medias', { ...admins, bodyLimit: TAILLE_MAX }, async (req, rep) => {
    const u = utilisateur(req);
    const q = z.object({ titre: z.string().trim().min(1).max(200), nom: z.string().trim().min(1).max(255) }).parse(req.query);
    const mime = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const type = FORMATS[mime];
    if (!type) throw invalide('format_refuse', 'Format non pris en charge (PNG, JPEG, WebP, GIF, MP4, WebM, MP3, M4A, WAV, OGG).');
    const annonce = Number(req.headers['content-length'] ?? 0);
    if (annonce > TAILLE_MAX) throw new ErreurApi(413, 'fichier_trop_gros', 'Fichier trop gros (4 Go maximum).');

    const id = randomUUID();
    const cle = `medias/${id}`;
    const c = compteur(TAILLE_MAX);
    const entree = req.body as Readable;
    entree.on('error', (e) => c.flux.destroy(e));
    try {
      await ctx.stockage.envoyer(cle, entree.pipe(c.flux), mime);
    } catch (e) {
      await ctx.stockage.supprimer(cle).catch(() => undefined);
      if (e instanceof ErreurApi) throw e;
      req.log.error(e);
      throw new ErreurApi(502, 'stockage_indisponible', 'Envoi vers le stockage impossible, réessaie.');
    }
    const { taille, sha256 } = c.resultat();
    if (taille === 0) {
      await ctx.stockage.supprimer(cle).catch(() => undefined);
      throw invalide('fichier_vide', 'Le fichier est vide.');
    }
    const nom = nettoyerNom(q.nom);
    await ctx.pool.query(
      'INSERT INTO medias (id, titre, type, mime, nom_fichier, taille, sha256, cle_s3, cree_par) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, q.titre, type, mime, nom, taille, sha256, cle, u.id],
    );
    await journaliser(ctx.pool, { action: 'media.ajout', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'media', cibleId: id, details: { titre: q.titre, taille } });
    const [m] = await ctx.pool.query(`SELECT ${COLONNES} FROM medias m WHERE m.id = ?`, [id]);
    rep.code(201);
    return formater(m);
  });

  // Renommer, publier ou retirer de la publication.
  app.patch('/medias/:id', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const corps = z.object({ titre: z.string().trim().min(1).max(200).optional(), publie: z.boolean().optional() }).parse(req.body);
    const champs: string[] = [];
    const valeurs: unknown[] = [];
    if (corps.titre !== undefined) { champs.push('titre = ?'); valeurs.push(corps.titre); }
    if (corps.publie !== undefined) { champs.push('publie = ?'); valeurs.push(corps.publie ? 1 : 0); }
    if (!champs.length) throw invalide('rien_a_modifier', 'Rien à modifier.');
    const r = await ctx.pool.query(`UPDATE medias SET ${champs.join(', ')} WHERE id = ?`, [...valeurs, id]);
    if (!r.affectedRows) throw introuvable('Média introuvable.');
    await journaliser(ctx.pool, { action: 'media.modification', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'media', cibleId: id, details: corps });
    const [m] = await ctx.pool.query(`SELECT ${COLONNES} FROM medias m WHERE m.id = ?`, [id]);
    return formater(m);
  });

  app.delete('/medias/:id', admins, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const [m] = await ctx.pool.query('SELECT titre, cle_s3 FROM medias WHERE id = ?', [id]);
    if (!m) throw introuvable('Média introuvable.');
    await ctx.pool.query('DELETE FROM medias WHERE id = ?', [id]);
    await ctx.stockage.supprimer(m.cle_s3).catch((e) => req.log.warn(e, 'objet S3 non supprimé'));
    await journaliser(ctx.pool, { action: 'media.suppression', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'media', cibleId: id, details: { titre: m.titre } });
    return { ok: true };
  });

  // Téléchargement du fichier : un User ne récupère que les médias publiés.
  app.get('/medias/:id/fichier', { ...connecte, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, rep) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const [m] = await ctx.pool.query('SELECT mime, taille, sha256, cle_s3, publie FROM medias WHERE id = ?', [id]);
    if (!m || (u.role === 'user' && !m.publie)) throw introuvable('Média introuvable.');
    let objet;
    try {
      objet = await ctx.stockage.lire(m.cle_s3);
    } catch (e) {
      req.log.error(e);
      throw new ErreurApi(502, 'stockage_indisponible', 'Fichier momentanément indisponible.');
    }
    rep.header('Content-Type', m.mime);
    rep.header('Content-Length', String(m.taille));
    rep.header('ETag', `"${m.sha256}"`);
    rep.header('Cache-Control', 'private, no-store');
    rep.header('X-Content-Type-Options', 'nosniff');
    rep.header('Content-Disposition', 'attachment');
    return rep.send(objet.flux);
  });
}
