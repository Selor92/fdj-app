// File d'envoi des médias vers le VPS (Admins) : un fichier à la fois, avec l'état de chacun
// (en attente, envoi, finalisation sur le serveur, terminé, erreur, annulé), la vitesse et le
// temps restant, pour que l'animateur sache toujours où en est l'app.
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { EnvoiMedia, Media } from '../shared/types';

export interface Fichier {
  chemin: string;
  nom: string;
  taille: number;
  /** null : format non pris en charge. */
  mime: string | null;
}

export interface DependancesEnvois {
  /** Ouvre le fichier en lecture (flux). */
  lire(chemin: string): Readable;
  /** Envoie le flux au serveur et renvoie le média créé. */
  envoyer(fichier: Fichier, flux: Readable, signal: AbortSignal): Promise<Media>;
  /** Appelé après chaque envoi réussi (le média doit apparaître tout de suite dans la médiathèque). */
  apresEnvoi(media: Media, fichier: Fichier): void;
  /** Nouvel état de la liste, à afficher. */
  publier(liste: EnvoiMedia[]): void;
  /** Message lisible pour une erreur. */
  messageErreur(e: unknown): string;
  maintenant?: () => number;
}

interface Element extends EnvoiMedia {
  fichier: Fichier;
  controle: AbortController | null;
}

const FENETRE_DEBIT_MS = 3000;
const INTERVALLE_PUBLICATION_MS = 200;

export class FileEnvois {
  private elements: Element[] = [];
  private enCours = false;
  private dernierePublication = 0;
  private readonly maintenant: () => number;

  constructor(private readonly d: DependancesEnvois) {
    this.maintenant = d.maintenant ?? Date.now;
  }

  liste(): EnvoiMedia[] {
    return this.elements.map(({ fichier: _f, controle: _c, ...e }) => ({ ...e }));
  }

  /** Ajoute des fichiers à la file et lance l'envoi s'il ne tourne pas déjà. */
  ajouter(fichiers: Fichier[]): void {
    for (const f of fichiers) {
      this.elements.push({
        id: randomUUID(), nom: f.nom, taille: f.taille, envoye: 0, debit: 0, restantS: null,
        phase: f.mime ? 'attente' : 'erreur',
        message: f.mime ? null : 'Format non pris en charge (images, vidéos et sons seulement).',
        mediaId: null, fichier: f, controle: null,
      });
    }
    this.publier(true);
    void this.traiter();
  }

  annuler(id: string): void {
    const e = this.elements.find((x) => x.id === id);
    if (!e) return;
    if (e.phase === 'attente') {
      e.phase = 'annule';
      e.message = null;
      this.publier(true);
    } else if (e.phase === 'envoi' || e.phase === 'finalisation') {
      e.controle?.abort();
    }
  }

  /** Déconnexion, fermeture : tout s'arrête. */
  annulerTout(): void {
    for (const e of this.elements) {
      if (e.phase === 'attente') e.phase = 'annule';
      e.controle?.abort();
    }
    this.publier(true);
  }

  reessayer(id: string): void {
    const e = this.elements.find((x) => x.id === id);
    if (!e || (e.phase !== 'erreur' && e.phase !== 'annule') || !e.fichier.mime) return;
    Object.assign(e, { phase: 'attente', message: null, envoye: 0, debit: 0, restantS: null });
    this.publier(true);
    void this.traiter();
  }

  /** Retire de la liste ce qui est fini (terminé, annulé, en erreur). */
  vider(): void {
    this.elements = this.elements.filter((e) => e.phase === 'attente' || e.phase === 'envoi' || e.phase === 'finalisation');
    this.publier(true);
  }

  /** Attend la fin de la file (tests). */
  async attendre(): Promise<void> {
    while (this.enCours) await new Promise((r) => setTimeout(r, 5));
  }

  private publier(force = false): void {
    const t = this.maintenant();
    if (!force && t - this.dernierePublication < INTERVALLE_PUBLICATION_MS) return;
    this.dernierePublication = t;
    this.d.publier(this.liste());
  }

  private async traiter(): Promise<void> {
    if (this.enCours) return;
    this.enCours = true;
    try {
      for (;;) {
        const e = this.elements.find((x) => x.phase === 'attente');
        if (!e) break;
        await this.envoyerUn(e);
      }
    } finally {
      this.enCours = false;
    }
  }

  private async envoyerUn(e: Element): Promise<void> {
    const controle = new AbortController();
    e.controle = controle;
    e.phase = 'envoi';
    this.publier(true);
    const mesures: { t: number; o: number }[] = [{ t: this.maintenant(), o: 0 }];
    try {
      const flux = this.d.lire(e.fichier.chemin);
      flux.on('data', (m: Buffer | string) => {
        e.envoye += m.length;
        const t = this.maintenant();
        mesures.push({ t, o: e.envoye });
        while (mesures.length > 2 && t - mesures[0]!.t > FENETRE_DEBIT_MS) mesures.shift();
        const duree = (t - mesures[0]!.t) / 1000;
        e.debit = duree > 0.2 ? (e.envoye - mesures[0]!.o) / duree : 0;
        e.restantS = e.debit > 0 ? Math.ceil((e.taille - e.envoye) / e.debit) : null;
        if (e.taille && e.envoye >= e.taille) {
          // Tout est parti : le serveur termine l'enregistrement (empreinte, stockage).
          e.phase = 'finalisation';
          e.restantS = null;
          this.publier(true);
        } else {
          this.publier();
        }
      });
      const media = await this.d.envoyer(e.fichier, flux, controle.signal);
      Object.assign(e, { phase: 'termine', mediaId: media.id, envoye: e.taille, debit: 0, restantS: null, message: null });
      this.publier(true);
      try {
        this.d.apresEnvoi(media, e.fichier);
      } catch { /* l'affichage suivra à la prochaine synchro */ }
    } catch (err) {
      const annule = controle.signal.aborted;
      Object.assign(e, { phase: annule ? 'annule' : 'erreur', debit: 0, restantS: null, message: annule ? null : this.d.messageErreur(err) });
      this.publier(true);
    } finally {
      e.controle = null;
    }
  }
}
