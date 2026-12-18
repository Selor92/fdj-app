import { hash, verify } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';

// Argon2id, paramètres recommandés OWASP (19 Mio, 2 passes).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const MDP_MIN = 12;
export const MDP_MAX = 128;

export function hacherMotDePasse(mdp: string): Promise<string> {
  return hash(mdp, OPTIONS);
}

export async function verifierMotDePasse(hashStocke: string, mdp: string): Promise<boolean> {
  try {
    return await verify(hashStocke, mdp);
  } catch {
    return false;
  }
}

// Haché factice : on vérifie quand même un mot de passe quand l'e-mail est inconnu,
// pour que le temps de réponse ne révèle pas quels comptes existent.
let hashFactice: Promise<string> | undefined;
export async function verifierFactice(mdp: string): Promise<void> {
  hashFactice ??= hacherMotDePasse(randomBytes(16).toString('hex'));
  await verifierMotDePasse(await hashFactice, mdp);
}

/** Problème de robustesse du mot de passe, ou null s'il est acceptable. */
export function problemeMotDePasse(mdp: string, email?: string): string | null {
  if (mdp.length < MDP_MIN) return `Le mot de passe doit faire au moins ${MDP_MIN} caractères.`;
  if (mdp.length > MDP_MAX) return `Le mot de passe doit faire au plus ${MDP_MAX} caractères.`;
  if (new Set(mdp).size < 5) return 'Le mot de passe est trop répétitif.';
  if (email && mdp.toLowerCase().includes(email.split('@')[0]!.toLowerCase()))
    return "Le mot de passe ne doit pas contenir l'identifiant.";
  return null;
}

/** Mot de passe temporaire lisible (sans caractères ambigus), 20 caractères. */
export function motDePasseTemporaire(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const octets = randomBytes(20);
  let s = '';
  for (const o of octets) s += alphabet[o % alphabet.length];
  return s.replace(/(.{5})(?!$)/g, '$1-');
}
