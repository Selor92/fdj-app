// Configuration : variables d'environnement + secrets lus dans des fichiers
// (montés par Docker dans /run/secrets, jamais dans les variables d'environnement).
import { readFileSync, existsSync } from 'node:fs';

function lireSecret(nomVar: string, obligatoire: boolean): string {
  const chemin = process.env[nomVar];
  if (!chemin) {
    if (obligatoire) throw new Error(`Variable ${nomVar} manquante (chemin du fichier secret).`);
    return '';
  }
  if (!existsSync(chemin)) {
    if (obligatoire) throw new Error(`Fichier secret introuvable : ${chemin} (${nomVar}).`);
    return '';
  }
  return readFileSync(chemin, 'utf8').trim();
}

function entier(nomVar: string, defaut: number): number {
  const v = process.env[nomVar];
  if (v === undefined || v === '') return defaut;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${nomVar} doit être un entier positif.`);
  return n;
}

export interface Config {
  port: number;
  domaine: string;
  originesWebauthn: string[];
  nomService: string;
  db: { hote: string; port: number; base: string; utilisateur: string; motDePasse: string };
  jwtSecret: string;
  cleChiffrement: Buffer;
  dureeJetonAccesSec: number;
  dureeJetonRafraichissementSec: number;
  dureeSessionSec: number;
  dureeCodePosteSec: number;
  s3: { endpoint: string; region: string; bucket: string; cleId: string; secret: string };
}

export function chargerConfig(): Config {
  const domaine = process.env.DOMAINE_PRINCIPAL ?? 'localhost';
  const jwtSecret = lireSecret('JWT_SECRET_FICHIER', true);
  if (jwtSecret.length < 32) throw new Error('Le secret JWT doit faire au moins 32 caractères.');
  const cle = Buffer.from(lireSecret('CLE_CHIFFREMENT_FICHIER', true), 'base64');
  if (cle.length !== 32) throw new Error('La clé de chiffrement doit faire 32 octets (base64).');

  return {
    port: entier('PORT', 3000),
    domaine,
    originesWebauthn: (process.env.ORIGINES_WEBAUTHN ?? `https://${domaine}`)
      .split(',').map((o) => o.trim()).filter(Boolean),
    nomService: process.env.NOM_SERVICE ?? 'FDJ Events',
    db: {
      hote: process.env.DB_HOTE ?? 'mariadb',
      port: entier('DB_PORT', 3306),
      base: process.env.DB_BASE ?? 'fdj',
      utilisateur: process.env.DB_UTILISATEUR ?? 'fdj_api',
      motDePasse: lireSecret('DB_MOT_DE_PASSE_FICHIER', true),
    },
    jwtSecret,
    cleChiffrement: cle,
    dureeJetonAccesSec: entier('DUREE_JETON_ACCES_SEC', 600), // 10 min
    dureeJetonRafraichissementSec: entier('DUREE_JETON_RAFRAICHISSEMENT_SEC', 7 * 24 * 3600),
    dureeSessionSec: entier('DUREE_SESSION_SEC', 30 * 24 * 3600),
    dureeCodePosteSec: entier('DUREE_CODE_POSTE_SEC', 24 * 3600),
    s3: {
      endpoint: process.env.S3_ENDPOINT ?? 'http://garage:3900',
      region: process.env.S3_REGION ?? 'garage',
      bucket: process.env.S3_BUCKET ?? 'fdj-medias',
      cleId: process.env.S3_CLE_ID ?? '',
      secret: lireSecret('S3_SECRET_FICHIER', false),
    },
  };
}
