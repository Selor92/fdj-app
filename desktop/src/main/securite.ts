// Durcissement des fenêtres : aucune navigation hors de l'app, aucune nouvelle fenêtre,
// aucune permission (caméra, micro, notifications…).
import type { BrowserWindow } from 'electron';

export function securiserFenetre(f: BrowserWindow): void {
  const wc = f.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Les pages sont chargées par loadFile ; tout autre chargement (lien, glisser-déposer) est bloqué.
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.session.setPermissionRequestHandler((_wc, _perm, rappel) => rappel(false));
}
