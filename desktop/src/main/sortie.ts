// Fenêtre de sortie (diffusion) : plein écran sur l'écran choisi, ou fenêtre
// redimensionnable quand il n'y a qu'un seul écran (répétition, préparation).
import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import type { CommandeSortie, Ecran, EtatSortie, Scene } from '../shared/types.js';
import { securiserFenetre } from './securite.js';

export class GestionSortie {
  private fenetre: BrowserWindow | null = null;
  private ecranId: number | null = null;
  private derniereScene: Scene = { genre: 'noir' };
  private volume = 1;
  private prete = false;
  private enAttente: CommandeSortie[] = [];

  constructor(private readonly dossierRendu: string, private readonly notifier: (e: EtatSortie) => void) {
    screen.on('display-added', () => this.publier());
    screen.on('display-removed', () => {
      // L'écran de sortie a été débranché : on la ramène en fenêtre.
      if (this.ecranId !== null && !screen.getAllDisplays().some((d) => d.id === this.ecranId)) void this.ouvrir(null);
      else this.publier();
    });
  }

  ecrans(): Ecran[] {
    const principal = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      libelle: `${d.label || `Écran ${i + 1}`} (${d.size.width}×${d.size.height})${d.id === principal ? ' – principal' : ''}`,
      principal: d.id === principal,
    }));
  }

  etat(): EtatSortie {
    return { ouverte: !!this.fenetre, ecranId: this.ecranId, fenetree: !!this.fenetre && this.ecranId === null, ecrans: this.ecrans(), volume: this.volume };
  }

  private publier(): void {
    this.notifier(this.etat());
  }

  /** Écran secondaire par défaut : le premier qui n'est pas l'écran principal. */
  ecranParDefaut(): number | null {
    return this.ecrans().find((e) => !e.principal)?.id ?? null;
  }

  async ouvrir(ecranId: number | null): Promise<void> {
    const d = ecranId === null ? null : screen.getAllDisplays().find((x) => x.id === ecranId) ?? null;
    this.fermer(false);
    this.ecranId = d ? d.id : null;
    this.prete = false;
    const f = new BrowserWindow({
      title: 'FDJ Events – Sortie',
      backgroundColor: '#000000',
      show: false,
      frame: !d,
      autoHideMenuBar: true,
      ...(d
        ? { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, fullscreen: true }
        : { width: 960, height: 540, minWidth: 320, minHeight: 180 }),
      webPreferences: {
        preload: join(__dirname, 'preload-sortie.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    });
    securiserFenetre(f);
    if (!d) f.setAspectRatio(16 / 9);
    f.on('closed', () => {
      if (this.fenetre === f) {
        this.fenetre = null;
        this.ecranId = null;
        this.publier();
      }
    });
    this.fenetre = f;
    await f.loadFile(join(this.dossierRendu, 'sortie.html'));
    f.show();
    if (d) f.setFullScreen(true);
    this.publier();
  }

  /** La page de sortie est chargée : on lui renvoie l'état courant. */
  pret(): void {
    this.prete = true;
    this.envoyer({ type: 'volume', valeur: this.volume });
    this.envoyer({ type: 'scene', scene: this.derniereScene });
    for (const c of this.enAttente.splice(0)) this.envoyer(c);
  }

  fermer(publier = true): void {
    const f = this.fenetre;
    this.fenetre = null;
    this.ecranId = null;
    f?.destroy();
    if (publier) this.publier();
  }

  envoyer(c: CommandeSortie): void {
    if (c.type === 'scene') this.derniereScene = c.scene;
    if (c.type === 'volume') {
      this.volume = Math.max(0, Math.min(1, c.valeur));
      this.publier();
    }
    if (!this.fenetre) return;
    if (!this.prete) {
      if (c.type !== 'scene' && c.type !== 'volume') this.enAttente.push(c);
      return;
    }
    this.fenetre.webContents.send('sortie:commande', c);
  }

  appartient(id: number): boolean {
    return this.fenetre?.webContents.id === id;
  }
}
