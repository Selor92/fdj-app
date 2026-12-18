import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Media } from '../src/shared/types';
import { CacheMedias, FichierChiffre } from '../src/main/cache';
import { lirePortion } from '../src/main/chiffrement';

function media(id: string, contenu: Buffer, type: Media['type'] = 'image'): Media {
  return { id, titre: `Média ${id}`, type, mime: 'image/png', nomFichier: `${id}.png`, taille: contenu.length, sha256: createHash('sha256').update(contenu).digest('hex'), publie: true, modifieLe: new Date().toISOString() };
}

describe('cache des médias', () => {
  const cle = randomBytes(32);
  const dossier = mkdtempSync(join(tmpdir(), 'fdj-cache-'));
  const a = randomBytes(30_000);
  const b = randomBytes(50_000);
  const serveur = new Map<string, Buffer>([['a', a], ['b', b]]);
  let appels = 0;
  const telecharger = async (m: Media) => { appels++; return Readable.from([serveur.get(m.id)!]); };

  it('télécharge ce qui manque et sert le contenu déchiffré', async () => {
    const c = new CacheMedias(dossier, cle);
    const r = await c.synchroniser([media('a', a), media('b', b)], telecharger);
    expect(r).toEqual({ telecharges: 2, supprimes: 0, erreurs: [] });
    expect(c.medias().every((m) => m.disponible)).toBe(true);
    const f = c.trouver('b')!;
    const lu: Buffer[] = [];
    for await (const x of await lirePortion(f.chemin, cle, 0, f.taille - 1)) lu.push(x as Buffer);
    expect(Buffer.compare(Buffer.concat(lu), b)).toBe(0);
  });

  it('ne retélécharge pas, et supprime ce qui n’est plus publié', async () => {
    appels = 0;
    const c = new CacheMedias(dossier, cle);
    const r = await c.synchroniser([media('a', a)], telecharger);
    expect(appels).toBe(0);
    expect(r.supprimes).toBe(1);
    expect(c.trouver('b')).toBeNull();
    expect(c.medias().map((m) => m.id)).toEqual(['a']);
  });

  it('refuse un fichier dont l’empreinte ne correspond pas', async () => {
    const c = new CacheMedias(dossier, cle);
    const faux = media('c', randomBytes(100));
    serveur.set('c', randomBytes(100));
    const r = await c.synchroniser([media('a', a), faux], telecharger);
    expect(r.erreurs).toHaveLength(1);
    expect(c.trouver('c')).toBeNull();
    expect(readdirSync(join(dossier, 'fichiers')).filter((f) => f.endsWith('.part'))).toEqual([]);
  });

  it('le catalogue est chiffré et illisible avec une autre clé', () => {
    const autre = new CacheMedias(dossier, randomBytes(32));
    expect(autre.medias()).toEqual([]);
  });

  it('fichier JSON chiffré', () => {
    const f = new FichierChiffre<{ x: number }[]>(join(dossier, 't.bin'), cle, () => []);
    expect(f.lire()).toEqual([]);
    f.ecrire([{ x: 1 }]);
    expect(f.lire()).toEqual([{ x: 1 }]);
    writeFileSync(join(dossier, 't.bin'), 'abîmé');
    expect(f.lire()).toEqual([]);
  });
});
