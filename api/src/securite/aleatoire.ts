import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Jeton aléatoire de 32 octets en base64url (secret de poste, jeton de rafraîchissement). */
export function jetonAleatoire(octets = 32): string {
  return randomBytes(octets).toString('base64url');
}

export function sha256(valeur: string): string {
  return createHash('sha256').update(valeur, 'utf8').digest('hex');
}

export function egaliteConstante(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Code d'enrôlement de poste, facile à recopier : XXXX-XXXX-XXXX. */
export function codeEnrolement(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const octets = randomBytes(12);
  let s = '';
  for (const o of octets) s += alphabet[o % alphabet.length];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

export function normaliserCode(code: string): string {
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`;
}
