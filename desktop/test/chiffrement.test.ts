import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { chiffrerBloc, dechiffrerBloc, fluxChiffrement, ivDecale, lirePortion } from '../src/main/chiffrement';
import { lirePlage } from '../src/main/protocole-plage';

async function lireTout(r: Readable): Promise<Buffer> {
  const m: Buffer[] = [];
  for await (const x of r) m.push(x as Buffer);
  return Buffer.concat(m);
}

describe('chiffrement du cache', () => {
  const cle = randomBytes(32);
  const dossier = mkdtempSync(join(tmpdir(), 'fdj-chiffre-'));
  const clair = randomBytes(1_000_003);
  const chemin = join(dossier, 'f.fdj');

  it('chiffre en flux, calcule taille et empreinte, et ne stocke pas le clair', async () => {
    const c = fluxChiffrement(cle);
    async function* morceaux() { for (let i = 0; i < clair.length; i += 70_001) yield clair.subarray(i, i + 70_001); }
    await pipeline(Readable.from(morceaux()), c.flux, createWriteStream(chemin));
    const r = c.resultat();
    expect(r.taille).toBe(clair.length);
    expect(r.sha256).toBe(createHash('sha256').update(clair).digest('hex'));
    const disque = readFileSync(chemin);
    expect(disque.length).toBe(clair.length + 16);
    expect(disque.includes(clair.subarray(1000, 1064))).toBe(false);
  });

  it('déchiffre n’importe quelle portion (sauts dans une vidéo)', async () => {
    const cas: Array<[number, number]> = [[0, clair.length - 1], [0, 0], [15, 16], [17, 40], [999_990, 1_000_002], [123_457, 654_321], [16, 31]];
    for (const [debut, fin] of cas) {
      const r = await lireTout(await lirePortion(chemin, cle, debut, fin));
      expect(Buffer.compare(r, clair.subarray(debut, fin + 1))).toBe(0);
    }
  });

  it('incrémente le compteur CTR sur 128 bits avec retenue', () => {
    const iv = Buffer.alloc(16, 0);
    iv[15] = 0xff;
    expect(ivDecale(iv, 1).toString('hex')).toBe('00000000000000000000000000000100');
    expect(ivDecale(Buffer.alloc(16, 0xff), 1).toString('hex')).toBe('0'.repeat(32));
    expect(ivDecale(Buffer.alloc(16, 0), 70_000).toString('hex')).toBe(`${'0'.repeat(26)}011170`);
  });

  it('blocs JSON authentifiés : une altération est détectée', () => {
    const b = chiffrerBloc(cle, Buffer.from('{"a":1}'));
    expect(dechiffrerBloc(cle, b).toString()).toBe('{"a":1}');
    b.writeUInt8(b.at(-1)! ^ 1, b.length - 1);
    expect(() => dechiffrerBloc(cle, b)).toThrow();
    writeFileSync(join(dossier, 'x'), b);
  });
});

describe('en-tête Range', () => {
  it('interprète les plages', () => {
    expect(lirePlage(null, 100)).toBeNull();
    expect(lirePlage('bytes=0-', 100)).toEqual({ debut: 0, fin: 99 });
    expect(lirePlage('bytes=10-19', 100)).toEqual({ debut: 10, fin: 19 });
    expect(lirePlage('bytes=90-500', 100)).toEqual({ debut: 90, fin: 99 });
    expect(lirePlage('bytes=-10', 100)).toEqual({ debut: 90, fin: 99 });
    expect(lirePlage('bytes=100-', 100)).toBe('invalide');
    expect(lirePlage('bytes=5-2', 100)).toBe('invalide');
    expect(lirePlage('octets=1-2', 100)).toBe('invalide');
  });
});
