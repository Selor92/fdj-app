import { describe, expect, it } from 'vitest';
import type { Composition, Playlist, Texte } from '../src/shared/types';
import { cadrePleinEcran, cadrePourMedia, deplacerSurPlateau, migrerPlaylists, migrerTextes, nouvelleComposition, premiereCaseLibre } from '../src/shared/compositions';

const compo = (id: string, catalogue: number, place: number): Composition => nouvelleComposition(id, catalogue, place);

describe('plateau', () => {
  it('trouve la première case libre du catalogue', () => {
    expect(premiereCaseLibre([compo('a', 1, 0), compo('b', 1, 1), compo('c', 2, 2)], 1)).toBe(2);
    expect(premiereCaseLibre([compo('c', 2, 0)], 1)).toBe(0);
  });
  it('pose sur une case vide, échange avec une case prise', () => {
    const l = [compo('a', 1, 0), compo('b', 1, 3)];
    expect(deplacerSurPlateau(l, 'a', 1, 5).map((c) => [c.id, c.place])).toEqual([['a', 5]]);
    expect(deplacerSurPlateau(l, 'a', 1, 3).map((c) => [c.id, c.place])).toEqual([['a', 3], ['b', 0]]);
    expect(deplacerSurPlateau(l, 'a', 1, 0)).toEqual([]);
  });
  it('change de catalogue : première case libre, ou décale l’occupante', () => {
    const l = [compo('a', 1, 0), compo('x', 2, 0), compo('y', 2, 1)];
    expect(deplacerSurPlateau(l, 'a', 2, null).map((c) => [c.id, c.catalogue, c.place])).toEqual([['a', 2, 2]]);
    expect(deplacerSurPlateau(l, 'a', 2, 0).map((c) => [c.id, c.catalogue, c.place])).toEqual([['a', 2, 0], ['x', 2, 2]]);
  });
});

describe('cadres', () => {
  it('pose un média à 60 % de l’écran, centré, sans le déformer', () => {
    expect(cadrePourMedia(1920, 1080)).toEqual({ x: 384, y: 216, l: 1152, h: 648 });
    const carre = cadrePourMedia(500, 500);
    expect(carre.l).toBe(carre.h);
    expect(cadrePleinEcran(400, 1000)).toEqual({ x: 744, y: 0, l: 432, h: 1080 });
  });
});

describe('conversion des anciens textes', () => {
  const t: Texte = {
    id: 't1', titre: 'Bienvenue', contenu: 'Bonjour\nà tous', modifieLe: '2026-01-01',
    style: { police: 'Arial', taille: 100, couleur: '#ff0000', fond: '#123456', fondMediaId: 'm1', alignement: 'left', vertical: 'end', gras: false, italique: true, ombre: false },
  };
  it('devient une scène avec le même fond et un texte en couche', () => {
    const [c] = migrerTextes([t], [compo('autre', 1, 0)]);
    expect(c).toMatchObject({ id: 't1', titre: 'Bienvenue', catalogue: 1, place: 1, fond: { couleur: '#123456', mediaId: 'm1' } });
    expect(c!.couches).toHaveLength(1);
    const k = c!.couches[0]!;
    expect(k.genre).toBe('texte');
    if (k.genre !== 'texte') return;
    expect(k.contenu).toBe('Bonjour\nà tous');
    expect(k.style).toMatchObject({ police: 'Arial', taille: 100, couleur: '#ff0000', alignement: 'left', italique: true, gras: false });
    expect(k.y + k.h).toBe(1000);
  });
  it('ne convertit pas deux fois', () => {
    const [c] = migrerTextes([t], []);
    expect(migrerTextes([t], [c!])).toEqual([]);
  });
  it('les séquences pointent vers les scènes', () => {
    const p: Playlist = { id: 'p', titre: 'P', boucle: true, modifieLe: '', elements: [{ id: 'e', duree: 5, source: { genre: 'texte', texteId: 't1' } }] };
    const r = migrerPlaylists([p]);
    expect(r.modifiee).toBe(true);
    expect(r.playlists[0]!.elements[0]!.source).toEqual({ genre: 'composition', compositionId: 't1' });
    expect(migrerPlaylists(r.playlists).modifiee).toBe(false);
  });
});
