// Mises à jour de l'app desktop. Un Super Admin dépose l'installateur Windows dans le portail
// et publie la version : les postes l'installent seuls (electron-updater, flux « generic »).
// /mises-a-jour/* est public : l'installateur ne contient aucun secret, et le poste doit pouvoir
// se mettre à jour avant même qu'on s'y connecte.
import { createHash, randomUUID } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { journaliser } from '../audit.js';
import { ErreurApi, introuvable, invalide } from '../erreurs.js';
import { exiger, utilisateur } from '../garde.js';

const TAILLE_MAX = 1024 ** 3; // 1 Go
const RE_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

interface Ligne {
  id: string; version: string; nomFichier: string; taille: number; sha512: string; cle_s3?: string;
  notes: string; publiee: number | boolean; creeLe: Date; publieeLe: Date | null; creePar?: string | null;
}
const COLONNES = `v.id, v.version, v.nom_fichier AS nomFichier, v.taille, v.sha512, v.notes, v.publiee,
  v.cree_le AS creeLe, v.publiee_le AS publieeLe`;
const formater = (v: Ligne) => ({ ...v, publiee: !!v.publiee });

/** Nom de fichier sans espace ni caractère spécial (il apparaît dans une URL). */
export const nomInstallateur = (version: string) => `FDJ-Events-${version}-installation.exe`;

/** Le fichier latest.yml attendu par electron-updater. */
export function latestYml(v: { version: string; nomFichier: string; sha512: string; taille: number; publieeLe: Date | null; notes: string }): string {
  const date = (v.publieeLe ?? new Date()).toISOString();
  const lignes = [
    `version: ${v.version}`,
    'files:',
    `  - url: ${v.nomFichier}`,
    `    sha512: ${v.sha512}`,
    `    size: ${v.taille}`,
    `path: ${v.nomFichier}`,
    `sha512: ${v.sha512}`,
    `releaseDate: '${date}'`,
  ];
  if (v.notes) lignes.push(`releaseNotes: ${JSON.stringify(v.notes)}`);
  return `${lignes.join('\n')}\n`;
}

export async function routesVersions(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  const superAdmins = { preHandler: exiger(ctx, 'super_admin') };

  app.addContentTypeParser(['application/octet-stream', 'application/x-msdownload', 'application/vnd.microsoft.portable-executable', 'application/x-msdos-program'],
    (_req, flux, fini) => fini(null, flux));

  app.get('/versions', superAdmins, async () => {
    const lignes: Ligne[] = await ctx.pool.query(`SELECT ${COLONNES}, c.nom AS creePar FROM versions_app v LEFT JOIN comptes c ON c.id = v.cree_par ORDER BY v.cree_le DESC`);
    return lignes.map(formater);
  });

  // Dépôt : POST /versions?version=0.4.0&notes=… avec l'installateur .exe en corps.
  app.post('/versions', { ...superAdmins, bodyLimit: TAILLE_MAX }, async (req, rep) => {
    const u = utilisateur(req);
    const q = z.object({ version: z.string().trim().regex(RE_VERSION, 'Version attendue : 1.2.3'), notes: z.string().max(2000).default('') }).parse(req.query);
    const [deja] = await ctx.pool.query('SELECT id FROM versions_app WHERE version = ?', [q.version]);
    if (deja) throw new ErreurApi(409, 'version_existante', `La version ${q.version} est déjà déposée.`);
    const id = randomUUID();
    const cle = `versions/${id}`;
    const hash = createHash('sha512');
    let taille = 0;
    let entete = Buffer.alloc(0);
    const compteur = new Transform({
      transform(m: Buffer, _e, suite) {
        taille += m.length;
        if (taille > TAILLE_MAX) return suite(new ErreurApi(413, 'fichier_trop_gros', 'Fichier trop gros (1 Go maximum).'));
        if (entete.length < 2) entete = Buffer.concat([entete, m.subarray(0, 2)]);
        hash.update(m);
        suite(null, m);
      },
    });
    const entree = req.body as Readable;
    entree.on('error', (e) => compteur.destroy(e));
    try {
      await ctx.stockage.envoyer(cle, entree.pipe(compteur), 'application/octet-stream');
    } catch (e) {
      await ctx.stockage.supprimer(cle).catch(() => undefined);
      if (e instanceof ErreurApi) throw e;
      req.log.error(e);
      throw new ErreurApi(502, 'stockage_indisponible', 'Envoi vers le stockage impossible, réessaie.');
    }
    // Un installateur Windows commence par « MZ ».
    if (entete.toString('latin1', 0, 2) !== 'MZ') {
      await ctx.stockage.supprimer(cle).catch(() => undefined);
      throw invalide('pas_un_installateur', 'Ce fichier n’est pas un installateur Windows (.exe).');
    }
    const sha512 = hash.digest('base64');
    await ctx.pool.query(
      'INSERT INTO versions_app (id, version, nom_fichier, taille, sha512, cle_s3, notes, cree_par) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, q.version, nomInstallateur(q.version), taille, sha512, cle, q.notes, u.id],
    );
    await journaliser(ctx.pool, { action: 'version.ajout', resultat: 'ok', acteurId: u.id, ip: req.ip, cibleType: 'version', cibleId: id, details: { version: q.version, taille } });
    const [v] = await ctx.pool.query(`SELECT ${COLONNES} FROM versions_app v WHERE v.id = ?`, [id]);
    rep.code(201);
    return formater(v);
  });

  // Publier une version (elle devient LA version installée partout) ou modifier ses notes.
  app.patch('/versions/:id', superAdmins, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const corps = z.object({ publiee: z.boolean().optional(), notes: z.string().max(2000).optional() }).parse(req.body);
    const [v] = await ctx.pool.query('SELECT version FROM versions_app WHERE id = ?', [id]);
    if (!v) throw introuvable('Version introuvable.');
    if (corps.notes !== undefined) await ctx.pool.query('UPDATE versions_app SET notes = ? WHERE id = ?', [corps.notes, id]);
    if (corps.publiee === true) {
      await ctx.pool.query('UPDATE versions_app SET publiee = (id = ?), publiee_le = IF(id = ?, NOW(3), publiee_le)', [id, id]);
    } else if (corps.publiee === false) {
      await ctx.pool.query('UPDATE versions_app SET publiee = 0 WHERE id = ?', [id]);
    }
    if (corps.publiee !== undefined) {
      await journaliser(ctx.pool, { action: corps.publiee ? 'version.publication' : 'version.depublication', resultat: 'ok', acteurId: u.id, ip: req.ip, cibleType: 'version', cibleId: id, details: { version: v.version } });
    }
    const [l] = await ctx.pool.query(`SELECT ${COLONNES} FROM versions_app v WHERE v.id = ?`, [id]);
    return formater(l);
  });

  app.delete('/versions/:id', superAdmins, async (req) => {
    const u = utilisateur(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const [v] = await ctx.pool.query('SELECT version, cle_s3 FROM versions_app WHERE id = ?', [id]);
    if (!v) throw introuvable('Version introuvable.');
    await ctx.pool.query('DELETE FROM versions_app WHERE id = ?', [id]);
    await ctx.stockage.supprimer(v.cle_s3).catch((e) => req.log.warn(e, 'objet S3 non supprimé'));
    await journaliser(ctx.pool, { action: 'version.suppression', resultat: 'ok', acteurId: u.id, ip: req.ip, cibleType: 'version', cibleId: id, details: { version: v.version } });
    return { ok: true };
  });

  // ----- Public : flux de mise à jour lu par les postes -----
  const publiee = async (): Promise<(Ligne & { cle_s3: string }) | undefined> => {
    const [v] = await ctx.pool.query(`SELECT ${COLONNES}, v.cle_s3 FROM versions_app v WHERE v.publiee = 1 LIMIT 1`);
    return v;
  };

  app.get('/mises-a-jour/latest.yml', async (_req, rep) => {
    const v = await publiee();
    if (!v) throw introuvable('Aucune version publiée.');
    rep.header('Content-Type', 'text/yaml; charset=utf-8');
    rep.header('Cache-Control', 'no-store');
    return latestYml(v);
  });

  // Pour le bouton « Télécharger l'app desktop » du portail (public, comme le reste du flux).
  app.get('/mises-a-jour/derniere', async (_req, rep) => {
    const v = await publiee();
    rep.header('Cache-Control', 'no-store');
    if (!v) return { version: null };
    return { version: v.version, fichier: v.nomFichier, taille: v.taille, url: `/mises-a-jour/${encodeURIComponent(v.nomFichier)}` };
  });

  // Lien court à donner aux gens : renvoie vers l'installateur publié.
  app.get('/telecharger', async (_req, rep) => {
    const v = await publiee();
    if (!v) throw introuvable('Aucune version de l’app n’est publiée pour le moment.');
    return rep.redirect(`/mises-a-jour/${encodeURIComponent(v.nomFichier)}`, 302);
  });

  app.get('/mises-a-jour/:fichier', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, rep) => {
    const { fichier } = z.object({ fichier: z.string().max(255) }).parse(req.params);
    const v = await publiee();
    if (!v || v.nomFichier !== fichier) throw introuvable('Fichier introuvable.');
    let objet;
    try {
      objet = await ctx.stockage.lire(v.cle_s3);
    } catch (e) {
      req.log.error(e);
      throw new ErreurApi(502, 'stockage_indisponible', 'Fichier momentanément indisponible.');
    }
    rep.header('Content-Type', 'application/octet-stream');
    rep.header('Content-Length', String(v.taille));
    rep.header('Cache-Control', 'no-store');
    rep.header('Content-Disposition', `attachment; filename="${v.nomFichier}"`);
    return rep.send(objet.flux);
  });
}
