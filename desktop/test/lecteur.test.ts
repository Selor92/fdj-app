import { describe, expect, it } from 'vitest';
import type { EtatPlaylist, Playlist, Scene, Source } from '../src/shared/types';
import { LecteurPlaylist } from '../src/main/lecteur';

function monter(scenes: Record<string, Scene | null>) {
  const affiches: string[] = [];
  const etats: Array<EtatPlaylist | null> = [];
  const minuteries: Array<() => void> = [];
  const l = new LecteurPlaylist({
    scene: (s: Source) => scenes[s.genre === 'media' ? s.mediaId : s.genre === 'composition' ? s.compositionId : s.texteId] ?? null,
    afficher: (s) => affiches.push(s.genre === 'noir' ? 'noir' : s.titre),
    etat: (e) => etats.push(e),
    minuterie: { poser: (fn) => { minuteries.push(fn); return minuteries.length - 1; }, annuler: (i) => { minuteries[i as number] = () => undefined; } },
  });
  const tic = () => minuteries[minuteries.length - 1]!();
  return { l, affiches, etats, tic };
}

const el = (id: string, genre: 'media' | 'composition' = 'media') => ({ id, duree: 5, source: genre === 'media' ? { genre, mediaId: id } as const : { genre, compositionId: id } as const });
const img = (t: string): Scene => ({ genre: 'image', url: 'x', titre: t });
const vid = (t: string): Scene => ({ genre: 'video', url: 'x', titre: t, boucle: false });

describe('lecteur de playlist', () => {
  it('enchaîne images (minuterie) et vidéos (fin de lecture), puis boucle', () => {
    const { l, affiches, tic } = monter({ a: img('A'), v: vid('V'), t: img('T') });
    const p: Playlist = { id: 'p', titre: 'P', boucle: true, modifieLe: '', elements: [el('a'), el('v'), el('t', 'composition')] };
    l.lancer(p);
    tic();
    expect(affiches).toEqual(['A', 'V']);
    tic(); // la minuterie annulée de A ne fait rien : on attend la fin de la vidéo
    l.finVideo();
    tic();
    expect(affiches).toEqual(['A', 'V', 'T', 'A']);
  });

  it('saute les éléments introuvables et s’arrête au bout sans boucle', () => {
    const { l, affiches, etats, tic } = monter({ a: img('A'), b: null, c: img('C') });
    l.lancer({ id: 'p', titre: 'P', boucle: false, modifieLe: '', elements: [el('a'), el('b'), el('c')] });
    tic();
    expect(affiches).toEqual(['A', 'C']);
    tic();
    expect(l.active).toBe(false);
    expect(etats.at(-1)).toBeNull();
  });

  it('précédent / suivant', () => {
    const { l, affiches } = monter({ a: img('A'), b: img('B') });
    l.lancer({ id: 'p', titre: 'P', boucle: false, modifieLe: '', elements: [el('a'), el('b')] }, 1);
    l.precedent();
    l.precedent();
    l.suivant();
    expect(affiches).toEqual(['B', 'A', 'A', 'B']);
  });
});
