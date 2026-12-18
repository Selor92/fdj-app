import { randomUUID } from 'node:crypto';
import type { Pool } from './db.js';
import type { Role } from './contexte.js';
import { hacherMotDePasse, motDePasseTemporaire } from './securite/motdepasse.js';
import { conflit } from './erreurs.js';

export function normaliserEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Crée un compte avec un mot de passe temporaire (à changer à la première connexion). */
export async function creerCompte(
  pool: Pool,
  o: { email: string; nom: string; role: Role; creePar: string | null },
): Promise<{ id: string; motDePasseTemporaire: string }> {
  const email = normaliserEmail(o.email);
  const [existe] = await pool.query('SELECT id FROM comptes WHERE email = ?', [email]);
  if (existe) throw conflit('email_deja_utilise', 'Un compte existe déjà avec cet e-mail.');
  const id = randomUUID();
  const mdp = motDePasseTemporaire();
  await pool.query(
    'INSERT INTO comptes (id, email, nom, role, mot_de_passe_hash, doit_changer_mdp, cree_par) VALUES (?, ?, ?, ?, ?, 1, ?)',
    [id, email, o.nom.trim(), o.role, await hacherMotDePasse(mdp), o.creePar],
  );
  return { id, motDePasseTemporaire: mdp };
}

export async function facteursMfa(pool: Pool, compteId: string): Promise<{ totp: boolean; passkeys: number }> {
  const [r] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM mfa_totp WHERE compte_id = ? AND active = 1) AS totp,
            (SELECT COUNT(*) FROM mfa_passkeys WHERE compte_id = ?) AS passkeys`,
    [compteId, compteId],
  );
  return { totp: r.totp > 0, passkeys: r.passkeys };
}
