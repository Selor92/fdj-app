// Chiffrement AES-256-GCM des secrets stockés en base (secrets TOTP).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';

export function chiffrer(cle: Buffer, clair: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cle, iv);
  const donnees = Buffer.concat([c.update(clair, 'utf8'), c.final()]);
  return [VERSION, iv.toString('base64url'), c.getAuthTag().toString('base64url'), donnees.toString('base64url')].join('.');
}

export function dechiffrer(cle: Buffer, chiffre: string): string {
  const [version, iv, tag, donnees] = chiffre.split('.');
  if (version !== VERSION || !iv || !tag || donnees === undefined) throw new Error('Format chiffré inconnu');
  const d = createDecipheriv('aes-256-gcm', cle, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(donnees, 'base64url')), d.final()]).toString('utf8');
}
