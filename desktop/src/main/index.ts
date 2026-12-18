// Processus principal de l'app des postes FDJ Events.
import { app, BrowserWindow, dialog, ipcMain, Menu, net, powerSaveBlocker, type IpcMainInvokeEvent } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type {
  Catalogue, CommandeSortie, Composition, CoucheRendue, EtatApp, EtatLecture, EtatPlaylist, Media, MediaRendu, Playlist, Resultat, Scene, Source, Texte,
} from '../shared/types.js';
import { CATALOGUES_DEFAUT, catalogueValide, migrerPlaylists, migrerTextes } from '../shared/compositions.js';
import { CacheMedias, FichierChiffre } from './cache.js';
import { ClientApi, ErreurApi, ErreurReseau, normaliserServeur } from './client.js';
import { Coffre, SERVEUR_DEFAUT } from './coffre.js';
import { FileEnvois } from './envois.js';
import { LecteurPlaylist } from './lecteur.js';
import { CollectionEquipe, type Envoi, type Rapport, type Transport } from './equipe.js';
import { ETAT_MAJ_INITIAL, MisesAJour } from './miseAJour.js';
import { brancherProtocole, declarerSchema, urlMedia } from './protocole.js';
import { securiserFenetre } from './securite.js';
import { estPosteRevoque, Session } from './session.js';
import { GestionSortie } from './sortie.js';

/** Formats acceptés par la médiathèque (comme l'API). */
const MIME_PAR_EXTENSION: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
};

const DOSSIER_RENDU = join(__dirname, 'renderer');
// Vérification légère (liste des médias) ; seuls les fichiers nouveaux sont téléchargés.
const INTERVALLE_SYNCHRO_MS = 60 * 1000;
const DELAI_SYNCHRO_FOCUS_MS = 15 * 1000;
const INTERVALLE_RECONNEXION_MS = 60 * 1000;

// Dossier de données séparé (tests, ou plusieurs profils sur un même PC).
if (process.env.FDJ_DOSSIER_DONNEES) app.setPath('userData', process.env.FDJ_DOSSIER_DONNEES);
declarerSchema();
if (!app.requestSingleInstanceLock()) app.quit();

let consoleFenetre: BrowserWindow | null = null;
let coffre: Coffre;
let session: Session;
let cache: CacheMedias | null = null;
/** Fichiers que ce poste vient d'envoyer : copiés dans le cache depuis le disque au lieu d'être retéléchargés. */
const fichiersEnvoyes = new Map<string, string>();
let synchroDemandee = false;
const envois = new FileEnvois({
  lire: (chemin) => createReadStream(chemin),
  envoyer: (f, flux, signal) => session.envoyer<Media>(
    `/medias?${new URLSearchParams({ titre: f.nom.replace(/\.[^.]+$/, ''), nom: f.nom })}`, flux, f.mime!, signal),
  apresEnvoi: (media, f) => {
    fichiersEnvoyes.set(media.id, f.chemin);
    void synchroniser();
  },
  publier: (liste) => envoyerConsole('console:envois', liste),
  messageErreur: (e) => {
    if (e instanceof ErreurReseau) return 'Connexion au serveur perdue pendant l’envoi. Vérifie internet puis clique sur Réessayer.';
    if (e instanceof ErreurApi && e.statut === 413) return 'Fichier trop gros (4 Go maximum).';
    if (e instanceof ErreurApi && e.statut === 401) return 'Session expirée : reconnecte-toi puis réessaie.';
    return (e as Error).message || 'Erreur inconnue.';
  },
});
let sortie: GestionSortie;
let lecteur: LecteurPlaylist;
let compositions: FichierChiffre<Composition[]> | null = null;
let equipe: CollectionEquipe<Composition> | null = null;
let sequencesEquipe: CollectionEquipe<Playlist> | null = null;
let catalogues: FichierChiffre<Catalogue[]> | null = null;
let playlists: FichierChiffre<Playlist[]> | null = null;
let minuterieSynchro: NodeJS.Timeout | null = null;

const etat: EtatApp = {
  phase: 'demarrage',
  serveur: '',
  version: app.getVersion(),
  poste: null,
  utilisateur: null,
  enLigne: false,
  doitChangerMotDePasse: false,
  message: null,
  synchro: { enCours: false, fait: 0, total: 0, derniere: null, erreur: null },
  miseAJour: { ...ETAT_MAJ_INITIAL },
};
let maj: MisesAJour | null = null;
/** Nouvelle vérification de version toutes les 30 minutes quand l'app reste ouverte. */
const INTERVALLE_MAJ_MS = 30 * 60_000;

function envoyerConsole(canal: string, valeur: unknown): void {
  if (consoleFenetre && !consoleFenetre.isDestroyed()) consoleFenetre.webContents.send(canal, valeur);
}

function publierEtat(maj: Partial<EtatApp> = {}): void {
  Object.assign(etat, maj);
  const d = session.donnees;
  etat.serveur = d.serveur;
  etat.poste = d.poste ? { id: d.poste.id, nom: d.poste.nom } : null;
  etat.utilisateur = session.utilisateur;
  etat.doitChangerMotDePasse = session.doitChangerMotDePasse;
  etat.synchro.derniere ??= d.derniereSynchro ?? null;
  envoyerConsole('console:etat', etat);
}

// ---------- Cache et données locales ----------

/** Ouvre le cache du poste et les données (scènes, playlists) de l'utilisateur connecté. */
function ouvrirDonnees(): void {
  const d = session.donnees;
  let cle = d.cleCache;
  if (!cle) {
    cle = randomBytes(32).toString('base64');
    coffre.ecrire({ ...d, cleCache: cle });
  }
  const k = Buffer.from(cle, 'base64');
  const racine = join(app.getPath('userData'), 'cache');
  cache = new CacheMedias(racine, k);
  const u = session.utilisateur;
  if (u) {
    const dossier = join(app.getPath('userData'), 'donnees', createHash('sha256').update(u.email).digest('hex').slice(0, 16));
    mkdirSync(dossier, { recursive: true });
    compositions = new FichierChiffre(join(dossier, 'compositions.bin'), k, () => []);
    playlists = new FichierChiffre(join(dossier, 'playlists.bin'), k, () => []);
    equipe = new CollectionEquipe<Composition>(
      new FichierChiffre(join(dossier, 'equipe.bin'), k, () => []),
      new FichierChiffre<Envoi<Composition>[]>(join(dossier, 'envois-scenes.bin'), k, () => []),
    );
    sequencesEquipe = new CollectionEquipe<Playlist>(
      new FichierChiffre(join(dossier, 'equipe-sequences.bin'), k, () => []),
      new FichierChiffre<Envoi<Playlist>[]>(join(dossier, 'envois-sequences.bin'), k, () => []),
    );
    catalogues = new FichierChiffre<Catalogue[]>(join(dossier, 'catalogues.bin'), k, () => CATALOGUES_DEFAUT);
    migrerAnciensTextes(join(dossier, 'textes.bin'), k);
    if (estAdmin()) confierContenusPersonnels();
  }
}

const estAdmin = () => ['admin', 'super_admin'].includes(session.utilisateur?.role ?? '');

/** Un Admin travaille pour l'équipe : ses scènes et séquences personnelles partent sur le VPS (privées). */
function confierContenusPersonnels(): void {
  if (compositions && equipe) {
    for (const c of compositions.lire()) equipe.enregistrer({ ...c, equipe: true, publie: false });
    compositions.ecrire([]);
  }
  if (playlists && sequencesEquipe) {
    for (const p of playlists.lire()) sequencesEquipe.enregistrer({ ...p, equipe: true, publie: false });
    playlists.ecrire([]);
  }
}

/** Toutes les scènes visibles : celles de l'équipe, puis les scènes personnelles. */
function toutesScenes(): Composition[] {
  return [...(equipe?.lire() ?? []), ...(compositions?.lire() ?? [])];
}
function toutesSequences(): Playlist[] {
  return [...(sequencesEquipe?.lire() ?? []), ...(playlists?.lire() ?? [])];
}

function transport<T extends { id: string }>(route: string): Transport<T> {
  return {
    lister: () => session.appel<T[]>('GET', route),
    enregistrer: (c: T) => session.appel<Rapport>('PUT', `${route}/${encodeURIComponent(c.id)}`, c),
    supprimer: async (id: string) => {
      try {
        await session.appel('DELETE', `${route}/${encodeURIComponent(id)}`);
      } catch (e) {
        if (!(e instanceof ErreurApi && e.statut === 404)) throw e;
      }
    },
    estReseau: (e: unknown) => e instanceof ErreurReseau || (e instanceof ErreurApi && e.statut === 401),
  };
}
const transportScenes = transport<Composition>('/compositions');
const transportSequences = transport<Playlist>('/sequences');

/** Séquences d'abord (les publier publie leurs scènes), puis scènes, puis onglets du plateau. */
async function synchroniserContenus(): Promise<{ erreurs: string[]; rapport: Rapport }> {
  const erreurs: string[] = [];
  const rapport: Rapport = {};
  const ajouter = (r: { erreurs: string[]; rapport: Rapport }) => {
    erreurs.push(...r.erreurs);
    for (const [k, v] of Object.entries(r.rapport)) rapport[k] = (rapport[k] ?? 0) + v;
  };
  if (sequencesEquipe) ajouter(await sequencesEquipe.synchroniser(transportSequences));
  if (equipe) ajouter(await equipe.synchroniser(transportScenes));
  if (catalogues) {
    const liste = await session.appel<Catalogue[]>('GET', '/catalogues');
    if (liste.length) catalogues.ecrire(liste);
  }
  return { erreurs, rapport };
}

let minuterieEnvois: NodeJS.Timeout | null = null;
/** Envoi groupé des modifications d'un Admin, peu après la dernière (l'éditeur enregistre souvent). */
function envoyerBientot(delai = 1500): void {
  if (minuterieEnvois) clearTimeout(minuterieEnvois);
  minuterieEnvois = setTimeout(() => {
    minuterieEnvois = null;
    void envoyerContenus();
  }, delai);
}

async function envoyerContenus(): Promise<Rapport> {
  if (!etat.enLigne) return {};
  try {
    const r = await synchroniserContenus();
    if (r.erreurs.length) publierEtat({ synchro: { ...etat.synchro, erreur: r.erreurs.join(' ; ') } });
    return r.rapport;
  } catch {
    return {}; // hors ligne : la file sera rejouée à la prochaine synchro
  } finally {
    envoyerConsole('console:catalogue', null);
  }
}

/** 0.3 : les textes de l'ancien outil deviennent des scènes (le fichier d'origine est gardé). */
function migrerAnciensTextes(chemin: string, cle: Buffer): void {
  if (!compositions || !playlists || !existsSync(chemin)) return;
  try {
    const textes = new FichierChiffre<Texte[]>(chemin, cle, () => []).lire();
    const nouvelles = migrerTextes(textes, compositions.lire());
    if (nouvelles.length) compositions.ecrire([...compositions.lire(), ...nouvelles]);
    const p = migrerPlaylists(playlists.lire());
    if (p.modifiee) playlists.ecrire(p.playlists);
    renameSync(chemin, `${chemin}.converti`);
  } catch (e) {
    console.error('Conversion des textes impossible', e);
  }
}

function fermerDonnees(): void {
  envois.annulerTout();
  envois.vider();
  lecteur.arreter();
  compositions = null;
  equipe = null;
  sequencesEquipe = null;
  catalogues = null;
  playlists = null;
}

/** Médias, textes et playlists : tout ce qui est local part avec la clé du cache. */
function effacerLocal(): void {
  for (const d of ['cache', 'donnees']) rmSync(join(app.getPath('userData'), d), { recursive: true, force: true });
}

/** Poste révoqué par un Admin : on efface tout ce qui est local. */
function posteRevoque(): void {
  arreterMinuteries();
  fermerDonnees();
  sortie.envoyer({ type: 'scene', scene: { genre: 'noir' } });
  cache = null;
  effacerLocal();
  session.oublierPoste();
  publierEtat({ phase: 'enrolement', enLigne: false, message: 'Ce poste a été révoqué par un administrateur. Le contenu local a été effacé. Demande un nouveau code d’enrôlement.' });
}

// ---------- Synchronisation ----------

let synchroEnCours: Promise<void> | null = null;

async function synchroniser(): Promise<void> {
  // Une synchro déjà lancée n'a peut-être pas vu le dernier média envoyé : on en refait une juste après.
  if (synchroEnCours) synchroDemandee = true;
  synchroEnCours ??= (async () => {
    if (!cache) return;
    publierEtat({ synchro: { ...etat.synchro, enCours: true, fait: 0, total: 0, erreur: null } });
    try {
      // Scènes de l'équipe d'abord (une scène publiée publie aussi ses médias).
      const erreursScenes = (await synchroniserContenus()).erreurs;
      // Users : le serveur ne renvoie que le publié. Admins : tout, privé compris (tag dans la console).
      const publies = await session.appel<Media[]>('GET', '/medias');
      const c = cache;
      const telecharger = (m: Media) => {
        const local = fichiersEnvoyes.get(m.id);
        return Promise.resolve(local && existsSync(local) ? createReadStream(local) : session.telecharger(`/medias/${m.id}/fichier`));
      };
      let premier = true;
      const r = await c.synchroniser(publies, telecharger, (p) => {
        // Le catalogue est à jour dès le début : les nouveaux médias s'affichent tout de suite.
        if (premier) envoyerConsole('console:catalogue', null);
        premier = false;
        publierEtat({ synchro: { ...etat.synchro, enCours: true, fait: p.fait, total: p.total } });
      });
      for (const m of publies) fichiersEnvoyes.delete(m.id);
      const derniere = new Date().toISOString();
      coffre.ecrire({ ...coffre.lire(), derniereSynchro: derniere });
      publierEtat({
        enLigne: true,
        synchro: { enCours: false, fait: r.telecharges, total: r.telecharges, derniere, erreur: [...erreursScenes, ...r.erreurs].join(' ; ') || null },
      });
    } catch (e) {
      if (estPosteRevoque(e)) return posteRevoque();
      if (e instanceof ErreurApi && e.statut === 401) {
        fermerDonnees();
        publierEtat({ phase: 'connexion', message: 'Ta session a expiré : reconnecte-toi.', synchro: { ...etat.synchro, enCours: false } });
        return;
      }
      publierEtat({ enLigne: !(e instanceof ErreurReseau), synchro: { ...etat.synchro, enCours: false, erreur: (e as Error).message } });
    } finally {
      envoyerConsole('console:catalogue', null);
    }
  })().finally(() => {
    synchroEnCours = null;
    if (synchroDemandee) {
      synchroDemandee = false;
      void synchroniser();
    }
  });
  return synchroEnCours;
}

function arreterMinuteries(): void {
  if (minuterieSynchro) clearTimeout(minuterieSynchro);
  minuterieSynchro = null;
}

/** En ligne : synchro toutes les 5 min. Hors ligne : nouvel essai de reconnexion chaque minute. */
function planifier(): void {
  arreterMinuteries();
  if (etat.phase !== 'pret') return;
  minuterieSynchro = setTimeout(async () => {
    if (!etat.enLigne) {
      const r = await session.reprendre().catch(() => 'hors_ligne' as const);
      if (r === 'poste_revoque') return posteRevoque();
      if (r === 'connexion') {
        fermerDonnees();
        return publierEtat({ phase: 'connexion', message: 'Ta session a expiré : reconnecte-toi.' });
      }
      publierEtat({ enLigne: r === 'en_ligne' });
    }
    if (etat.enLigne) await synchroniser();
    planifier();
  }, etat.enLigne ? INTERVALLE_SYNCHRO_MS : INTERVALLE_RECONNEXION_MS);
}

async function entrer(enLigne: boolean): Promise<void> {
  ouvrirDonnees();
  publierEtat({ phase: 'pret', enLigne, message: enLigne ? null : 'Mode hors ligne : diffusion du contenu déjà synchronisé.' });
  envoyerConsole('console:catalogue', null);
  if (enLigne && !session.doitChangerMotDePasse) await synchroniser();
  planifier();
}

// ---------- Diffusion ----------

function mediaRendu(id: string | null): MediaRendu | null {
  if (!id) return null;
  const f = cache?.trouver(id);
  if (!f || (f.media.type !== 'image' && f.media.type !== 'video')) return null;
  return { type: f.media.type, url: urlMedia(f.media.id) };
}

function scenePour(source: Source, boucle: boolean): Scene | null {
  if (source.genre === 'media') {
    const f = cache?.trouver(source.mediaId);
    if (!f) return null;
    if (f.media.type === 'image') return { genre: 'image', url: urlMedia(f.media.id), titre: f.media.titre };
    if (f.media.type === 'video') return { genre: 'video', url: urlMedia(f.media.id), titre: f.media.titre, boucle };
    return null;
  }
  const id = source.genre === 'composition' ? source.compositionId : source.texteId;
  const c = toutesScenes().find((x) => x.id === id);
  if (!c) return null;
  const couches: CoucheRendue[] = [];
  for (const k of c.couches) {
    if (!k.visible) continue;
    if (k.genre === 'texte') couches.push(k);
    else {
      const media = mediaRendu(k.mediaId);
      if (media) couches.push({ ...k, media });
    }
  }
  return { genre: 'composition', titre: c.titre, fond: { couleur: c.fond.couleur, media: mediaRendu(c.fond.mediaId) }, couches };
}

// ---------- IPC ----------

async function resultat<T>(fn: () => Promise<T>): Promise<Resultat<T>> {
  try {
    return { ok: true, valeur: await fn() };
  } catch (e) {
    if (estPosteRevoque(e)) {
      posteRevoque();
      return { ok: false, message: 'Ce poste a été révoqué.', code: 'poste_invalide' };
    }
    if (e instanceof ErreurApi) return { ok: false, message: e.message, code: e.code };
    return { ok: false, message: (e as Error).message };
  }
}

/** Seule la fenêtre console peut piloter l'app. */
function depuisConsole(ev: IpcMainInvokeEvent): void {
  if (!consoleFenetre || ev.sender.id !== consoleFenetre.webContents.id) throw new Error('Appel refusé.');
}

function exiger<T>(v: T | null): T {
  if (!v) throw new Error('Connexion requise.');
  return v;
}

function brancherIpc(): void {
  const gerer = (canal: string, fn: (...args: any[]) => unknown) =>
    ipcMain.handle(canal, (ev, ...args) => {
      depuisConsole(ev);
      return fn(...args);
    });

  gerer('etat', () => etat);

  gerer('enroler', (serveur: string, code: string) => resultat(async () => {
    const s = normaliserServeur(serveur);
    await session.enroler(s, String(code));
    publierEtat({ phase: 'connexion', message: 'Poste enrôlé. Tu peux te connecter.' });
    return null;
  }));

  gerer('connexion', (email: string, mdp: string) => resultat(() => session.connexion(String(email), String(mdp))));

  const apresConnexion = async (r: { etape: string }) => {
    if (r.etape === 'connecte') await entrer(true);
    return r;
  };
  gerer('verifierTotp', (code: string) => resultat(async () => apresConnexion(await session.verifierTotp(String(code)))));
  gerer('initierTotp', () => resultat(() => session.initierTotp()));
  gerer('activerTotp', (code: string) => resultat(async () => apresConnexion(await session.activerTotp(String(code)))));

  gerer('changerMotDePasse', (actuel: string, nouveau: string) => resultat(async () => {
    await session.changerMotDePasse(String(actuel), String(nouveau));
    publierEtat();
    void synchroniser();
    return null;
  }));

  gerer('deconnexion', async () => {
    arreterMinuteries();
    fermerDonnees();
    sortie.envoyer({ type: 'scene', scene: { genre: 'noir' } });
    await session.deconnexion();
    publierEtat({ phase: 'connexion', message: 'Tu es déconnecté.' });
  });

  gerer('synchroniser', () => synchroniser());
  gerer('catalogue', () => cache?.medias() ?? []);

  gerer('ajouterMedias', () => resultat(async () => {
    if (!estAdmin()) throw new Error('Réservé aux Admins.');
    const choix = await dialog.showOpenDialog(consoleFenetre!, {
      title: 'Ajouter à la médiathèque',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images, vidéos et sons', extensions: Object.keys(MIME_PAR_EXTENSION) }],
    });
    if (choix.canceled) return 0;
    envois.ajouter(choix.filePaths.map((chemin) => ({
      chemin,
      nom: basename(chemin),
      taille: statSync(chemin).size,
      mime: MIME_PAR_EXTENSION[extname(chemin).slice(1).toLowerCase()] ?? null,
    })));
    return choix.filePaths.length;
  }));
  gerer('envois', () => envois.liste());
  gerer('annulerEnvoi', (id: string) => envois.annuler(String(id)));
  gerer('reessayerEnvoi', (id: string) => envois.reessayer(String(id)));
  gerer('viderEnvois', () => envois.vider());
  gerer('publierMedia', (id: string, publie: boolean) => resultat(async () => {
    if (!estAdmin()) throw new Error('Réservé aux Admins.');
    await session.appel('PATCH', `/medias/${encodeURIComponent(id)}`, { publie: !!publie });
    await synchroniser();
    return null;
  }));
  gerer('supprimerMedia', (id: string) => resultat(async () => {
    if (!estAdmin()) throw new Error('Réservé aux Admins.');
    await session.appel('DELETE', `/medias/${encodeURIComponent(id)}`);
    await synchroniser();
    return null;
  }));

  gerer('installerMiseAJour', async () => {
    await coffre.vider();
    maj?.installerMaintenant();
  });
  gerer('continuerSansMiseAJour', () => maj?.continuerSansAttendre());
  gerer('compositions', () => toutesScenes());
  gerer('enregistrerComposition', (c: Composition) => resultat(async () => {
    const propre: Composition = { ...c, catalogue: catalogueValide(c.catalogue), modifieLe: new Date().toISOString() };
    if (estAdmin()) {
      exiger(equipe).enregistrer({ ...propre, equipe: true, publie: !!c.publie });
      envoyerBientot();
      return null;
    }
    if (c.equipe || equipe?.trouver(c.id)) throw new Error('Scène de l’équipe : fais-en une copie pour la modifier.');
    const f = exiger(compositions);
    f.ecrire([...f.lire().filter((x) => x.id !== c.id), { ...propre, equipe: false, publie: undefined }]);
    return null;
  }));
  gerer('supprimerComposition', (id: string) => resultat(async () => {
    if (equipe?.trouver(id)) {
      if (!estAdmin()) throw new Error('Seul un Admin peut supprimer une scène de l’équipe.');
      equipe.supprimer(id);
      envoyerBientot(200);
      return null;
    }
    const f = exiger(compositions);
    f.ecrire(f.lire().filter((x) => x.id !== id));
    return null;
  }));
  gerer('publierComposition', (id: string, publie: boolean) => resultat(async () => {
    if (!estAdmin()) throw new Error('Réservé aux Admins.');
    const e = exiger(equipe);
    const c = e.trouver(id);
    if (!c) throw new Error('Scène introuvable.');
    e.enregistrer({ ...c, publie: !!publie });
    if (!etat.enLigne) return {};
    const r = await envoyerContenus();
    if (Object.values(r).some((n) => n > 0)) await synchroniser();
    return r;
  }));
  gerer('publierPlaylist', (id: string, publie: boolean) => resultat(async () => {
    if (!estAdmin()) throw new Error('Réservé aux Admins.');
    const e = exiger(sequencesEquipe);
    const p = e.trouver(id);
    if (!p) throw new Error('Séquence introuvable.');
    e.enregistrer({ ...p, publie: !!publie });
    if (!etat.enLigne) return {};
    const r = await envoyerContenus();
    if (Object.values(r).some((n) => n > 0)) await synchroniser();
    return r;
  }));
  gerer('catalogues', () => catalogues?.lire() ?? CATALOGUES_DEFAUT);
  gerer('nommerCatalogue', (numero: number, nom: string) => resultat(async () => {
    if (!estAdmin()) throw new Error('Réservé aux Admins.');
    if (!etat.enLigne) throw new Error('Connexion nécessaire pour modifier les catalogues.');
    await session.appel('PUT', `/catalogues/${catalogueValide(numero)}`, { nom: String(nom).trim().slice(0, 60) });
    const f = exiger(catalogues);
    f.ecrire([...f.lire().filter((c) => c.numero !== numero), { numero, nom: String(nom).trim().slice(0, 60) }].sort((a, b) => a.numero - b.numero));
    envoyerConsole('console:catalogue', null);
    return null;
  }));
  gerer('supprimerCatalogue', (numero: number) => resultat(async () => {
    if (!estAdmin()) throw new Error('Réservé aux Admins.');
    if (!etat.enLigne) throw new Error('Connexion nécessaire pour modifier les catalogues.');
    await session.appel('DELETE', `/catalogues/${catalogueValide(numero)}`);
    const f = exiger(catalogues);
    f.ecrire(f.lire().filter((c) => c.numero !== numero));
    envoyerConsole('console:catalogue', null);
    return null;
  }));
  gerer('playlists', () => toutesSequences());
  gerer('enregistrerPlaylist', (p: Playlist) => resultat(async () => {
    const propre: Playlist = {
      ...p, modifieLe: new Date().toISOString(),
      catalogue: p.catalogue == null ? null : catalogueValide(p.catalogue), place: p.catalogue == null ? null : Math.max(0, p.place ?? 0),
    };
    if (estAdmin()) {
      exiger(sequencesEquipe).enregistrer({ ...propre, equipe: true, publie: !!p.publie });
      envoyerBientot();
      return null;
    }
    if (p.equipe || sequencesEquipe?.trouver(p.id)) throw new Error('Séquence de l’équipe : fais-en une copie pour la modifier.');
    const f = exiger(playlists);
    f.ecrire([...f.lire().filter((x) => x.id !== p.id), { ...propre, equipe: false, publie: undefined }]);
    return null;
  }));
  gerer('supprimerPlaylist', (id: string) => resultat(async () => {
    if (sequencesEquipe?.trouver(id)) {
      if (!estAdmin()) throw new Error('Seul un Admin peut supprimer une séquence de l’équipe.');
      sequencesEquipe.supprimer(id);
      envoyerBientot(200);
      return null;
    }
    const f = exiger(playlists);
    f.ecrire(f.lire().filter((x) => x.id !== id));
    return null;
  }));

  gerer('diffuser', async (source: Source, options?: { boucle?: boolean }) => resultat(async () => {
    const scene = scenePour(source, !!options?.boucle);
    if (!scene) throw new Error('Contenu introuvable ou pas encore téléchargé.');
    lecteur.arreter();
    if (!sortie.etat().ouverte) await sortie.ouvrir(sortie.ecranParDefaut());
    sortie.envoyer({ type: 'scene', scene });
    return null;
  }));
  gerer('noir', () => {
    lecteur.arreter();
    sortie.envoyer({ type: 'scene', scene: { genre: 'noir' } });
  });
  gerer('commande', (c: CommandeSortie) => {
    if (['lecture', 'pause', 'position', 'volume'].includes(c.type)) sortie.envoyer(c);
  });
  gerer('jouerSon', async (mediaId: string | null) => {
    if (!mediaId) return sortie.envoyer({ type: 'son', url: null });
    const f = cache?.trouver(mediaId);
    if (!f || f.media.type !== 'son') return;
    if (!sortie.etat().ouverte) await sortie.ouvrir(sortie.ecranParDefaut());
    sortie.envoyer({ type: 'son', url: urlMedia(mediaId), titre: f.media.titre });
  });

  gerer('lancerPlaylist', (id: string, index?: number) => resultat(async () => {
    const p = toutesSequences().find((x) => x.id === id);
    if (!p) throw new Error('Séquence introuvable.');
    if (!sortie.etat().ouverte) await sortie.ouvrir(sortie.ecranParDefaut());
    if (!lecteur.lancer(p, index ?? 0)) throw new Error('La playlist est vide.');
    return null;
  }));
  gerer('playlistSuivant', () => lecteur.suivant());
  gerer('playlistPrecedent', () => lecteur.precedent());
  gerer('arreterPlaylist', () => lecteur.arreter());

  gerer('ouvrirSortie', (ecranId: number | null) => sortie.ouvrir(ecranId));
  gerer('fermerSortie', () => sortie.fermer());
  gerer('etatSortie', () => sortie.etat());

  // Messages de la fenêtre de sortie.
  ipcMain.on('sortie:pret', (ev) => { if (sortie.appartient(ev.sender.id)) sortie.pret(); });
  ipcMain.on('sortie:etat', (ev, e: EtatLecture) => { if (sortie.appartient(ev.sender.id)) envoyerConsole('console:lecture', e); });
  ipcMain.on('sortie:fin', (ev) => { if (sortie.appartient(ev.sender.id)) lecteur.finVideo(); });
}

// ---------- Fenêtres ----------

function creerConsole(): void {
  consoleFenetre = new BrowserWindow({
    title: 'FDJ Events',
    width: 1400,
    height: 880,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#0f1724',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload-console.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  securiserFenetre(consoleFenetre);
  consoleFenetre.once('ready-to-show', () => consoleFenetre?.show());
  // Retour sur la fenêtre : on vérifie tout de suite s'il y a du nouveau (au plus toutes les 15 s).
  consoleFenetre.on('focus', () => {
    const derniere = etat.synchro.derniere ? Date.parse(etat.synchro.derniere) : 0;
    if (etat.phase === 'pret' && etat.enLigne && !session.doitChangerMotDePasse && Date.now() - derniere > DELAI_SYNCHRO_FOCUS_MS) void synchroniser();
  });
  consoleFenetre.on('closed', () => {
    consoleFenetre = null;
    app.quit();
  });
  void consoleFenetre.loadFile(join(DOSSIER_RENDU, 'console.html'));
}

async function demarrer(): Promise<void> {
  Menu.setApplicationMenu(null);
  mkdirSync(app.getPath('userData'), { recursive: true });
  coffre = new Coffre(join(app.getPath('userData'), 'coffre.bin'));
  await coffre.charger();
  const client = new ClientApi((url, init) => net.fetch(url, init), () => coffre.lire().serveur, `FDJ-Events-Desktop/${app.getVersion()} (${process.platform})`);
  session = new Session(client, coffre, { plateforme: `${process.platform} ${process.arch}`, version: app.getVersion() });
  sortie = new GestionSortie(DOSSIER_RENDU, (e) => envoyerConsole('console:sortie', e));
  lecteur = new LecteurPlaylist({
    scene: scenePour,
    afficher: (scene) => sortie.envoyer({ type: 'scene', scene }),
    etat: (e: EtatPlaylist | null) => envoyerConsole('console:playlist', e),
  });
  brancherProtocole(() => cache);
  maj = new MisesAJour(() => coffre.lire().serveur || SERVEUR_DEFAUT, (e) => publierEtat({ miseAJour: e }));
  brancherIpc();
  // Pas de mise en veille de l'écran pendant une animation.
  powerSaveBlocker.start('prevent-display-sleep');
  creerConsole();
  void maj.verifier(true);
  setInterval(() => void maj?.verifier(false), INTERVALLE_MAJ_MS);

  if (!coffre.disponible) return publierEtat({ phase: 'enrolement', message: 'Le chiffrement du système est indisponible sur ce PC : l’app ne peut pas conserver ses identifiants en sécurité.' });
  if (!session.donnees.poste) {
    effacerLocal(); // restes d'un ancien enrôlement, illisibles sans leur clé
    return publierEtat({ phase: 'enrolement' });
  }
  const r = await session.reprendre().catch(() => 'connexion' as const);
  if (r === 'poste_revoque') return posteRevoque();
  if (r === 'connexion') return publierEtat({ phase: 'connexion' });
  await entrer(r === 'en_ligne');
}

app.on('second-instance', () => {
  if (consoleFenetre) {
    if (consoleFenetre.isMinimized()) consoleFenetre.restore();
    consoleFenetre.focus();
  }
});
app.on('window-all-closed', () => app.quit());
// Avant de quitter, on termine l'écriture du coffre (jeton de rafraîchissement à jour).
let fermeture = false;
app.on('will-quit', (e) => {
  if (fermeture || !coffre) return;
  e.preventDefault();
  fermeture = true;
  void coffre.vider().finally(() => {
    // Une nouvelle version attend : elle s'installe maintenant, en silence (l'app ne redémarre pas).
    if (!maj?.installerALaFermeture()) app.exit(0);
  });
});
app.whenReady().then(demarrer).catch((e) => {
  console.error(e);
  app.quit();
});
