// TOTP (RFC 6238) : codes à 6 chiffres toutes les 30 s, compatible Google Authenticator,
// Microsoft Authenticator, 1Password, Bitwarden, etc.
import { createHmac, randomBytes } from 'node:crypto';

const PERIODE = 30;
const CHIFFRES = 6;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encoder(octets: Buffer): string {
  let bits = 0, valeur = 0, s = '';
  for (const o of octets) {
    valeur = (valeur << 8) | o;
    bits += 8;
    while (bits >= 5) {
      s += B32[(valeur >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) s += B32[(valeur << (5 - bits)) & 31];
  return s;
}

export function base32Decoder(s: string): Buffer {
  const propre = s.toUpperCase().replace(/[=\s]/g, '');
  let bits = 0, valeur = 0;
  const out: number[] = [];
  for (const ch of propre) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Base32 invalide');
    valeur = (valeur << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((valeur >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function nouveauSecretTotp(): string {
  return base32Encoder(randomBytes(20));
}

export function codeTotp(secret: Buffer, pas: number, chiffres = CHIFFRES, algo = 'sha1'): string {
  const compteur = Buffer.alloc(8);
  compteur.writeBigUInt64BE(BigInt(pas));
  const h = createHmac(algo, secret).update(compteur).digest();
  const decalage = h[h.length - 1]! & 0xf;
  const binaire = (h.readUInt32BE(decalage) & 0x7fffffff) % 10 ** chiffres;
  return binaire.toString().padStart(chiffres, '0');
}

export function pasCourant(maintenantMs = Date.now()): number {
  return Math.floor(maintenantMs / 1000 / PERIODE);
}

/**
 * Vérifie un code en tolérant ±1 pas (horloge du téléphone un peu décalée).
 * Renvoie le pas reconnu, ou null. Le code n'est accepté que si ce pas est
 * postérieur au dernier pas déjà utilisé (anti-rejeu).
 */
export function verifierTotp(secretBase32: string, code: string, dernierPas: number | null, maintenantMs = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const secret = base32Decoder(secretBase32);
  const p = pasCourant(maintenantMs);
  for (const d of [0, -1, 1]) {
    const pas = p + d;
    if (dernierPas !== null && pas <= dernierPas) continue;
    if (codeTotp(secret, pas) === code) return pas;
  }
  return null;
}

export function uriOtpauth(secretBase32: string, compte: string, emetteur: string): string {
  const libelle = encodeURIComponent(`${emetteur}:${compte}`);
  const params = new URLSearchParams({ secret: secretBase32, issuer: emetteur, algorithm: 'SHA1', digits: String(CHIFFRES), period: String(PERIODE) });
  return `otpauth://totp/${libelle}?${params.toString()}`;
}
