// Règles des scènes par couches, sans dépendance à Electron ni au DOM (testées à part).
import {
  STYLE_COUCHE_TEXTE_DEFAUT,
  type Composition, type CoucheTexte, type Playlist, type Texte,
} from './types.js';

export const LARGEUR = 1920;
export const HAUTEUR = 1080;
/** Cases visibles par catalogue (le plateau s'agrandit si besoin). */
export const CASES_PAR_CATALOGUE = 36;

export function nouvelleComposition(id: string, catalogue: number, place: number): Composition {
  return { id, titre: 'Nouvelle scène', catalogue, place, fond: { couleur: '#00205b', mediaId: null }, couches: [], modifieLe: new Date().toISOString() };
}

export function nouvelleCoucheTexte(id: string, contenu = 'Votre texte'): CoucheTexte {
  const l = 1400;
  return {
    id, genre: 'texte', nom: contenu.split('\n')[0]!.slice(0, 40) || 'Texte',
    x: (LARGEUR - l) / 2, y: 440, l, h: 200, opacite: 1, visible: true, verrou: false,
    contenu, style: { ...STYLE_COUCHE_TEXTE_DEFAUT },
  };
}

/** Taille d'un média posé sur la scène : il tient dans 60 % de l'écran, centré. */
export function cadrePourMedia(largeurNaturelle: number, hauteurNaturelle: number, part = 0.6) {
  const ln = largeurNaturelle > 0 ? largeurNaturelle : 16;
  const hn = hauteurNaturelle > 0 ? hauteurNaturelle : 9;
  const k = Math.min((LARGEUR * part) / ln, (HAUTEUR * part) / hn);
  const l = Math.round(ln * k);
  const h = Math.round(hn * k);
  return { x: Math.round((LARGEUR - l) / 2), y: Math.round((HAUTEUR - h) / 2), l, h };
}

/** « Plein écran » : le plus grand cadre au même format qui tient dans la sortie, centré. */
export function cadrePleinEcran(l: number, h: number) {
  return cadrePourMedia(l, h, 1);
}

/** Ce qui occupe une case du plateau (scène ou séquence). */
export interface Case {
  id: string;
  catalogue: number;
  place: number;
}

export function premiereCaseLibre(compositions: Case[], catalogue: number): number {
  const prises = new Set(compositions.filter((c) => c.catalogue === catalogue).map((c) => c.place));
  let i = 0;
  while (prises.has(i)) i++;
  return i;
}

/**
 * Pose une scène sur une case. Si la case est prise, l'occupante prend l'ancienne place
 * de la scène déplacée (échange), ou la première case libre si on change de catalogue.
 * Renvoie les scènes modifiées.
 */
export function deplacerSurPlateau<T extends Case>(compositions: T[], id: string, catalogue: number, place: number | null): T[] {
  const c = compositions.find((x) => x.id === id);
  if (!c) return [];
  const autres = compositions.filter((x) => x.id !== id);
  const cible = place ?? premiereCaseLibre(autres, catalogue);
  if (c.catalogue === catalogue && c.place === cible) return [];
  const occupante = autres.find((x) => x.catalogue === catalogue && x.place === cible);
  const modifiees: T[] = [{ ...c, catalogue, place: cible }];
  if (occupante) {
    if (c.catalogue === catalogue) modifiees.push({ ...occupante, place: c.place });
    else {
      const sans = [...autres.filter((x) => x.id !== occupante.id), modifiees[0]!];
      modifiees.push({ ...occupante, place: premiereCaseLibre(sans, catalogue) });
    }
  }
  return modifiees;
}

/** Convertit les textes de l'ancien outil en scènes (même identifiant), rangées dans le catalogue 1. */
export function migrerTextes(textes: Texte[], existantes: Composition[]): Composition[] {
  const res: Composition[] = [];
  const toutes = [...existantes];
  for (const t of textes) {
    if (toutes.some((c) => c.id === t.id)) continue;
    const couche = nouvelleCoucheTexte(`${t.id}-texte`, t.contenu);
    const s = t.style;
    couche.style = { ...couche.style, police: s.police, taille: s.taille, couleur: s.couleur, alignement: s.alignement, gras: s.gras, italique: s.italique, ombre: s.ombre };
    couche.x = 100;
    couche.l = LARGEUR - 200;
    const lignes = Math.max(1, t.contenu.split('\n').length);
    couche.h = Math.round(lignes * s.taille * 1.15);
    couche.y = s.vertical === 'start' ? 80 : s.vertical === 'end' ? HAUTEUR - 80 - couche.h : Math.round((HAUTEUR - couche.h) / 2);
    const c: Composition = {
      id: t.id, titre: t.titre, catalogue: 1, place: premiereCaseLibre(toutes, 1),
      fond: { couleur: s.fond, mediaId: s.fondMediaId }, couches: [couche], modifieLe: t.modifieLe,
    };
    toutes.push(c);
    res.push(c);
  }
  return res;
}

/** Les playlists pointaient vers des textes : elles pointent maintenant vers les scènes converties. */
export function migrerPlaylists(playlists: Playlist[]): { playlists: Playlist[]; modifiee: boolean } {
  let modifiee = false;
  const res = playlists.map((p) => ({
    ...p,
    elements: p.elements.map((e) => {
      if (e.source.genre !== 'texte') return e;
      modifiee = true;
      return { ...e, source: { genre: 'composition' as const, compositionId: e.source.texteId } };
    }),
  }));
  return { playlists: res, modifiee };
}

export const MAX_CATALOGUES = 50;

export function catalogueValide(n: number): number {
  return Math.min(MAX_CATALOGUES, Math.max(1, Math.round(n) || 1));
}

export const CATALOGUES_DEFAUT = [1, 2, 3, 4, 5].map((numero) => ({ numero, nom: `Catalogue ${numero}` }));
