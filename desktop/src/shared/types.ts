// Types partagés entre le processus principal, la console et la fenêtre de sortie.

export type TypeMedia = 'image' | 'video' | 'son';
export type Role = 'super_admin' | 'admin' | 'user';

/** Média publié, tel que renvoyé par l'API (GET /medias). */
export interface Media {
  id: string;
  titre: string;
  type: TypeMedia;
  mime: string;
  nomFichier: string;
  taille: number;
  sha256: string;
  /** Visible des Users (les Admins voient aussi les médias privés). */
  publie: boolean;
  modifieLe: string;
}

/** Média du catalogue local : `disponible` indique que le fichier est dans le cache. */
export interface MediaLocal extends Media {
  disponible: boolean;
}

/** Ancien outil texte (0.1–0.2), converti en scènes au premier lancement de la 0.3. */
export interface StyleTexte {
  police: string;
  /** Taille en pixels sur une sortie 1920×1080. */
  taille: number;
  couleur: string;
  fond: string;
  /** Image ou vidéo de fond (composite fond + texte), facultative. */
  fondMediaId: string | null;
  alignement: 'left' | 'center' | 'right';
  vertical: 'start' | 'center' | 'end';
  gras: boolean;
  italique: boolean;
  ombre: boolean;
}

export interface Texte {
  id: string;
  titre: string;
  contenu: string;
  style: StyleTexte;
  modifieLe: string;
}

// ---------- Scènes par couches (plateau « Thématiques ») ----------

/** Réglages d'une couche texte. Le texte n'a jamais de fond : il est posé en transparence. */
export interface StyleCoucheTexte {
  police: string;
  /** Taille en pixels sur la sortie 1920×1080. */
  taille: number;
  couleur: string;
  alignement: 'left' | 'center' | 'right';
  gras: boolean;
  italique: boolean;
  ombre: boolean;
  /** Contour autour des lettres, pour rester lisible sur un fond chargé. */
  contour: boolean;
  couleurContour: string;
}

interface CoucheCommune {
  id: string;
  nom: string;
  /** Position et taille en pixels sur la sortie 1920×1080. Pour un texte, `h` est mesuré. */
  x: number;
  y: number;
  l: number;
  h: number;
  /** 0 à 1. */
  opacite: number;
  visible: boolean;
  verrou: boolean;
}

export interface CoucheMedia extends CoucheCommune {
  genre: 'media';
  mediaId: string;
  /** Vidéos : son coupé par défaut, toujours en boucle. */
  son: boolean;
}

export interface CoucheTexte extends CoucheCommune {
  genre: 'texte';
  contenu: string;
  style: StyleCoucheTexte;
}

export type Couche = CoucheMedia | CoucheTexte;

/** Une vignette du plateau : un fond + des couches posées dessus (la première est tout en bas). */
export interface Composition {
  id: string;
  titre: string;
  /** Catalogue 1 à 5 et case sur le plateau (comme l'ancienne app). */
  catalogue: number;
  place: number;
  fond: { couleur: string; mediaId: string | null };
  couches: Couche[];
  modifieLe: string;
  /** Scène de l'équipe (sur le VPS, préparée par un Admin). Sinon : scène personnelle, sur ce poste. */
  equipe?: boolean;
  /** Scène de l'équipe envoyée à tous les postes. */
  publie?: boolean;
  /** Pas encore envoyée au VPS (hors ligne). */
  enAttente?: boolean;
}


export const STYLE_COUCHE_TEXTE_DEFAUT: StyleCoucheTexte = {
  police: 'Segoe UI',
  taille: 110,
  couleur: '#ffffff',
  alignement: 'center',
  gras: true,
  italique: false,
  ombre: true,
  contour: false,
  couleurContour: '#00205b',
};

/** `texte` : ancien format, lu comme la scène de même identifiant. */
export type Source =
  | { genre: 'media'; mediaId: string }
  | { genre: 'composition'; compositionId: string }
  | { genre: 'texte'; texteId: string };

export interface ElementPlaylist {
  id: string;
  source: Source;
  /** Durée d'affichage en secondes (images et textes). Les vidéos vont jusqu'au bout. */
  duree: number;
}

/** Séquence (playlist) : enchaînement de scènes et de médias, éventuellement rangé sur le plateau. */
export interface Playlist {
  id: string;
  titre: string;
  elements: ElementPlaylist[];
  boucle: boolean;
  modifieLe: string;
  /** Case du plateau (absente : la séquence n'est que dans l'onglet Séquences). */
  catalogue?: number | null;
  place?: number | null;
  equipe?: boolean;
  publie?: boolean;
  enAttente?: boolean;
}

/** Onglet du plateau. */
export interface Catalogue {
  numero: number;
  nom: string;
}

/** Ce que la fenêtre de sortie doit afficher. Les URL pointent vers le cache local (fdj-media://). */
export type Scene =
  | { genre: 'noir' }
  | { genre: 'image'; url: string; titre: string }
  | { genre: 'video'; url: string; titre: string; boucle: boolean }
  | { genre: 'composition'; titre: string; fond: { couleur: string; media: MediaRendu | null }; couches: CoucheRendue[] };

export interface MediaRendu { type: 'image' | 'video'; url: string }

/** Couche prête à afficher : le média est résolu en URL du cache local (absent = couche ignorée). */
export type CoucheRendue = (CoucheTexte & { media?: undefined }) | (CoucheMedia & { media: MediaRendu });

export type CommandeSortie =
  | { type: 'scene'; scene: Scene }
  | { type: 'lecture' }
  | { type: 'pause' }
  | { type: 'position'; secondes: number }
  | { type: 'volume'; valeur: number }
  | { type: 'son'; url: string | null; titre?: string };

/** État de lecture renvoyé par la sortie. */
export interface EtatLecture {
  titre: string;
  genre: Scene['genre'];
  enLecture: boolean;
  temps: number;
  duree: number;
  son: { titre: string; enLecture: boolean } | null;
}

export interface Ecran {
  id: number;
  libelle: string;
  principal: boolean;
}

export interface EtatSortie {
  ouverte: boolean;
  ecranId: number | null;
  /** Vrai quand la sortie est sur l'écran de la console (fenêtre de contrôle). */
  fenetree: boolean;
  ecrans: Ecran[];
  volume: number;
}

export interface EtatPlaylist {
  playlistId: string;
  titre: string;
  index: number;
  total: number;
  pause: boolean;
}

export interface EtatSynchro {
  enCours: boolean;
  fait: number;
  total: number;
  derniere: string | null;
  erreur: string | null;
}

export interface EtatMiseAJour {
  phase: 'aucune' | 'verification' | 'telechargement' | 'prete' | 'erreur';
  version: string | null;
  notes: string | null;
  /** Téléchargement, de 0 à 1. */
  progression: number;
  /** Au lancement : la console attend la fin de la mise à jour. */
  bloquante: boolean;
}

export interface EtatApp {
  phase: 'demarrage' | 'enrolement' | 'connexion' | 'pret';
  serveur: string;
  version: string;
  poste: { id: string; nom: string } | null;
  utilisateur: { nom: string; email: string; role: Role } | null;
  enLigne: boolean;
  doitChangerMotDePasse: boolean;
  message: string | null;
  synchro: EtatSynchro;
  miseAJour: EtatMiseAJour;
}

export type ResultatConnexion =
  | { etape: 'mfa' }
  | { etape: 'mfa_enrolement' }
  | { etape: 'connecte' };

export type Resultat<T> = { ok: true; valeur: T } | { ok: false; message: string; code?: string };

/** API exposée à la console par le preload (window.fdj). */
export interface ApiConsole {
  etat(): Promise<EtatApp>;
  enroler(serveur: string, code: string): Promise<Resultat<null>>;
  connexion(email: string, motDePasse: string): Promise<Resultat<ResultatConnexion>>;
  verifierTotp(code: string): Promise<Resultat<ResultatConnexion>>;
  initierTotp(): Promise<Resultat<{ qr: string; secret: string }>>;
  activerTotp(code: string): Promise<Resultat<ResultatConnexion>>;
  changerMotDePasse(actuel: string, nouveau: string): Promise<Resultat<null>>;
  deconnexion(): Promise<void>;
  synchroniser(): Promise<void>;
  /** Installe la mise à jour téléchargée : l'app se ferme et redémarre. */
  installerMiseAJour(): Promise<void>;
  continuerSansMiseAJour(): Promise<void>;
  catalogue(): Promise<MediaLocal[]>;
  /** Admins : choisir des fichiers sur le PC et les envoyer dans la médiathèque (privés). */
  /** Ouvre le choix de fichiers et les met dans la file d'envoi. Renvoie le nombre ajouté. */
  ajouterMedias(): Promise<Resultat<number>>;
  envois(): Promise<EnvoiMedia[]>;
  annulerEnvoi(id: string): Promise<void>;
  reessayerEnvoi(id: string): Promise<void>;
  viderEnvois(): Promise<void>;
  publierMedia(id: string, publie: boolean): Promise<Resultat<null>>;
  supprimerMedia(id: string): Promise<Resultat<null>>;

  compositions(): Promise<Composition[]>;
  enregistrerComposition(c: Composition): Promise<Resultat<null>>;
  supprimerComposition(id: string): Promise<Resultat<null>>;
  /** Admins : envoyer (ou retirer) une scène de l'équipe sur tous les postes. */
  publierComposition(id: string, publie: boolean): Promise<Resultat<Record<string, number>>>;
  playlists(): Promise<Playlist[]>;
  enregistrerPlaylist(p: Playlist): Promise<Resultat<null>>;
  supprimerPlaylist(id: string): Promise<Resultat<null>>;
  /** Admins : envoyer (ou retirer) une séquence de l'équipe sur tous les postes (ses scènes et médias suivent). */
  publierPlaylist(id: string, publie: boolean): Promise<Resultat<Record<string, number>>>;
  catalogues(): Promise<Catalogue[]>;
  /** Admins : renommer ou ajouter un onglet du plateau (en ligne). */
  nommerCatalogue(numero: number, nom: string): Promise<Resultat<null>>;
  supprimerCatalogue(numero: number): Promise<Resultat<null>>;

  diffuser(source: Source, options?: { boucle?: boolean }): Promise<Resultat<null>>;
  noir(): Promise<void>;
  commande(c: Exclude<CommandeSortie, { type: 'scene' }>): Promise<void>;
  jouerSon(mediaId: string | null): Promise<void>;
  lancerPlaylist(id: string, index?: number): Promise<Resultat<null>>;
  playlistSuivant(): Promise<void>;
  playlistPrecedent(): Promise<void>;
  arreterPlaylist(): Promise<void>;
  ouvrirSortie(ecranId: number | null): Promise<void>;
  fermerSortie(): Promise<void>;
  etatSortie(): Promise<EtatSortie>;

  surEtat(fn: (e: EtatApp) => void): () => void;
  surLecture(fn: (e: EtatLecture | null) => void): () => void;
  surSortie(fn: (e: EtatSortie) => void): () => void;
  surPlaylist(fn: (e: EtatPlaylist | null) => void): () => void;
  surCatalogue(fn: () => void): () => void;
  surEnvois(fn: (liste: EnvoiMedia[]) => void): () => void;
}

export type PhaseEnvoi = 'attente' | 'envoi' | 'finalisation' | 'termine' | 'erreur' | 'annule';

/** Un fichier de la file d'envoi vers le VPS (Admins). */
export interface EnvoiMedia {
  id: string;
  nom: string;
  taille: number;
  phase: PhaseEnvoi;
  /** Octets déjà partis. */
  envoye: number;
  /** Octets par seconde (moyenne des dernières secondes). */
  debit: number;
  /** Temps restant estimé, en secondes. */
  restantS: number | null;
  message: string | null;
  mediaId: string | null;
}

/** API exposée à la fenêtre de sortie (window.sortie). */
export interface ApiSortie {
  surCommande(fn: (c: CommandeSortie) => void): void;
  etat(e: EtatLecture): void;
  finMedia(): void;
  pret(): void;
}
