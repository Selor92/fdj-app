// Parcours complet contre une vraie base MariaDB.
// Lancer avec TEST_DB_PORT (et éventuellement TEST_DB_HOTE, TEST_DB_MDP) ; sinon ces tests sont ignorés.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import mariadb from 'mariadb';

const actif = !!process.env.TEST_DB_PORT;
const d = actif ? describe : describe.skip;

import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import type { Contexte } from '../src/contexte.js';
import type { DepotObjets } from '../src/s3.js';
import { base32Decoder, codeTotp, pasCourant } from '../src/securite/totp.js';

let app: FastifyInstance;

/** Stockage S3 simulé en mémoire. */
const objets = new Map<string, Buffer>();
const stockageMemoire: DepotObjets = {
  etat: async () => 'non_configure',
  envoyer: async (cle, flux) => {
    const morceaux: Buffer[] = [];
    for await (const m of flux) morceaux.push(m as Buffer);
    objets.set(cle, Buffer.concat(morceaux));
  },
  lire: async (cle) => {
    const b = objets.get(cle);
    if (!b) throw new Error('absent');
    return { flux: Readable.from([b]), taille: b.length };
  },
  supprimer: async (cle) => { objets.delete(cle); },
};
let ctx: Contexte;

const MDP = 'Une-phrase-de-passe-solide-2026';
const ip = { remoteAddress: '10.0.0.1' };

async function post(url: string, payload: unknown, jeton?: string) {
  const r = await app.inject({ method: 'POST', url, payload: payload as object, headers: jeton ? { authorization: `Bearer ${jeton}` } : {}, ...ip });
  return { statut: r.statusCode, corps: r.json() };
}
async function get(url: string, jeton?: string) {
  const r = await app.inject({ method: 'GET', url, headers: jeton ? { authorization: `Bearer ${jeton}` } : {}, ...ip });
  return { statut: r.statusCode, corps: r.headers['content-type']?.includes('json') ? r.json() : r.body };
}

/** Code TOTP pour un pas futur (±1 accepté) afin d'éviter l'anti-rejeu entre deux connexions rapprochées. */
const code = (secret: string, decalage = 0) => codeTotp(base32Decoder(secret), pasCourant() + decalage);

/** Première connexion complète : mot de passe temporaire → TOTP → changement de mot de passe. */
async function premiereConnexion(email: string, mdpTemp: string, poste?: { id: string; secret: string }) {
  const c = await post('/auth/connexion', { email, motDePasse: mdpTemp, poste });
  expect(c.statut).toBe(200);
  expect(c.corps.etape).toBe('mfa_enrolement');
  const init = await post('/mfa/totp/initier', { jetonMfa: c.corps.jetonMfa });
  expect(init.statut).toBe(200);
  const act = await post('/mfa/totp/activer', { jetonMfa: c.corps.jetonMfa, code: code(init.corps.secret) });
  expect(act.statut).toBe(200);
  const mdp = await post('/moi/mot-de-passe', { actuel: mdpTemp, nouveau: MDP }, act.corps.jetonAcces);
  expect(mdp.statut).toBe(200);
  return { secret: init.corps.secret as string, ...act.corps };
}

d('parcours API', () => {
  beforeAll(async () => {
    const dossier = mkdtempSync(join(tmpdir(), 'fdj-api-'));
    const f = (nom: string, v: string) => { const p = join(dossier, nom); writeFileSync(p, v); return p; };
    // Base de test vidée à chaque lancement.
    const racine = await mariadb.createConnection({ host: process.env.TEST_DB_HOTE ?? '127.0.0.1', port: Number(process.env.TEST_DB_PORT), user: 'root', password: process.env.TEST_DB_RACINE ?? 'racine' });
    await racine.query('DROP DATABASE IF EXISTS fdj_test');
    await racine.query('CREATE DATABASE fdj_test');
    await racine.query("GRANT ALL ON fdj_test.* TO 'fdj_api'@'%'");
    await racine.end();
    Object.assign(process.env, {
      DOMAINE_PRINCIPAL: 'fdj.test', DB_HOTE: process.env.TEST_DB_HOTE ?? '127.0.0.1', DB_PORT: process.env.TEST_DB_PORT, DB_BASE: 'fdj_test',
      DB_MOT_DE_PASSE_FICHIER: f('db', process.env.TEST_DB_MDP ?? 'motdepasse-test'),
      JWT_SECRET_FICHIER: f('jwt', randomBytes(48).toString('base64')),
      CLE_CHIFFREMENT_FICHIER: f('cle', randomBytes(32).toString('base64')),
    });
    const { preparerContexte } = await import('../src/demarrage.js');
    const { construireApp } = await import('../src/app.js');
    ctx = await preparerContexte(() => undefined);
    ctx.stockage = stockageMemoire;
    app = await construireApp(ctx, { journal: false, limiteRequetes: false });
  });
  afterAll(async () => {
    await app?.close();
    await ctx?.pool.end();
  });

  const etat: Record<string, any> = {};

  it('sert le portail avec une politique de sécurité stricte', async () => {
    const r = await app.inject({ method: 'GET', url: '/' });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('/portail/app.js');
    expect(r.headers['content-security-policy']).toContain("script-src 'self'");
    expect((await app.inject({ method: 'GET', url: '/portail/app.js' })).statusCode).toBe(200);
  });

  it('répond à /sante', async () => {
    expect((await get('/sante')).corps).toBe('ok');
    expect((await get('/sante/detail')).corps).toEqual({ base: 'ok', stockage: 'non_configure' });
  });

  it('premier Super Admin : MFA puis changement du mot de passe temporaire', async () => {
    const { creerCompte } = await import('../src/comptes.js');
    const sa = await creerCompte(ctx.pool, { email: 'Anthony@Exemple.fr', nom: 'Anthony', role: 'super_admin', creePar: null });
    const c = await post('/auth/connexion', { email: 'anthony@exemple.fr', motDePasse: sa.motDePasseTemporaire });
    const init = await post('/mfa/totp/initier', { jetonMfa: c.corps.jetonMfa });
    expect(init.corps.uri).toMatch(/^otpauth:\/\/totp\//);
    expect(init.corps.qr).toMatch(/^data:image\/svg\+xml;base64,/);
    // Revenir sur l'écran (retour, reconnexion) remontre le même QR code : celui déjà scanné reste valable.
    const c2 = await post('/auth/connexion', { email: 'anthony@exemple.fr', motDePasse: sa.motDePasseTemporaire });
    expect((await post('/mfa/totp/initier', { jetonMfa: c2.corps.jetonMfa })).corps.secret).toBe(init.corps.secret);
    expect((await post('/mfa/totp/activer', { jetonMfa: c.corps.jetonMfa, code: '000000' })).statut).toBe(401);
    const act = await post('/mfa/totp/activer', { jetonMfa: c.corps.jetonMfa, code: code(init.corps.secret) });
    expect(act.statut).toBe(200);
    // Tant que le mot de passe temporaire n'est pas changé, seules quelques routes répondent.
    expect((await get('/comptes', act.corps.jetonAcces)).corps.erreur).toBe('changement_mdp_requis');
    expect((await get('/moi', act.corps.jetonAcces)).corps.doitChangerMotDePasse).toBe(true);
    expect((await post('/moi/mot-de-passe', { actuel: sa.motDePasseTemporaire, nouveau: 'court' }, act.corps.jetonAcces)).statut).toBe(400);
    expect((await post('/moi/mot-de-passe', { actuel: sa.motDePasseTemporaire, nouveau: MDP }, act.corps.jetonAcces)).statut).toBe(200);
    expect((await get('/comptes', act.corps.jetonAcces)).statut).toBe(200);
    // Le jeton MFA d'enrôlement ne sert plus une fois un facteur configuré.
    expect((await post('/mfa/totp/initier', { jetonMfa: c.corps.jetonMfa })).statut).toBe(409);
    etat.sa = { secret: init.corps.secret, jeton: act.corps.jetonAcces };
  });

  it('connexion suivante : mot de passe puis code, anti-rejeu du code', async () => {
    const c = await post('/auth/connexion', { email: 'anthony@exemple.fr', motDePasse: MDP });
    expect(c.corps).toMatchObject({ etape: 'mfa', methodes: ['totp'] });
    const ok = await post('/auth/mfa/totp', { jetonMfa: c.corps.jetonMfa, code: code(etat.sa.secret, 1) });
    expect(ok.statut).toBe(200);
    const c2 = await post('/auth/connexion', { email: 'anthony@exemple.fr', motDePasse: MDP });
    expect((await post('/auth/mfa/totp', { jetonMfa: c2.corps.jetonMfa, code: code(etat.sa.secret, 1) })).statut).toBe(401);
    // Un jeton MFA ne remplace pas un jeton d'accès.
    expect((await get('/moi', c2.corps.jetonMfa)).statut).toBe(401);
    etat.sa.jeton = ok.corps.jetonAcces;
  });

  it('hiérarchie des rôles : un Admin ne gère que des Users', async () => {
    const admin = await post('/comptes', { email: 'admin@exemple.fr', nom: 'Admin FDJ', role: 'admin' }, etat.sa.jeton);
    expect(admin.statut).toBe(201);
    // Un Admin peut se connecter sans poste (portail web).
    const a = await premiereConnexion('admin@exemple.fr', admin.corps.motDePasseTemporaire);
    etat.admin = { id: admin.corps.id, jeton: a.jetonAcces };
    expect((await post('/comptes', { email: 'x@exemple.fr', nom: 'X', role: 'admin' }, etat.admin.jeton)).statut).toBe(403);
    const user = await post('/comptes', { email: 'user@exemple.fr', nom: 'User 1', role: 'user' }, etat.admin.jeton);
    expect(user.statut).toBe(201);
    etat.user = { id: user.corps.id, mdpTemp: user.corps.motDePasseTemporaire };
    const saId = (await get('/moi', etat.sa.jeton)).corps.id;
    expect((await post(`/comptes/${saId}/reinitialiser-mfa`, {}, etat.admin.jeton)).statut).toBe(403);
    expect((await post('/comptes', { email: 'user@exemple.fr', nom: 'Doublon', role: 'user' }, etat.admin.jeton)).statut).toBe(409);
  });

  it('enrôlement d’un poste, connexion User depuis ce poste uniquement', async () => {
    const p = await post('/postes', { nom: 'PC tournée 1' }, etat.admin.jeton);
    expect(p.statut).toBe(201);
    expect(p.corps.codeEnrolement).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const e = await post('/postes/enroler', { code: p.corps.codeEnrolement.toLowerCase(), plateforme: 'windows' });
    expect(e.statut).toBe(200);
    expect((await post('/postes/enroler', { code: p.corps.codeEnrolement })).statut).toBe(401); // usage unique
    etat.poste = { id: e.corps.posteId, secret: e.corps.secretPoste };

    expect((await post('/auth/connexion', { email: 'user@exemple.fr', motDePasse: etat.user.mdpTemp })).statut).toBe(403);
    expect((await post('/auth/connexion', { email: 'user@exemple.fr', motDePasse: etat.user.mdpTemp, poste: { id: etat.poste.id, secret: 'x'.repeat(43) } })).statut).toBe(401);
    const u = await premiereConnexion('user@exemple.fr', etat.user.mdpTemp, etat.poste);
    etat.user.jeton = u.jetonAcces;
    etat.user.rafraichissement = u.jetonRafraichissement;
    expect((await get('/moi', u.jetonAcces)).corps).toMatchObject({ role: 'user', posteId: etat.poste.id });
    expect((await get('/comptes', u.jetonAcces)).statut).toBe(403);
    expect((await get('/audit', u.jetonAcces)).statut).toBe(403);
  });

  it('médiathèque : l’Admin ajoute et publie, le User ne voit et ne télécharge que le publié', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), randomBytes(5000)]);
    const envoi = (jeton: string, type = 'image/png', corps: Buffer = png) => app.inject({
      method: 'POST', url: `/medias?titre=${encodeURIComponent('Fond Loto')}&nom=fond.png`, payload: corps,
      headers: { authorization: `Bearer ${jeton}`, 'content-type': type }, ...ip,
    });
    expect((await envoi(etat.user.jeton)).statusCode).toBe(403);
    expect((await envoi(etat.admin.jeton, 'application/zip')).statusCode).toBe(415);
    const r = await envoi(etat.admin.jeton);
    expect(r.statusCode).toBe(201);
    const m = r.json();
    expect(m).toMatchObject({ titre: 'Fond Loto', type: 'image', taille: png.length, publie: false });
    expect(m.sha256).toBe(createHash('sha256').update(png).digest('hex'));
    // Non publié : invisible et non téléchargeable pour le User.
    expect((await get('/medias', etat.user.jeton)).corps).toEqual([]);
    expect((await get(`/medias/${m.id}/fichier`, etat.user.jeton)).statut).toBe(404);
    expect((await get('/medias', etat.admin.jeton)).corps).toHaveLength(1);
    const pub = await app.inject({ method: 'PATCH', url: `/medias/${m.id}`, payload: { publie: true }, headers: { authorization: `Bearer ${etat.admin.jeton}` }, ...ip });
    expect(pub.json().publie).toBe(true);
    expect((await get('/medias', etat.user.jeton)).corps.map((x: { id: string }) => x.id)).toEqual([m.id]);
    const f = await app.inject({ method: 'GET', url: `/medias/${m.id}/fichier`, headers: { authorization: `Bearer ${etat.user.jeton}` }, ...ip });
    expect(f.statusCode).toBe(200);
    expect(f.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(f.rawPayload, png)).toBe(0);
    // Un second média, supprimé : l'objet S3 part avec lui.
    const r2 = await envoi(etat.admin.jeton, 'video/mp4', randomBytes(100));
    expect(r2.json().type).toBe('video');
    expect(objets.size).toBe(2);
    const del = await app.inject({ method: 'DELETE', url: `/medias/${r2.json().id}`, headers: { authorization: `Bearer ${etat.admin.jeton}` }, ...ip });
    expect(del.statusCode).toBe(200);
    expect(objets.size).toBe(1);
  });

  it('scènes partagées : l’Admin prépare et publie, le User reçoit, les médias utilisés sont publiés', async () => {
    const req = (method: 'PUT' | 'DELETE', url: string, jeton: string, payload?: unknown) =>
      app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${jeton}` }, ...ip });
    const prive = await app.inject({
      method: 'POST', url: '/medias?titre=Logo&nom=logo.png', payload: randomBytes(300),
      headers: { authorization: `Bearer ${etat.admin.jeton}`, 'content-type': 'image/png' }, ...ip,
    });
    const mediaId = prive.json().id as string;
    const id = randomUUID();
    const scene = {
      titre: 'Grand jeu', catalogue: 2, place: 4, fond: { couleur: '#00205b', mediaId: null },
      couches: [
        { id: 'k1', genre: 'media', nom: 'Logo', mediaId, son: false, x: 10, y: 10, l: 400, h: 300, opacite: 1, visible: true, verrou: false },
        { id: 'k2', genre: 'texte', nom: 'Titre', contenu: 'GRAND JEU', x: 100, y: 600, l: 1400, h: 130, opacite: 1, visible: true, verrou: false,
          style: { police: 'Arial', taille: 110, couleur: '#ffffff', alignement: 'center', gras: true, italique: false, ombre: true, contour: false, couleurContour: '#000000' } },
      ],
    };
    expect((await req('PUT', `/compositions/${id}`, etat.user.jeton, scene)).statusCode).toBe(403);
    expect((await req('PUT', `/compositions/${id}`, etat.admin.jeton, { ...scene, catalogue: 99 })).statusCode).toBe(400);
    const cree = await req('PUT', `/compositions/${id}`, etat.admin.jeton, scene);
    expect(cree.statusCode).toBe(200);
    expect(cree.json()).toMatchObject({ id, titre: 'Grand jeu', publie: false, mediasPublies: 0 });
    // Privée : seuls les Admins la voient.
    expect((await get('/compositions', etat.user.jeton)).corps).toEqual([]);
    expect((await get('/compositions', etat.admin.jeton)).corps).toHaveLength(1);
    const pub = await req('PUT', `/compositions/${id}`, etat.admin.jeton, { ...scene, publie: true });
    expect(pub.json()).toMatchObject({ publie: true, mediasPublies: 1 });
    const vue = (await get('/compositions', etat.user.jeton)).corps;
    expect(vue).toHaveLength(1);
    expect(vue[0].couches[1].contenu).toBe('GRAND JEU');
    expect((await get('/medias', etat.user.jeton)).corps.map((m: { id: string }) => m.id)).toContain(mediaId);
    // Une modification garde la publication.
    expect((await req('PUT', `/compositions/${id}`, etat.admin.jeton, { ...scene, titre: 'Grand jeu 2' })).json().publie).toBe(true);
    expect((await req('DELETE', `/compositions/${id}`, etat.admin.jeton)).statusCode).toBe(200);
    expect((await get('/compositions', etat.user.jeton)).corps).toEqual([]);
  });

  it('catalogues et séquences : l’Admin nomme les onglets, prépare une séquence, la publie avec ses scènes', async () => {
    const req = (method: 'PUT' | 'DELETE', url: string, jeton: string, payload?: unknown) =>
      app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${jeton}` }, ...ip });
    expect((await get('/catalogues', etat.user.jeton)).corps).toHaveLength(5);
    expect((await req('PUT', '/catalogues/1', etat.user.jeton, { nom: 'Loto' })).statusCode).toBe(403);
    expect((await req('PUT', '/catalogues/1', etat.admin.jeton, { nom: 'Loto' })).json()).toEqual({ numero: 1, nom: 'Loto' });
    expect((await req('PUT', '/catalogues/6', etat.admin.jeton, { nom: 'Tournée été' })).statusCode).toBe(200);
    const cats = (await get('/catalogues', etat.user.jeton)).corps as { numero: number; nom: string }[];
    expect(cats.map((c) => c.nom)).toEqual(['Loto', 'Catalogue 2', 'Catalogue 3', 'Catalogue 4', 'Catalogue 5', 'Tournée été']);
    // Une scène privée utilisant un média privé, mise dans une séquence publiée.
    const media = (await app.inject({
      method: 'POST', url: '/medias?titre=Fond&nom=fond.png', payload: randomBytes(200),
      headers: { authorization: `Bearer ${etat.admin.jeton}`, 'content-type': 'image/png' }, ...ip,
    })).json();
    const sceneId = randomUUID();
    await req('PUT', `/compositions/${sceneId}`, etat.admin.jeton, { titre: 'Accueil', catalogue: 6, place: 0, fond: { couleur: '#000000', mediaId: media.id }, couches: [] });
    expect((await req('DELETE', '/catalogues/6', etat.admin.jeton)).statusCode).toBe(409);
    const seqId = randomUUID();
    const seq = { titre: 'Ouverture', catalogue: 6, place: 1, boucle: true, elements: [{ id: 'e1', duree: 8, source: { genre: 'composition', compositionId: sceneId } }] };
    expect((await req('PUT', `/sequences/${seqId}`, etat.admin.jeton, seq)).json()).toMatchObject({ publie: false, scenesPubliees: 0 });
    expect((await get('/sequences', etat.user.jeton)).corps).toEqual([]);
    const pub = (await req('PUT', `/sequences/${seqId}`, etat.admin.jeton, { ...seq, publie: true })).json();
    expect(pub).toMatchObject({ publie: true, scenesPubliees: 1, mediasPublies: 1 });
    const vue = (await get('/sequences', etat.user.jeton)).corps;
    expect(vue).toMatchObject([{ id: seqId, titre: 'Ouverture', catalogue: 6, place: 1, boucle: true }]);
    expect((await get('/compositions', etat.user.jeton)).corps.map((c: { id: string }) => c.id)).toEqual([sceneId]);
    await req('DELETE', `/sequences/${seqId}`, etat.admin.jeton);
    await req('DELETE', `/compositions/${sceneId}`, etat.admin.jeton);
    expect((await req('DELETE', '/catalogues/6', etat.admin.jeton)).statusCode).toBe(200);
  });

  it('mises à jour de l’app : le Super Admin dépose et publie, le flux public sert la version', async () => {
    const exe = Buffer.concat([Buffer.from('MZ'), randomBytes(20000)]);
    const depot = (jeton: string, version: string, corps: Buffer = exe) => app.inject({
      method: 'POST', url: `/versions?version=${version}&notes=${encodeURIComponent('Scènes partagées')}`, payload: corps,
      headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/octet-stream' }, ...ip,
    });
    expect((await get('/mises-a-jour/latest.yml')).statut).toBe(404);
    expect((await get('/mises-a-jour/derniere')).corps).toEqual({ version: null });
    expect((await get('/telecharger')).statut).toBe(404);
    expect((await depot(etat.admin.jeton, '0.4.0')).statusCode).toBe(403);
    expect((await depot(etat.sa.jeton, 'quatre')).statusCode).toBe(400);
    expect((await depot(etat.sa.jeton, '0.4.0', Buffer.from('PK pas un exe'))).statusCode).toBe(400);
    const r = await depot(etat.sa.jeton, '0.4.0');
    expect(r.statusCode).toBe(201);
    const v = r.json();
    expect(v).toMatchObject({ version: '0.4.0', nomFichier: 'FDJ-Events-0.4.0-installation.exe', taille: exe.length, publiee: false });
    expect((await depot(etat.sa.jeton, '0.4.0')).statusCode).toBe(409);
    expect((await get('/mises-a-jour/latest.yml')).statut).toBe(404);
    const pub = await app.inject({ method: 'PATCH', url: `/versions/${v.id}`, payload: { publiee: true }, headers: { authorization: `Bearer ${etat.sa.jeton}` }, ...ip });
    expect(pub.json().publiee).toBe(true);
    const yml = await get('/mises-a-jour/latest.yml');
    expect(yml.statut).toBe(200);
    const sha = createHash('sha512').update(exe).digest('base64');
    expect(yml.corps).toContain('version: 0.4.0');
    expect(yml.corps).toContain(`sha512: ${sha}`);
    expect(yml.corps).toContain('path: FDJ-Events-0.4.0-installation.exe');
    const f = await app.inject({ method: 'GET', url: '/mises-a-jour/FDJ-Events-0.4.0-installation.exe', ...ip });
    expect(f.statusCode).toBe(200);
    expect(Buffer.compare(f.rawPayload, exe)).toBe(0);
    expect((await get('/mises-a-jour/autre.exe')).statut).toBe(404);
    // Une seule version publiée à la fois.
    const v2 = (await depot(etat.sa.jeton, '0.4.1')).json();
    await app.inject({ method: 'PATCH', url: `/versions/${v2.id}`, payload: { publiee: true }, headers: { authorization: `Bearer ${etat.sa.jeton}` }, ...ip });
    const liste = (await get('/versions', etat.sa.jeton)).corps as { version: string; publiee: boolean }[];
    expect(liste.filter((x) => x.publiee).map((x) => x.version)).toEqual(['0.4.1']);
    expect((await get('/mises-a-jour/latest.yml')).corps).toContain('version: 0.4.1');
    // Bouton « Télécharger l'app desktop » du portail : public, pointe sur la version publiée.
    expect((await get('/mises-a-jour/derniere')).corps).toMatchObject({ version: '0.4.1', fichier: 'FDJ-Events-0.4.1-installation.exe', url: '/mises-a-jour/FDJ-Events-0.4.1-installation.exe' });
    const redir = await app.inject({ method: 'GET', url: '/telecharger', ...ip });
    expect(redir.statusCode).toBe(302);
    expect(redir.headers.location).toBe('/mises-a-jour/FDJ-Events-0.4.1-installation.exe');
    // Le poste annonce sa version à chaque synchro : le portail voit qu'il est en retard.
    await app.inject({ method: 'GET', url: '/medias', headers: { authorization: `Bearer ${etat.user.jeton}`, 'user-agent': 'FDJ-Events-Desktop/0.4.0 (win32)' }, ...ip });
    const poste = ((await get('/postes', etat.admin.jeton)).corps as { id: string; versionApp: string; aJour: boolean; versionPubliee: string }[]).find((x) => x.id === etat.poste.id);
    expect(poste).toMatchObject({ versionApp: '0.4.0', aJour: false, versionPubliee: '0.4.1' });
  });

  it('rotation des jetons de rafraîchissement et détection de réutilisation', async () => {
    // Après le changement de mot de passe, la session courante reste valide.
    const sansPoste = await post('/auth/rafraichir', { jetonRafraichissement: etat.user.rafraichissement });
    expect(sansPoste.statut).toBe(401); // poste exigé
    const r1 = await post('/auth/rafraichir', { jetonRafraichissement: etat.user.rafraichissement, poste: etat.poste });
    // Le premier essai sans poste n'a pas consommé le jeton.
    expect(r1.statut).toBe(200);
    expect((await get('/moi', r1.corps.jetonAcces)).statut).toBe(200);
    // Réutiliser l'ancien jeton : la session entière est coupée.
    expect((await post('/auth/rafraichir', { jetonRafraichissement: etat.user.rafraichissement, poste: etat.poste })).statut).toBe(401);
    expect((await get('/moi', r1.corps.jetonAcces)).statut).toBe(401);
    expect((await post('/auth/rafraichir', { jetonRafraichissement: r1.corps.jetonRafraichissement, poste: etat.poste })).statut).toBe(401);
  });

  it('révoquer un poste coupe immédiatement ses sessions', async () => {
    const c = await post('/auth/connexion', { email: 'user@exemple.fr', motDePasse: MDP, poste: etat.poste });
    // L'Admin réinitialise la MFA du User (téléphone perdu) : nouvel enrôlement au prochain login.
    expect((await post(`/comptes/${etat.user.id}/reinitialiser-mfa`, {}, etat.admin.jeton)).statut).toBe(200);
    const c2 = await post('/auth/connexion', { email: 'user@exemple.fr', motDePasse: MDP, poste: etat.poste });
    expect(c.corps.etape).toBe('mfa');
    expect(c2.corps.etape).toBe('mfa_enrolement');
    const init = await post('/mfa/totp/initier', { jetonMfa: c2.corps.jetonMfa });
    const s = await post('/mfa/totp/activer', { jetonMfa: c2.corps.jetonMfa, code: code(init.corps.secret) });
    expect((await get('/moi', s.corps.jetonAcces)).statut).toBe(200);
    const rev = await post(`/postes/${etat.poste.id}/revoquer`, {}, etat.admin.jeton);
    expect(rev.corps.sessionsRevoquees).toBeGreaterThanOrEqual(1);
    expect((await get('/moi', s.corps.jetonAcces)).statut).toBe(401);
    expect((await post('/auth/connexion', { email: 'user@exemple.fr', motDePasse: MDP, poste: etat.poste })).corps.erreur).toBe('poste_invalide');
  });

  it('désactiver un compte coupe ses sessions', async () => {
    const r = await app.inject({ method: 'PATCH', url: `/comptes/${etat.admin.id}`, payload: { actif: false }, headers: { authorization: `Bearer ${etat.sa.jeton}` }, ...ip });
    expect(r.statusCode).toBe(200);
    expect((await get('/moi', etat.admin.jeton)).statut).toBe(401);
    expect((await post('/auth/connexion', { email: 'admin@exemple.fr', motDePasse: MDP })).statut).toBe(401);
  });

  it('bloque le compte après 10 mauvais mots de passe', async () => {
    for (let i = 0; i < 10; i++) await post('/auth/connexion', { email: 'anthony@exemple.fr', motDePasse: 'mauvais-mot-de-passe' });
    expect((await post('/auth/connexion', { email: 'anthony@exemple.fr', motDePasse: MDP })).statut).toBe(401);
    await ctx.pool.query("UPDATE comptes SET bloque_jusqu_a = NULL WHERE email = 'anthony@exemple.fr'");
    expect((await post('/auth/connexion', { email: 'anthony@exemple.fr', motDePasse: MDP })).statut).toBe(200);
  });

  it('journal d’audit consultable et chaîne vérifiable', async () => {
    const j = await get('/audit?limite=500', etat.sa.jeton);
    expect(j.statut).toBe(200);
    const actions = new Set(j.corps.map((l: { action: string }) => l.action));
    for (const a of ['compte.creation', 'connexion.mot_de_passe', 'session.ouverte', 'poste.enrolement', 'poste.revocation', 'jeton.rafraichissement', 'compte.modification', 'media.ajout', 'media.modification', 'media.suppression', 'composition.creation', 'composition.publication', 'composition.suppression', 'version.ajout', 'version.publication', 'sequence.creation', 'sequence.publication', 'catalogue.modification'])
      expect(actions).toContain(a);
    expect((await get('/audit/verification', etat.sa.jeton)).corps.intact).toBe(true);
    // Une modification a posteriori est détectée.
    await ctx.pool.query("UPDATE audit SET resultat = 'ok' WHERE resultat = 'refus' ORDER BY id LIMIT 1");
    const v = await get('/audit/verification', etat.sa.jeton);
    expect(v.corps.intact).toBe(false);
  });
});
