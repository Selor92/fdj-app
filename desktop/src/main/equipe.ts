// Scènes de l'équipe : copie locale chiffrée de ce que le VPS renvoie (tout pour un Admin,
// le publié pour un User), plus une file d'envois pour les modifications d'un Admin faites
// hors ligne. Le VPS garde le dernier mot : la file est rejouée, puis la liste est relue.
import type { Composition } from '../shared/types.js';
import type { FichierChiffre } from './cache.js';

export interface Envoi {
  id: string;
  /** null : suppression. */
  composition: Composition | null;
}

export interface TransportScenes {
  lister(): Promise<Composition[]>;
  enregistrer(c: Composition): Promise<{ mediasPublies?: number }>;
  supprimer(id: string): Promise<void>;
  /** Vrai si l'erreur vient du réseau (on réessaiera), faux si le serveur a refusé. */
  estReseau(e: unknown): boolean;
}

export class ScenesEquipe {
  private file: Promise<unknown> = Promise.resolve();

  constructor(private readonly cache: FichierChiffre<Composition[]>, private readonly envois: FichierChiffre<Envoi[]>) {}

  /** La liste du VPS, avec les modifications pas encore envoyées par-dessus. */
  lire(): Composition[] {
    const liste = new Map(this.cache.lire().map((c) => [c.id, c]));
    for (const e of this.envois.lire()) {
      if (e.composition) liste.set(e.id, { ...e.composition, equipe: true, enAttente: true });
      else liste.delete(e.id);
    }
    return [...liste.values()];
  }

  trouver(id: string): Composition | undefined {
    return this.lire().find((c) => c.id === id);
  }

  enregistrer(c: Composition): void {
    const envois = this.envois.lire().filter((e) => e.id !== c.id);
    const { enAttente: _, ...propre } = c;
    this.envois.ecrire([...envois, { id: c.id, composition: { ...propre, equipe: true, publie: !!c.publie } }]);
  }

  supprimer(id: string): void {
    const envois = this.envois.lire().filter((e) => e.id !== id);
    this.envois.ecrire([...envois, { id, composition: null }]);
  }

  /** Envoie la file puis relit la liste. Les appels se suivent (jamais deux en même temps). */
  synchroniser(t: TransportScenes): Promise<{ erreurs: string[]; mediasPublies: number }> {
    const suite = this.file.then(() => this.faire(t));
    this.file = suite.catch(() => undefined);
    return suite;
  }

  private async faire(t: TransportScenes): Promise<{ erreurs: string[]; mediasPublies: number }> {
    const erreurs: string[] = [];
    let mediasPublies = 0;
    for (const e of this.envois.lire()) {
      try {
        if (e.composition) {
          const { equipe: _e, enAttente: _a, modifieLe: _m, ...corps } = e.composition;
          mediasPublies += (await t.enregistrer({ ...corps, modifieLe: '' } as Composition)).mediasPublies ?? 0;
        } else {
          await t.supprimer(e.id);
        }
      } catch (err) {
        if (t.estReseau(err)) throw err;
        // Refus du serveur (droits, données) : on abandonne cet envoi pour ne pas bloquer les autres.
        erreurs.push(`${e.composition?.titre ?? 'Scène supprimée'} : ${(err as Error).message}`);
      }
      // Retire l'envoi traité, sauf s'il a été remplacé entre-temps par une nouvelle modification.
      this.envois.ecrire(this.envois.lire().filter((x) => x !== e && !(x.id === e.id && JSON.stringify(x) === JSON.stringify(e))));
    }
    const liste = await t.lister();
    this.cache.ecrire(liste.map((c) => ({ ...c, equipe: true, publie: !!c.publie })));
    return { erreurs, mediasPublies };
  }
}
