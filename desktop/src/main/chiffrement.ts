// Chiffrement du cache local.
// - Fichiers médias : AES-256-CTR, qui permet de déchiffrer n'importe quelle portion
//   (lecture vidéo avec saut dans la timeline) sans tout déchiffrer.
//   Format : [IV 16 octets][données chiffrées]. L'intégrité est vérifiée au téléchargement (SHA-256).
// - Petits fichiers JSON (catalogue, textes, playlists) : AES-256-GCM (authentifié).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Transform, type Readable } from 'node:stream';

export const TAILLE_IV = 16;
const BLOC = 16;

/** IV + n blocs : le compteur CTR est un entier 128 bits big-endian. */
export function ivDecale(iv: Buffer, blocs: number): Buffer {
  const r = Buffer.from(iv);
  let report = BigInt(blocs);
  for (let i = 15; i >= 0 && report > 0n; i--) {
    const somme = BigInt(r[i]!) + (report & 0xffn);
    r[i] = Number(somme & 0xffn);
    report = (report >> 8n) + (somme >> 8n);
  }
  return r;
}

/**
 * Flux qui chiffre en AES-256-CTR, écrit l'IV en tête, et calcule au passage
 * la taille et l'empreinte SHA-256 du contenu en clair.
 */
export function fluxChiffrement(cle: Buffer) {
  const iv = randomBytes(TAILLE_IV);
  const chiffre = createCipheriv('aes-256-ctr', cle, iv);
  const hash = createHash('sha256');
  let taille = 0;
  let enTete = false;
  const flux = new Transform({
    transform(morceau: Buffer, _enc, suite) {
      if (!enTete) {
        this.push(iv);
        enTete = true;
      }
      taille += morceau.length;
      hash.update(morceau);
      suite(null, chiffre.update(morceau));
    },
    flush(suite) {
      if (!enTete) this.push(iv);
      const fin = chiffre.final();
      if (fin.length) this.push(fin);
      suite();
    },
  });
  return { flux, resultat: () => ({ taille, sha256: hash.digest('hex') }) };
}

/** Lit et déchiffre les octets [debut, fin] (inclus) du contenu en clair d'un fichier chiffré. */
export async function lirePortion(chemin: string, cle: Buffer, debut: number, fin: number): Promise<Readable> {
  const iv = await lireIv(chemin);
  const premierBloc = Math.floor(debut / BLOC);
  const aSauter = debut - premierBloc * BLOC;
  let reste = fin - debut + 1;
  const dechiffre = createDecipheriv('aes-256-ctr', cle, ivDecale(iv, premierBloc));
  let saute = 0;
  const decoupe = new Transform({
    transform(morceau: Buffer, _enc, suite) {
      let clair = dechiffre.update(morceau);
      if (saute < aSauter) {
        const n = Math.min(aSauter - saute, clair.length);
        clair = clair.subarray(n);
        saute += n;
      }
      if (reste <= 0) return suite();
      if (clair.length > reste) clair = clair.subarray(0, reste);
      reste -= clair.length;
      suite(null, clair);
    },
  });
  return createReadStream(chemin, { start: TAILLE_IV + premierBloc * BLOC, end: TAILLE_IV + fin }).pipe(decoupe);
}

async function lireIv(chemin: string): Promise<Buffer> {
  const morceaux: Buffer[] = [];
  for await (const m of createReadStream(chemin, { start: 0, end: TAILLE_IV - 1 })) morceaux.push(m as Buffer);
  const iv = Buffer.concat(morceaux);
  if (iv.length !== TAILLE_IV) throw new Error('Fichier de cache tronqué.');
  return iv;
}

/** Chiffre un petit contenu (JSON) en AES-256-GCM : [IV 12][tag 16][données]. */
export function chiffrerBloc(cle: Buffer, clair: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cle, iv);
  const donnees = Buffer.concat([c.update(clair), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), donnees]);
}

export function dechiffrerBloc(cle: Buffer, bloc: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', cle, bloc.subarray(0, 12));
  d.setAuthTag(bloc.subarray(12, 28));
  return Buffer.concat([d.update(bloc.subarray(28)), d.final()]);
}
