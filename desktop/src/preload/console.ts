// Pont entre la console (page web isolée) et le processus principal.
// Seules ces fonctions sont exposées : la page n'a accès ni à Node ni aux jetons.
import { contextBridge, ipcRenderer } from 'electron';
import type { ApiConsole } from '../shared/types.js';

const appel = (canal: string) => (...args: unknown[]) => ipcRenderer.invoke(canal, ...args);
const abonnement = (canal: string) => (fn: (v: any) => void) => {
  const ecoute = (_: unknown, v: unknown) => fn(v);
  ipcRenderer.on(canal, ecoute);
  return () => { ipcRenderer.removeListener(canal, ecoute); };
};

const api: ApiConsole = {
  etat: appel('etat') as ApiConsole['etat'],
  enroler: appel('enroler') as ApiConsole['enroler'],
  connexion: appel('connexion') as ApiConsole['connexion'],
  verifierTotp: appel('verifierTotp') as ApiConsole['verifierTotp'],
  initierTotp: appel('initierTotp') as ApiConsole['initierTotp'],
  activerTotp: appel('activerTotp') as ApiConsole['activerTotp'],
  changerMotDePasse: appel('changerMotDePasse') as ApiConsole['changerMotDePasse'],
  deconnexion: appel('deconnexion') as ApiConsole['deconnexion'],
  synchroniser: appel('synchroniser') as ApiConsole['synchroniser'],
  installerMiseAJour: appel('installerMiseAJour') as ApiConsole['installerMiseAJour'],
  continuerSansMiseAJour: appel('continuerSansMiseAJour') as ApiConsole['continuerSansMiseAJour'],
  catalogue: appel('catalogue') as ApiConsole['catalogue'],
  ajouterMedias: appel('ajouterMedias') as ApiConsole['ajouterMedias'],
  envois: appel('envois') as ApiConsole['envois'],
  annulerEnvoi: appel('annulerEnvoi') as ApiConsole['annulerEnvoi'],
  reessayerEnvoi: appel('reessayerEnvoi') as ApiConsole['reessayerEnvoi'],
  viderEnvois: appel('viderEnvois') as ApiConsole['viderEnvois'],
  publierMedia: appel('publierMedia') as ApiConsole['publierMedia'],
  supprimerMedia: appel('supprimerMedia') as ApiConsole['supprimerMedia'],
  compositions: appel('compositions') as ApiConsole['compositions'],
  enregistrerComposition: appel('enregistrerComposition') as ApiConsole['enregistrerComposition'],
  supprimerComposition: appel('supprimerComposition') as ApiConsole['supprimerComposition'],
  publierComposition: appel('publierComposition') as ApiConsole['publierComposition'],
  playlists: appel('playlists') as ApiConsole['playlists'],
  enregistrerPlaylist: appel('enregistrerPlaylist') as ApiConsole['enregistrerPlaylist'],
  supprimerPlaylist: appel('supprimerPlaylist') as ApiConsole['supprimerPlaylist'],
  publierPlaylist: appel('publierPlaylist') as ApiConsole['publierPlaylist'],
  catalogues: appel('catalogues') as ApiConsole['catalogues'],
  nommerCatalogue: appel('nommerCatalogue') as ApiConsole['nommerCatalogue'],
  supprimerCatalogue: appel('supprimerCatalogue') as ApiConsole['supprimerCatalogue'],
  diffuser: appel('diffuser') as ApiConsole['diffuser'],
  noir: appel('noir') as ApiConsole['noir'],
  commande: appel('commande') as ApiConsole['commande'],
  jouerSon: appel('jouerSon') as ApiConsole['jouerSon'],
  lancerPlaylist: appel('lancerPlaylist') as ApiConsole['lancerPlaylist'],
  playlistSuivant: appel('playlistSuivant') as ApiConsole['playlistSuivant'],
  playlistPrecedent: appel('playlistPrecedent') as ApiConsole['playlistPrecedent'],
  arreterPlaylist: appel('arreterPlaylist') as ApiConsole['arreterPlaylist'],
  ouvrirSortie: appel('ouvrirSortie') as ApiConsole['ouvrirSortie'],
  fermerSortie: appel('fermerSortie') as ApiConsole['fermerSortie'],
  etatSortie: appel('etatSortie') as ApiConsole['etatSortie'],
  surEtat: abonnement('console:etat'),
  surLecture: abonnement('console:lecture'),
  surSortie: abonnement('console:sortie'),
  surPlaylist: abonnement('console:playlist'),
  surCatalogue: abonnement('console:catalogue'),
  surEnvois: abonnement('console:envois'),
};

contextBridge.exposeInMainWorld('fdj', api);
