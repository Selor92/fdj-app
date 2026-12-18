// Cache local des médias publiés : permet de diffuser sans connexion.
// Chaque fichier est stocké chiffré sous le nom de son empreinte SHA-256 ; le catalogue
// (liste des médias) est un JSON chiffré. Une synchronisation télécharge ce qui manque,
// vérifie l'empreinte, puis supprime les fichiers qui ne sont plus publiés.
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type { Media, MediaLocal } from '../shared/types.js';
import { chiffrerBloc, dechiffrerBloc, fluxChiffrement } from './chiffrement.js';

const EXT = '.fdj';

/** Fichier JSON chiffré (AES-GCM). Renvoie `defaut` si absent ou illisible. */
export class FichierChiffre<T> {
  constructor(private readonly chemin: string, private readonly cle: Buffer, private readonly defaut: () => T) {}

  lire(): T {
    if (!existsSync(this.chemin)) return this.defaut();
    try {
      return JSON.parse(dechiffrerBloc(this.cle, readFileSync(this.chemin)).toString('utf8')) as T;
    } catch {
      return this.defaut();
    }
  }

  ecrire(valeur: T): void {
    const tmp = `${this.chemin}.tmp`;
    writeFileSync(tmp, chiffrerBloc(this.cle, Buffer.from(JSON.stringify(valeur), 'utf8')));
    renameSync(tmp, this.chemin);
  }
}

export interface Progression {
  fait: number;
  total: number;
}

export class CacheMedias {
  private readonly dossierFichiers: string;
  private readonly catalogue: FichierChiffre<Media[]>;

  constructor(private readonly dossier: string, private readonly cle: Buffer) {
    this.dossierFichiers = join(dossier, 'fichiers');
    mkdirSync(this.dossierFichiers, { recursive: true });
    this.catalogue = new FichierChiffre(join(dossier, 'catalogue.bin'), cle, () => []);
  }

  get cleChiffrement(): Buffer {
    return this.cle;
  }

  private cheminFichier(sha256: string): string {
    return join(this.dossierFichiers, `${sha256}${EXT}`);
  }

  medias(): MediaLocal[] {
    return this.catalogue.lire().map((m) => ({ ...m, disponible: existsSync(this.cheminFichier(m.sha256)) }));
  }

  /** Chemin du fichier chiffré d'un média du catalogue, s'il est présent. */
  trouver(id: string): { media: Media; chemin: string; taille: number } | null {
    const m = this.catalogue.lire().find((x) => x.id === id);
    if (!m) return null;
    const chemin = this.cheminFichier(m.sha256);
    if (!existsSync(chemin)) return null;
    return { media: m, chemin, taille: m.taille };
  }

  /**
   * Aligne le cache sur la liste publiée par le serveur.
   * `telecharger` renvoie le flux du fichier en clair (depuis l'API).
   * Un fichier en échec n'empêche pas les autres ; l'erreur est remontée à la fin.
   */
  async synchroniser(
    publies: Media[],
    telecharger: (m: Media) => Promise<Readable>,
    progression: (p: Progression) => void = () => undefined,
  ): Promise<{ telecharges: number; supprimes: number; erreurs: string[] }> {
    const manquants = publies.filter((m) => !existsSync(this.cheminFichier(m.sha256)));
    const erreurs: string[] = [];
    let telecharges = 0;
    progression({ fait: 0, total: manquants.length });
    // Le catalogue est mis à jour tout de suite : les médias déjà présents restent jouables.
    this.catalogue.ecrire(publies);

    for (const [i, m] of manquants.entries()) {
      const final = this.cheminFichier(m.sha256);
      const tmp = `${final}.part`;
      try {
        const c = fluxChiffrement(this.cle);
        await pipeline(await telecharger(m), c.flux, createWriteStream(tmp));
        const r = c.resultat();
        if (r.sha256 !== m.sha256 || r.taille !== m.taille) throw new Error('fichier corrompu (empreinte différente)');
        renameSync(tmp, final);
        telecharges++;
      } catch (e) {
        rmSync(tmp, { force: true });
        erreurs.push(`${m.titre} : ${(e as Error).message}`);
      }
      progression({ fait: i + 1, total: manquants.length });
    }

    // Ménage : fichiers qui ne correspondent plus à aucun média publié, restes de téléchargements.
    const gardes = new Set(publies.map((m) => `${m.sha256}${EXT}`));
    let supprimes = 0;
    for (const f of readdirSync(this.dossierFichiers)) {
      if (gardes.has(f)) continue;
      rmSync(join(this.dossierFichiers, f), { force: true });
      supprimes++;
    }
    return { telecharges, supprimes, erreurs };
  }

  /** Taille occupée par les fichiers du cache, en octets. */
  tailleTotale(): number {
    return readdirSync(this.dossierFichiers).reduce((s, f) => s + statSync(join(this.dossierFichiers, f)).size, 0);
  }

  /** Efface tout le cache (poste révoqué ou oublié). */
  vider(): void {
    rmSync(this.dossier, { recursive: true, force: true });
    mkdirSync(this.dossierFichiers, { recursive: true });
  }
}
