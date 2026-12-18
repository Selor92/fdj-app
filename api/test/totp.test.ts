import { describe, expect, it } from 'vitest';
import { base32Decoder, base32Encoder, codeTotp, verifierTotp, uriOtpauth } from '../src/securite/totp.js';
import { chiffrer, dechiffrer } from '../src/securite/chiffrement.js';
import { randomBytes } from 'node:crypto';

describe('TOTP (RFC 6238)', () => {
  const secret = Buffer.from('12345678901234567890');
  it('donne les codes des vecteurs de test officiels', () => {
    expect(codeTotp(secret, Math.floor(59 / 30), 8)).toBe('94287082');
    expect(codeTotp(secret, Math.floor(1111111109 / 30), 8)).toBe('07081804');
    expect(codeTotp(secret, Math.floor(2000000000 / 30), 8)).toBe('69279037');
  });
  it('encode et décode le base32', () => {
    expect(base32Encoder(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decoder('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ').equals(secret)).toBe(true);
  });
  it('accepte ±1 pas et refuse un pas déjà utilisé', () => {
    const b32 = base32Encoder(secret);
    const t = 1_700_000_000_000;
    const pas = Math.floor(t / 30000);
    const code = codeTotp(secret, pas);
    expect(verifierTotp(b32, code, null, t)).toBe(pas);
    expect(verifierTotp(b32, codeTotp(secret, pas - 1), null, t)).toBe(pas - 1);
    expect(verifierTotp(b32, codeTotp(secret, pas - 2), null, t)).toBeNull();
    expect(verifierTotp(b32, code, pas, t)).toBeNull();
    expect(verifierTotp(b32, 'abcdef', null, t)).toBeNull();
  });
  it('fabrique un lien otpauth', () => {
    expect(uriOtpauth('ABC', 'a@b.fr', 'FDJ Events')).toMatch(/^otpauth:\/\/totp\/FDJ%20Events%3Aa%40b\.fr\?secret=ABC&issuer=FDJ\+Events/);
  });
});

describe('chiffrement AES-GCM', () => {
  it('chiffre, déchiffre et détecte une altération', () => {
    const cle = randomBytes(32);
    const c = chiffrer(cle, 'secret');
    expect(dechiffrer(cle, c)).toBe('secret');
    const altere = c.slice(0, -2) + (c.endsWith('A') ? 'BB' : 'AA');
    expect(() => dechiffrer(cle, altere)).toThrow();
    expect(() => dechiffrer(randomBytes(32), c)).toThrow();
  });
});
