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

export type Source = { genre: 'media'; mediaId: string } | { genre: 'texte'; texteId: string };

export interface ElementPlaylist {
  id: string;
  source: Source;
  /** Durée d'affichage en secondes (images et textes). Les vidéos vont jusqu'au bout. */
  duree: number;
}

export interface Playlist {
  id: string;
  titre: string;
  elements: ElementPlaylist[];
  boucle: boolean;
  modifieLe: string;
}

/** Ce que la fenêtre de sortie doit afficher. Les URL pointent vers le cache local (fdj-media://). */
export type Scene =
  | { genre: 'noir' }
  | { genre: 'image'; url: string; titre: string }
  | { genre: 'video'; url: string; titre: string; boucle: boolean }
  | { genre: 'texte'; titre: string; contenu: string; style: StyleTexte; fond: { type: 'image' | 'video'; url: string } | null };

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
  catalogue(): Promise<MediaLocal[]>;
  /** Admins : choisir des fichiers sur le PC et les envoyer dans la médiathèque (privés). */
  ajouterMedias(): Promise<Resultat<{ ajoutes: number; erreurs: string[] }>>;
  publierMedia(id: string, publie: boolean): Promise<Resultat<null>>;
  supprimerMedia(id: string): Promise<Resultat<null>>;

  textes(): Promise<Texte[]>;
  enregistrerTexte(t: Texte): Promise<void>;
  supprimerTexte(id: string): Promise<void>;
  playlists(): Promise<Playlist[]>;
  enregistrerPlaylist(p: Playlist): Promise<void>;
  supprimerPlaylist(id: string): Promise<void>;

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
  surEnvoi(fn: (e: EtatEnvoi | null) => void): () => void;
}

export interface EtatEnvoi {
  fichier: string;
  index: number;
  total: number;
  /** Part envoyée du fichier courant, de 0 à 1. */
  progression: number;
}

/** API exposée à la fenêtre de sortie (window.sortie). */
export interface ApiSortie {
  surCommande(fn: (c: CommandeSortie) => void): void;
  etat(e: EtatLecture): void;
  finMedia(): void;
  pret(): void;
}

export const STYLE_TEXTE_DEFAUT: StyleTexte = {
  police: 'Segoe UI',
  taille: 120,
  couleur: '#ffffff',
  fond: '#00205b',
  fondMediaId: null,
  alignement: 'center',
  vertical: 'center',
  gras: true,
  italique: false,
  ombre: true,
};
