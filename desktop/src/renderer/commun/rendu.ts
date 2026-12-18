// Rendu d'une scène sur une scène virtuelle de 1920×1080 (comme l'ancienne app Director).
// Utilisé par la fenêtre de sortie et par les aperçus de la console.
import type { Scene, StyleTexte } from '../../shared/types';

export const LARGEUR = 1920;
export const HAUTEUR = 1080;

const ALIGN_V = { start: 'flex-start', center: 'center', end: 'flex-end' } as const;

export function appliquerStyleTexte(el: HTMLElement, s: StyleTexte): void {
  el.style.fontFamily = `"${s.police}", system-ui, sans-serif`;
  el.style.fontSize = `${s.taille}px`;
  el.style.color = s.couleur;
  el.style.fontWeight = s.gras ? '700' : '400';
  el.style.fontStyle = s.italique ? 'italic' : 'normal';
  el.style.textAlign = s.alignement;
  el.style.textShadow = s.ombre ? '0 4px 18px rgba(0,0,0,.65), 0 2px 4px rgba(0,0,0,.5)' : 'none';
}

export interface Calque {
  racine: HTMLElement;
  /** Vidéo principale (pas un fond de texte), pour les commandes de lecture. */
  video: HTMLVideoElement | null;
}

/** Construit le calque d'une scène. `muet` : aperçu sans son ni lecture automatique du son. */
export function construireCalque(scene: Scene, options: { muet?: boolean; volume?: number } = {}): Calque {
  const racine = document.createElement('div');
  racine.className = 'calque';
  racine.style.cssText = `position:absolute;inset:0;background:#000;overflow:hidden;`;
  let video: HTMLVideoElement | null = null;

  const media = (type: 'image' | 'video', url: string, fond: boolean) => {
    const el = document.createElement(type === 'image' ? 'img' : 'video');
    el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;';
    if (fond) el.style.objectFit = 'cover';
    el.setAttribute('draggable', 'false');
    if (el instanceof HTMLVideoElement) {
      el.playsInline = true;
      el.autoplay = true;
      el.preload = 'auto';
      if (fond || options.muet) el.muted = true;
      if (fond) el.loop = true;
      el.volume = options.volume ?? 1;
    }
    el.src = url;
    racine.append(el);
    return el;
  };

  switch (scene.genre) {
    case 'noir':
      break;
    case 'image':
      media('image', scene.url, false);
      break;
    case 'video': {
      video = media('video', scene.url, false) as HTMLVideoElement;
      video.loop = scene.boucle;
      break;
    }
    case 'texte': {
      racine.style.background = scene.style.fond;
      if (scene.fond) media(scene.fond.type, scene.fond.url, true);
      const boite = document.createElement('div');
      boite.style.cssText = `position:absolute;inset:0;display:flex;flex-direction:column;padding:80px 100px;justify-content:${ALIGN_V[scene.style.vertical]};`;
      const texte = document.createElement('div');
      texte.style.cssText = 'white-space:pre-wrap;line-height:1.15;overflow-wrap:break-word;';
      appliquerStyleTexte(texte, scene.style);
      texte.textContent = scene.contenu;
      boite.append(texte);
      racine.append(boite);
      break;
    }
  }
  return { racine, video };
}

/** Adapte la scène virtuelle 1920×1080 à la taille de son conteneur (bandes noires si besoin). */
export function ajuster(scene: HTMLElement, conteneur: HTMLElement): void {
  const l = conteneur.clientWidth;
  const h = conteneur.clientHeight;
  const k = Math.min(l / LARGEUR, h / HAUTEUR);
  scene.style.transform = `translate(${(l - LARGEUR * k) / 2}px, ${(h - HAUTEUR * k) / 2}px) scale(${k})`;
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
