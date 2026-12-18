// Pont de la fenêtre de sortie : elle reçoit des commandes et renvoie l'état de lecture.
import { contextBridge, ipcRenderer } from 'electron';
import type { ApiSortie, CommandeSortie, EtatLecture } from '../shared/types.js';

const api: ApiSortie = {
  surCommande: (fn) => { ipcRenderer.on('sortie:commande', (_e, c: CommandeSortie) => fn(c)); },
  etat: (e: EtatLecture) => ipcRenderer.send('sortie:etat', e),
  finMedia: () => ipcRenderer.send('sortie:fin'),
  pret: () => ipcRenderer.send('sortie:pret'),
};

contextBridge.exposeInMainWorld('sortie', api);
