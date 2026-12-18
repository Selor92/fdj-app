// Lecture d'une playlist : enchaîne les éléments (durée fixe pour les images et textes,
// fin de lecture pour les vidéos), avec suivant / précédent / arrêt.
import type { EtatPlaylist, Playlist, Scene, Source } from '../shared/types.js';

export interface DependancesLecteur {
  scene(source: Source, boucle: boolean): Scene | null;
  afficher(scene: Scene): void;
  etat(e: EtatPlaylist | null): void;
  minuterie?: { poser(fn: () => void, ms: number): unknown; annuler(m: unknown): void };
}

const minuterieDefaut = { poser: (fn: () => void, ms: number) => setTimeout(fn, ms), annuler: (m: unknown) => clearTimeout(m as NodeJS.Timeout) };

export class LecteurPlaylist {
  private playlist: Playlist | null = null;
  private index = 0;
  private attente: unknown = null;
  private attendFinVideo = false;

  constructor(private readonly d: DependancesLecteur) {}

  private get minuterie() {
    return this.d.minuterie ?? minuterieDefaut;
  }

  get active(): boolean {
    return this.playlist !== null;
  }

  lancer(p: Playlist, index = 0): boolean {
    if (!p.elements.length) return false;
    this.playlist = p;
    this.jouer(Math.max(0, Math.min(index, p.elements.length - 1)), 1);
    return true;
  }

  /** Joue l'élément i ; s'il est introuvable (média retiré), passe au suivant dans le sens donné. */
  private jouer(i: number, sens: 1 | -1, essais = 0): void {
    const p = this.playlist;
    if (!p) return;
    this.annulerAttente();
    if (essais >= p.elements.length) return this.arreter();
    const n = p.elements.length;
    if (i >= n) {
      if (!p.boucle) return this.arreter();
      i = 0;
    }
    if (i < 0) i = p.boucle ? n - 1 : 0;
    this.index = i;
    const el = p.elements[i]!;
    const scene = this.d.scene(el.source, false);
    if (!scene) return this.jouer(i + sens, sens, essais + 1);
    this.d.afficher(scene);
    this.attendFinVideo = scene.genre === 'video';
    if (!this.attendFinVideo) this.attente = this.minuterie.poser(() => this.suivant(), Math.max(1, el.duree) * 1000);
    this.publier();
  }

  suivant(): void {
    if (this.playlist) this.jouer(this.index + 1, 1);
  }

  precedent(): void {
    if (this.playlist) this.jouer(this.index - 1, -1);
  }

  /** La vidéo en cours est arrivée au bout. */
  finVideo(): void {
    if (this.playlist && this.attendFinVideo) this.suivant();
  }

  /** Une diffusion manuelle interrompt la playlist. */
  arreter(): void {
    this.annulerAttente();
    this.playlist = null;
    this.attendFinVideo = false;
    this.d.etat(null);
  }

  private annulerAttente(): void {
    if (this.attente !== null) this.minuterie.annuler(this.attente);
    this.attente = null;
  }

  private publier(): void {
    const p = this.playlist;
    if (p) this.d.etat({ playlistId: p.id, titre: p.titre, index: this.index, total: p.elements.length, pause: false });
  }
}
