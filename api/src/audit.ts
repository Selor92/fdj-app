// Journal d'audit chaîné : chaque entrée contient l'empreinte SHA-256 de la précédente.
import { createHash } from 'node:crypto';
import type { Pool } from './db.js';

export interface EntreeAudit {
  action: string;
  resultat: 'ok' | 'refus' | 'erreur';
  acteurId?: string | null;
  posteId?: string | null;
  cibleType?: string | null;
  cibleId?: string | null;
  ip?: string | null;
  details?: Record<string, unknown> | null;
}

const GENESE = '0'.repeat(64);

function empreinte(precedente: string, horodatage: string, e: EntreeAudit, detailsJson: string | null): string {
  const contenu = JSON.stringify([
    precedente, horodatage, e.action, e.resultat, e.acteurId ?? null, e.posteId ?? null,
    e.cibleType ?? null, e.cibleId ?? null, e.ip ?? null, detailsJson,
  ]);
  return createHash('sha256').update(contenu, 'utf8').digest('hex');
}

export async function journaliser(pool: Pool, e: EntreeAudit): Promise<void> {
  const c = await pool.getConnection();
  try {
    // Verrou nommé : les entrées s'enchaînent une par une, sans trou dans la chaîne.
    await c.query("SELECT GET_LOCK('fdj_audit', 10)");
    const [dernier] = await c.query('SELECT empreinte FROM audit ORDER BY id DESC LIMIT 1');
    const precedente: string = dernier?.empreinte ?? GENESE;
    const date = new Date();
    const detailsJson = e.details ? JSON.stringify(e.details) : null;
    const h = empreinte(precedente, date.toISOString(), e, detailsJson);
    await c.query(
      `INSERT INTO audit (horodatage, action, resultat, acteur_id, poste_id, cible_type, cible_id, ip, details, empreinte_precedente, empreinte)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [date, e.action, e.resultat, e.acteurId ?? null, e.posteId ?? null, e.cibleType ?? null, e.cibleId ?? null, e.ip ?? null, detailsJson, precedente, h],
    );
  } finally {
    await c.query("SELECT RELEASE_LOCK('fdj_audit')").catch(() => undefined);
    c.release();
  }
}

/** Recalcule toute la chaîne. Renvoie l'id de la première entrée incohérente, ou null si tout est intact. */
export async function verifierChaine(pool: Pool): Promise<{ entrees: number; rupture: number | null }> {
  const lignes = await pool.query(
    `SELECT id, horodatage, action, resultat, acteur_id, poste_id, cible_type, cible_id, ip, details, empreinte_precedente, empreinte
     FROM audit ORDER BY id`,
  );
  let precedente = GENESE;
  for (const l of lignes) {
    const details = l.details === null ? null : typeof l.details === 'string' ? l.details : JSON.stringify(l.details);
    const attendu = empreinte(precedente, new Date(l.horodatage).toISOString(), {
      action: l.action, resultat: l.resultat, acteurId: l.acteur_id, posteId: l.poste_id,
      cibleType: l.cible_type, cibleId: l.cible_id, ip: l.ip,
    }, details);
    if (l.empreinte_precedente !== precedente || l.empreinte !== attendu) return { entrees: lignes.length, rupture: l.id };
    precedente = l.empreinte;
  }
  return { entrees: lignes.length, rupture: null };
}
