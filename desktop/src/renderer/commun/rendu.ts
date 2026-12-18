// Rendu d'une scène sur une scène virtuelle de 1920×1080 (comme l'ancienne app Director).
// Utilisé par la fenêtre de sortie, les vignettes du plateau et l'éditeur de scènes.
import type { CoucheRendue, MediaRendu, Scene, StyleCoucheTexte } from '../../shared/types';
import { HAUTEUR, LARGEUR } from '../../shared/compositions';

export { HAUTEUR, LARGEUR };

/** Styles CSS d'un texte posé en transparence (identiques dans l'éditeur et sur la sortie). */
export function cssTexte(s: StyleCoucheTexte): Record<string, string> {
  const ombre = s.ombre ? '0 4px 18px rgba(0,0,0,.65), 0 2px 4px rgba(0,0,0,.5)' : 'none';
  const epaisseur = Math.max(2, Math.round(s.taille / 14));
  return {
    fontFamily: `"${s.police}", system-ui, sans-serif`,
    fontSize: `${s.taille}px`,
    color: s.couleur,
    fontWeight: s.gras ? '800' : '400',
    fontStyle: s.italique ? 'italic' : 'normal',
    textAlign: s.alignement,
    textShadow: ombre,
    lineHeight: '1.15',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    WebkitTextStroke: s.contour ? `${epaisseur}px ${s.couleurContour}` : '0',
    paintOrder: 'stroke fill',
  };
}

export interface Calque {
  racine: HTMLElement;
  /** Vidéo qui porte le son de la scène (commandes de lecture et fin de média). */
  video: HTMLVideoElement | null;
}

export interface OptionsRendu {
  /** Aperçu : pas de son. */
  muet?: boolean;
  /** Vignette : vidéos figées sur une image, sans lecture. */
  fige?: boolean;
  volume?: number;
}

function elementMedia(m: MediaRendu, o: OptionsRendu, ajustement: 'cover' | 'contain' | 'fill', boucle: boolean, son: boolean) {
  const el = document.createElement(m.type === 'image' ? 'img' : 'video');
  el.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:${ajustement};`;
  el.setAttribute('draggable', 'false');
  if (el instanceof HTMLVideoElement) {
    el.playsInline = true;
    el.muted = !son || !!o.muet;
    el.loop = boucle;
    el.volume = o.volume ?? 1;
    if (o.fige) {
      el.preload = 'metadata';
      el.src = `${m.url}#t=1`;
      return el;
    }
    el.autoplay = true;
    el.preload = 'auto';
  }
  el.src = m.url;
  return el;
}

/** Construit le calque d'une scène. */
export function construireCalque(scene: Scene, o: OptionsRendu = {}): Calque {
  const racine = document.createElement('div');
  racine.className = 'calque';
  racine.style.cssText = 'position:absolute;inset:0;background:#000;overflow:hidden;';
  let video: HTMLVideoElement | null = null;

  switch (scene.genre) {
    case 'noir':
      break;
    case 'image':
      racine.append(elementMedia({ type: 'image', url: scene.url }, o, 'contain', false, false));
      break;
    case 'video':
      video = elementMedia({ type: 'video', url: scene.url }, o, 'contain', scene.boucle, true) as HTMLVideoElement;
      racine.append(video);
      break;
    case 'composition': {
      racine.style.background = scene.fond.couleur;
      if (scene.fond.media) racine.append(elementMedia(scene.fond.media, o, 'cover', true, false));
      for (const c of scene.couches) {
        const el = construireCouche(c, o);
        if (!el) continue;
        racine.append(el.boite);
        if (el.video && c.genre === 'media' && c.son && !video) video = el.video;
      }
      break;
    }
  }
  return { racine, video };
}

/** Une couche, positionnée sur la scène 1920×1080. */
export function construireCouche(c: CoucheRendue, o: OptionsRendu = {}): { boite: HTMLElement; video: HTMLVideoElement | null } | null {
  if (!c.visible) return null;
  const boite = document.createElement('div');
  boite.style.cssText = `position:absolute;left:${c.x}px;top:${c.y}px;width:${c.l}px;opacity:${c.opacite};`;
  if (c.genre === 'texte') {
    Object.assign(boite.style, cssTexte(c.style));
    boite.textContent = c.contenu;
    return { boite, video: null };
  }
  if (!c.media) return null;
  boite.style.height = `${c.h}px`;
  const el = elementMedia(c.media, o, 'fill', true, c.son);
  boite.append(el);
  return { boite, video: el instanceof HTMLVideoElement ? el : null };
}

/** Adapte la scène virtuelle 1920×1080 à la taille de son conteneur (bandes noires si besoin). */
export function ajuster(scene: HTMLElement, conteneur: HTMLElement): number {
  const l = conteneur.clientWidth;
  const h = conteneur.clientHeight;
  const k = Math.min(l / LARGEUR, h / HAUTEUR);
  scene.style.transform = `translate(${(l - LARGEUR * k) / 2}px, ${(h - HAUTEUR * k) / 2}px) scale(${k})`;
  return k;
}

export function creerScene(conteneur: HTMLElement): HTMLElement {
  const scene = document.createElement('div');
  scene.style.cssText = `position:absolute;left:0;top:0;width:${LARGEUR}px;height:${HAUTEUR}px;transform-origin:0 0;overflow:hidden;background:#000;`;
  conteneur.append(scene);
  const ro = new ResizeObserver(() => ajuster(scene, conteneur));
  ro.observe(conteneur);
  ajuster(scene, conteneur);
  return scene;
}
