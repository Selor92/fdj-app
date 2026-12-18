// Commandes d'administration, à lancer sur le serveur :
//   docker compose exec api node dist/cli.js <commande> ...
import { journaliser, verifierChaine } from './audit.js';
import { creerCompte, normaliserEmail } from './comptes.js';
import { preparerContexte } from './demarrage.js';
import { revoquerSessions } from './sessions.js';

const AIDE = `Commandes :
  creer-super-admin <email> "<Nom>"   crée un Super Admin et affiche son mot de passe temporaire
  reinitialiser-mfa <email>           efface les facteurs MFA (téléphone perdu)
  debloquer <email>                   lève le blocage après trop d'échecs
  verifier-audit                      contrôle que le journal d'audit est intact`;

const [commande, ...args] = process.argv.slice(2);
const ctx = await preparerContexte(() => undefined);

async function compteParEmail(email?: string): Promise<{ id: string; email: string }> {
  if (!email) throw new Error('E-mail manquant.');
  const [c] = await ctx.pool.query('SELECT id, email FROM comptes WHERE email = ?', [normaliserEmail(email)]);
  if (!c) throw new Error(`Aucun compte pour ${email}.`);
  return c;
}

try {
  switch (commande) {
    case 'creer-super-admin': {
      const [email, nom] = args;
      if (!email || !nom) throw new Error('Usage : creer-super-admin <email> "<Nom>"');
      const r = await creerCompte(ctx.pool, { email, nom, role: 'super_admin', creePar: null });
      await journaliser(ctx.pool, { action: 'compte.creation', resultat: 'ok', cibleType: 'compte', cibleId: r.id, details: { role: 'super_admin', email: normaliserEmail(email), via: 'cli' } });
      console.log(`Super Admin créé : ${normaliserEmail(email)}`);
      console.log(`Mot de passe temporaire : ${r.motDePasseTemporaire}`);
      console.log('À la première connexion : configurer la double authentification, puis changer ce mot de passe.');
      break;
    }
    case 'reinitialiser-mfa': {
      const c = await compteParEmail(args[0]);
      await ctx.pool.query('DELETE FROM mfa_totp WHERE compte_id = ?', [c.id]);
      await ctx.pool.query('DELETE FROM mfa_passkeys WHERE compte_id = ?', [c.id]);
      await revoquerSessions(ctx.pool, 'compte_id = ?', [c.id], 'reinitialisation_mfa');
      await journaliser(ctx.pool, { action: 'compte.reinitialisation_mfa', resultat: 'ok', cibleType: 'compte', cibleId: c.id, details: { via: 'cli' } });
      console.log(`Double authentification effacée pour ${c.email}. Elle sera redemandée à la prochaine connexion.`);
      break;
    }
    case 'debloquer': {
      const c = await compteParEmail(args[0]);
      await ctx.pool.query('UPDATE comptes SET echecs_connexion = 0, bloque_jusqu_a = NULL WHERE id = ?', [c.id]);
      await journaliser(ctx.pool, { action: 'compte.deblocage', resultat: 'ok', cibleType: 'compte', cibleId: c.id, details: { via: 'cli' } });
      console.log(`Compte ${c.email} débloqué.`);
      break;
    }
    case 'verifier-audit': {
      const r = await verifierChaine(ctx.pool);
      console.log(r.rupture === null ? `Journal intact (${r.entrees} entrées).` : `ALERTE : journal modifié à partir de l'entrée ${r.rupture}.`);
      process.exitCode = r.rupture === null ? 0 : 2;
      break;
    }
    default:
      console.log(AIDE);
      process.exitCode = commande ? 1 : 0;
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await ctx.pool.end();
}
