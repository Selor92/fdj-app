// Passage d'une scène enregistrée (couches + identifiants de médias) à une scène affichable.
import type { Composition, CoucheRendue, MediaLocal, MediaRendu, Scene } from '../../shared/types';

export const urlMedia = (id: string) => `fdj-media://m/${encodeURIComponent(id)}`;

export function mediaRendu(medias: MediaLocal[], id: string | null): MediaRendu | null {
  if (!id) return null;
  const m = medias.find((x) => x.id === id);
  if (!m || !m.disponible || (m.type !== 'image' && m.type !== 'video')) return null;
  return { type: m.type, url: urlMedia(m.id) };
}

export function sceneDeComposition(c: Composition, medias: MediaLocal[]): Scene {
  const couches: CoucheRendue[] = [];
  for (const k of c.couches) {
    if (!k.visible) continue;
    if (k.genre === 'texte') couches.push(k);
    else {
      const media = mediaRendu(medias, k.mediaId);
      if (media) couches.push({ ...k, media });
    }
  }
  return { genre: 'composition', titre: c.titre, fond: { couleur: c.fond.couleur, media: mediaRendu(medias, c.fond.mediaId) }, couches };
}

/** Dimensions naturelles d'une image ou d'une vidéo du cache. */
export function dimensionsMedia(m: MediaRendu): Promise<{ l: number; h: number }> {
  return new Promise((ok) => {
    if (m.type === 'image') {
      const i = new Image();
      i.onload = () => ok({ l: i.naturalWidth, h: i.naturalHeight });
      i.onerror = () => ok({ l: 16, h: 9 });
      i.src = m.url;
    } else {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.muted = true;
      v.onloadedmetadata = () => { ok({ l: v.videoWidth, h: v.videoHeight }); v.removeAttribute('src'); v.load(); };
      v.onerror = () => ok({ l: 16, h: 9 });
      v.src = m.url;
    }
  });
}
