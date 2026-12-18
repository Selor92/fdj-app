// Coffre local : secret du poste, jeton de rafraîchissement et clé du cache,
// chiffrés par le système d'exploitation (DPAPI sous Windows, Trousseau sous macOS).
// Le contenu est chargé une fois au démarrage ; chaque modification est réécrite sur disque.
import { safeStorage } from 'electron';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import type { DonneesCoffre } from './session.js';

export const SERVEUR_DEFAUT = 'https://fdjevents.tonylejuez.com';

const vide = (): DonneesCoffre => ({ serveur: SERVEUR_DEFAUT, poste: null, cleCache: null, session: null });

export class Coffre {
  private donnees: DonneesCoffre = vide();
  private ecriture: Promise<void> = Promise.resolve();
  disponible = false;

  constructor(private readonly chemin: string) {}

  /** À appeler une fois l'app prête. */
  async charger(): Promise<void> {
    this.disponible = await safeStorage.isAsyncEncryptionAvailable();
    // Développement et tests seulement (Linux sans trousseau) : jamais sur un poste de tournée.
    if (!this.disponible && process.env.FDJ_COFFRE_EN_CLAIR === '1') {
      safeStorage.setUsePlainTextEncryption(true);
      this.disponible = true;
    }
    if (!this.disponible || !existsSync(this.chemin)) return;
    try {
      const r = await safeStorage.decryptStringAsync(await readFile(this.chemin));
      this.donnees = { ...vide(), ...JSON.parse(r.result) };
      if (r.shouldReEncrypt) this.ecrire(this.donnees);
    } catch {
      // Coffre illisible (copié depuis un autre PC ou une autre session Windows) : on repart de zéro.
      this.donnees = vide();
    }
  }

  lire(): DonneesCoffre {
    return structuredClone(this.donnees);
  }

  ecrire(d: DonneesCoffre): void {
    if (!this.disponible) throw new Error('Le chiffrement du système est indisponible : impossible de conserver les identifiants du poste en sécurité.');
    this.donnees = structuredClone(d);
    const texte = JSON.stringify(d);
    // Écritures en file : la dernière gagne, jamais deux en même temps.
    this.ecriture = this.ecriture.then(async () => {
      const tmp = `${this.chemin}.tmp`;
      await writeFile(tmp, await safeStorage.encryptStringAsync(texte));
      await rename(tmp, this.chemin);
    }).catch((e) => console.error('Écriture du coffre impossible :', e));
  }

  /** Attend la fin des écritures en cours (avant de quitter). */
  async vider(): Promise<void> {
    await this.ecriture;
  }
}
