// Fenêtre de sortie : affiche les scènes envoyées par la console, en fondu.
import type { ApiSortie, CommandeSortie, EtatLecture, Scene } from '../../shared/types';
import { construireCalque, creerScene, type Calque } from '../commun/rendu';

declare global {
  interface Window { sortie: ApiSortie }
}

const scene = creerScene(document.getElementById('conteneur')!);
const son = new Audio();
let courant: Calque | null = null;
let sceneCourante: Scene = { genre: 'noir' };
let titreSon = '';
let volume = 1;

function afficher(s: Scene): void {
  sceneCourante = s;
  const ancien = courant;
  const nouveau = construireCalque(s, { volume });
  nouveau.racine.style.opacity = '0';
  scene.append(nouveau.racine);
  courant = nouveau;
  if (nouveau.video) {
    nouveau.video.addEventListener('ended', () => { if (courant === nouveau) window.sortie.finMedia(); });
    nouveau.video.play().catch(() => undefined);
  }
  requestAnimationFrame(() => requestAnimationFrame(() => { nouveau.racine.style.opacity = '1'; }));
  if (ancien) {
    ancien.video?.pause();
    setTimeout(() => {
      ancien.racine.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
      ancien.racine.remove();
    }, 450);
  }
  publier();
}

function executer(c: CommandeSortie): void {
  const v = courant?.video ?? null;
  switch (c.type) {
    case 'scene': return afficher(c.scene);
    case 'lecture': void v?.play().catch(() => undefined); break;
    case 'pause': v?.pause(); break;
    case 'position': if (v && Number.isFinite(c.secondes)) v.currentTime = Math.max(0, c.secondes); break;
    case 'volume':
      volume = c.valeur;
      son.volume = volume;
      scene.querySelectorAll('video').forEach((x) => { if (!x.muted) x.volume = volume; });
      break;
    case 'son':
      if (c.url) {
        titreSon = c.titre ?? '';
        son.src = c.url;
        son.volume = volume;
        void son.play().catch(() => undefined);
      } else {
        son.pause();
        son.removeAttribute('src');
        son.load();
        titreSon = '';
      }
      break;
  }
  publier();
}

function publier(): void {
  const v = courant?.video ?? null;
  const titre = sceneCourante.genre === 'noir' ? 'Noir' : sceneCourante.titre;
  const e: EtatLecture = {
    titre,
    genre: sceneCourante.genre,
    enLecture: v ? !v.paused : false,
    temps: v?.currentTime ?? 0,
    duree: v && Number.isFinite(v.duration) ? v.duration : 0,
    son: titreSon ? { titre: titreSon, enLecture: !son.paused && !son.ended } : null,
  };
  window.sortie.etat(e);
}

son.addEventListener('ended', () => { titreSon = ''; publier(); });
setInterval(publier, 250);
window.sortie.surCommande(executer);
window.sortie.pret();
