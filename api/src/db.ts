import mariadb, { type Pool as PoolMariadb, type PoolConnection } from 'mariadb';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config } from './config.js';

export type Pool = PoolMariadb;
export type Connexion = PoolConnection;

export function creerPool(config: Config): Pool {
  return mariadb.createPool({
    host: config.db.hote,
    port: config.db.port,
    database: config.db.base,
    user: config.db.utilisateur,
    password: config.db.motDePasse,
    connectionLimit: 10,
    bigIntAsNumber: true,
    insertIdAsNumber: true,
    decimalAsNumber: true,
    timezone: 'Z',
    multipleStatements: false,
  });
}

/** Exécute `fn` dans une transaction (commit si tout va bien, rollback sinon). */
export async function transaction<T>(pool: Pool, fn: (c: Connexion) => Promise<T>): Promise<T> {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback().catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

const DOSSIER_MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Applique, dans l'ordre, les fichiers migrations/*.sql pas encore appliqués. */
export async function migrer(pool: Pool, log: (m: string) => void = console.log): Promise<void> {
  const c = await pool.getConnection();
  try {
    // Verrou nommé : deux instances qui démarrent en même temps ne migrent pas deux fois.
    await c.query("SELECT GET_LOCK('fdj_migrations', 60)");
    await c.query(`CREATE TABLE IF NOT EXISTS migrations (
      nom VARCHAR(190) NOT NULL PRIMARY KEY,
      appliquee_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)) ENGINE=InnoDB`);
    const faites = new Set<string>((await c.query('SELECT nom FROM migrations')).map((r: { nom: string }) => r.nom));
    const fichiers = readdirSync(DOSSIER_MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    for (const f of fichiers) {
      if (faites.has(f)) continue;
      const sql = readFileSync(join(DOSSIER_MIGRATIONS, f), 'utf8');
      const instructions = sql
        .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
        .split(';').map((s) => s.trim()).filter(Boolean);
      for (const i of instructions) await c.query(i);
      await c.query('INSERT INTO migrations (nom) VALUES (?)', [f]);
      log(`Migration appliquée : ${f}`);
    }
  } finally {
    await c.query("SELECT RELEASE_LOCK('fdj_migrations')").catch(() => undefined);
    c.release();
  }
}
