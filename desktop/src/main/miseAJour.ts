// Mises à jour automatiques : le Super Admin publie une version dans le portail, le poste
// la récupère sur le VPS (/mises-a-jour/latest.yml, format electron-updater « generic »).
// - Au lancement : téléchargement puis installation silencieuse et redémarrage, sans question
//   (l'animateur peut choisir de continuer sans attendre : elle s'installera à la fermeture).
// - App déjà ouverte : téléchargement en arrière-plan, bandeau, installation à la fermeture
//   ou tout de suite sur clic (avec confirmation dans la console).
import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { EtatMiseAJour } from '../shared/types.js';

export const ETAT_MAJ_INITIAL: EtatMiseAJour = { phase: 'aucune', version: null, notes: null, progression: 0, bloquante: false };

export class MisesAJour {
  private etat: EtatMiseAJour = { ...ETAT_MAJ_INITIAL };
  private installationLancee = false;
  readonly active: boolean;

  constructor(private readonly serveur: () => string, private readonly publier: (e: EtatMiseAJour) => void) {
    // Hors installateur (développement), pas de mise à jour, sauf pour les tests (FDJ_MAJ_DEV=1).
    this.active = app.isPackaged || process.env.FDJ_MAJ_DEV === '1';
    if (!this.active) return;
    autoUpdater.forceDevUpdateConfig = !app.isPackaged;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = false; // on installe nous-mêmes à la fermeture (après l'écriture du coffre)
    autoUpdater.allowDowngrade = false;
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.logger = null;
    autoUpdater.on('download-progress', (p) => this.maj({ progression: Math.min(1, (p.percent ?? 0) / 100) }));
    autoUpdater.on('update-downloaded', () => {
      if (this.etat.bloquante) return this.installerMaintenant();
      this.maj({ phase: 'prete', progression: 1 });
    });
    autoUpdater.on('error', (e) => {
      console.error('Mise à jour', e);
      this.maj({ phase: this.etat.phase === 'prete' ? 'prete' : 'erreur', bloquante: false });
    });
  }

  get prete(): boolean {
    return this.etat.phase === 'prete';
  }

  lire(): EtatMiseAJour {
    return this.etat;
  }

  private maj(p: Partial<EtatMiseAJour>): void {
    this.etat = { ...this.etat, ...p };
    this.publier(this.etat);
  }

  /** Cherche une nouvelle version. `auDemarrage` : l'écran attend la mise à jour. */
  async verifier(auDemarrage: boolean): Promise<void> {
    if (!this.active || this.etat.phase === 'telechargement' || this.etat.phase === 'prete' || this.etat.phase === 'verification') return;
    this.maj({ phase: 'verification' });
    try {
      autoUpdater.setFeedURL({ provider: 'generic', url: `${this.serveur().replace(/\/+$/, '')}/mises-a-jour` });
      const r = await autoUpdater.checkForUpdates();
      if (!r || !r.isUpdateAvailable) return this.maj({ phase: 'aucune' });
      const notes = typeof r.updateInfo.releaseNotes === 'string' ? r.updateInfo.releaseNotes : null;
      this.maj({ phase: 'telechargement', version: r.updateInfo.version, notes, progression: 0, bloquante: auDemarrage });
    } catch (e) {
      // Pas de réseau, aucune version publiée (404)… on réessaiera plus tard.
      console.warn('Vérification de mise à jour impossible', (e as Error).message);
      this.maj({ phase: 'aucune', bloquante: false });
    }
  }

  /** L'animateur ne veut pas attendre : la mise à jour se fera à la fermeture. */
  continuerSansAttendre(): void {
    this.maj({ bloquante: false });
  }

  /** Installe tout de suite (silencieux) et relance l'app. */
  installerMaintenant(): void {
    if (!this.prete && this.etat.phase !== 'telechargement') return;
    this.installationLancee = true;
    autoUpdater.quitAndInstall(true, true);
  }

  /** À la fermeture : installe la version téléchargée, sans relancer. Vrai si l'installation part. */
  installerALaFermeture(): boolean {
    if (!this.prete || this.installationLancee) return false;
    this.installationLancee = true;
    autoUpdater.quitAndInstall(true, false);
    return true;
  }
}
