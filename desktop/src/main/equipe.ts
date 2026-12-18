// Contenus de l'équipe (scènes, séquences) : copie locale chiffrée de ce que le VPS renvoie
// (tout pour un Admin, le publié pour un User), plus une file d'envois pour les modifications
// d'un Admin faites hors ligne. Le VPS garde le dernier mot : la file est rejouée, puis la liste relue.
import type { FichierChiffre } from './cache.js';

export interface ContenuEquipe {
  id: string;
  titre: string;
  equipe?: boolean;
  publie?: boolean;
  enAttente?: boolean;
}

export interface Envoi<T> {
  id: string;
  /** null : suppression. */
  contenu: T | null;
}

/** Ce que le serveur a publié en plus (médias, scènes) lors d'un envoi. */
export type Rapport = Record<string, number>;

export interface Transport<T> {
  lister(): Promise<T[]>;
  enregistrer(c: T): Promise<Rapport>;
  supprimer(id: string): Promise<void>;
  /** Vrai si l'erreur vient du réseau (on réessaiera), faux si le serveur a refusé. */
  estReseau(e: unknown): boolean;
}

export class CollectionEquipe<T extends ContenuEquipe> {
  private file: Promise<unknown> = Promise.resolve();

  constructor(private readonly cache: FichierChiffre<T[]>, private readonly envois: FichierChiffre<Envoi<T>[]>) {}

  /** La liste du VPS, avec les modifications pas encore envoyées par-dessus. */
  lire(): T[] {
    const liste = new Map(this.cache.lire().map((c) => [c.id, c]));
    for (const e of this.envois.lire()) {
      if (e.contenu) liste.set(e.id, { ...e.contenu, equipe: true, enAttente: true });
      else liste.delete(e.id);
    }
    return [...liste.values()];
  }

  trouver(id: string): T | undefined {
    return this.lire().find((c) => c.id === id);
  }

  enregistrer(c: T): void {
    const envois = this.envois.lire().filter((e) => e.id !== c.id);
    const { enAttente: _, ...propre } = c;
    this.envois.ecrire([...envois, { id: c.id, contenu: { ...propre, equipe: true, publie: !!c.publie } as T }]);
  }

  supprimer(id: string): void {
    const envois = this.envois.lire().filter((e) => e.id !== id);
    this.envois.ecrire([...envois, { id, contenu: null }]);
  }

  /** Envoie la file puis relit la liste. Les appels se suivent (jamais deux en même temps). */
  synchroniser(t: Transport<T>): Promise<{ erreurs: string[]; rapport: Rapport }> {
    const suite = this.file.then(() => this.faire(t));
    this.file = suite.catch(() => undefined);
    return suite;
  }

  private async faire(t: Transport<T>): Promise<{ erreurs: string[]; rapport: Rapport }> {
    const erreurs: string[] = [];
    const rapport: Rapport = {};
    for (const e of this.envois.lire()) {
      try {
        if (e.contenu) {
          const { equipe: _e, enAttente: _a, ...corps } = e.contenu;
          const r = await t.enregistrer(corps as T);
          for (const [k, v] of Object.entries(r)) if (typeof v === 'number') rapport[k] = (rapport[k] ?? 0) + v;
        } else {
          await t.supprimer(e.id);
        }
      } catch (err) {
        if (t.estReseau(err)) throw err;
        // Refus du serveur (droits, données) : on abandonne cet envoi pour ne pas bloquer les autres.
        erreurs.push(`${e.contenu?.titre ?? 'Suppression'} : ${(err as Error).message}`);
      }
      // Retire l'envoi traité, sauf s'il a été remplacé entre-temps par une nouvelle modification.
      const fait = JSON.stringify(e);
      this.envois.ecrire(this.envois.lire().filter((x) => JSON.stringify(x) !== fait));
    }
    const liste = await t.lister();
    this.cache.ecrire(liste.map((c) => ({ ...c, equipe: true, publie: !!c.publie })));
    return { erreurs, rapport };
  }
}
