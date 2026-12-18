import { chargerConfig } from './config.js';
import type { Contexte } from './contexte.js';
import { creerPool, migrer } from './db.js';
import { Jetons } from './securite/jetons.js';
import { Stockage } from './s3.js';

/** Charge la config, ouvre la base (avec quelques essais au démarrage) et applique les migrations. */
export async function preparerContexte(log: (m: string) => void = console.log): Promise<Contexte> {
  const config = chargerConfig();
  const pool = creerPool(config);
  for (let essai = 1; ; essai++) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (e) {
      if (essai >= 10) throw e;
      log(`Base indisponible (essai ${essai}/10), nouvel essai dans 3 s…`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  await migrer(pool, log);
  return { config, pool, jetons: new Jetons(config.jwtSecret, config.dureeJetonAccesSec), stockage: new Stockage(config.s3) };
}
