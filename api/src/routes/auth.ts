// Connexion en deux temps : mot de passe, puis MFA obligatoire (TOTP ou passkey).
// À la première connexion, l'étape MFA sert à enrôler un premier facteur.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { Contexte } from '../contexte.js';
import { journaliser } from '../audit.js';
import { facteursMfa, normaliserEmail } from '../comptes.js';
import { conflit, interdit, invalide, nonAuthentifie } from '../erreurs.js';
import { authentifier, utilisateur, verifierPoste } from '../garde.js';
import { MDP_MAX, verifierFactice, verifierMotDePasse } from '../securite/motdepasse.js';
import { chiffrer, dechiffrer } from '../securite/chiffrement.js';
import { nouveauSecretTotp, uriOtpauth, verifierTotp } from '../securite/totp.js';
import { consommerDefi, memoriserDefi } from '../securite/defis.js';
import type { ButMfa, JetonMfa } from '../securite/jetons.js';
import { ouvrirSession, rafraichir, revoquerSessions } from '../sessions.js';

const ECHECS_AVANT_BLOCAGE = 10;
const DUREE_BLOCAGE_MIN = 15;
const LIMITE_AUTH = { rateLimit: { max: 10, timeWindow: '1 minute' } };

const SchemaPoste = z.object({ id: z.uuid(), secret: z.string().min(20).max(200) });

const refusIdentifiants = () => nonAuthentifie('identifiants_invalides', 'E-mail ou mot de passe incorrect, ou compte bloqué.');
const refusCode = () => nonAuthentifie('code_invalide', 'Code incorrect ou expiré.');

async function enregistrerEchec(ctx: Contexte, compteId: string): Promise<void> {
  await ctx.pool.query('UPDATE comptes SET echecs_connexion = echecs_connexion + 1 WHERE id = ?', [compteId]);
  await ctx.pool.query(
    `UPDATE comptes SET bloque_jusqu_a = NOW(3) + INTERVAL ? MINUTE, echecs_connexion = 0
     WHERE id = ? AND echecs_connexion >= ?`,
    [DUREE_BLOCAGE_MIN, compteId, ECHECS_AVANT_BLOCAGE],
  );
}

/** Le compte peut-il encore se connecter (actif, non bloqué, poste toujours valide) ? */
async function verifierEtat(ctx: Contexte, j: JetonMfa): Promise<{ email: string; nom: string }> {
  const [c] = await ctx.pool.query('SELECT email, nom, actif, bloque_jusqu_a FROM comptes WHERE id = ?', [j.compteId]);
  if (!c || !c.actif || (c.bloque_jusqu_a && new Date(c.bloque_jusqu_a) > new Date())) throw refusIdentifiants();
  if (j.posteId) {
    const [p] = await ctx.pool.query('SELECT statut FROM postes WHERE id = ?', [j.posteId]);
    if (p?.statut !== 'actif') throw nonAuthentifie('poste_invalide', 'Ce poste a été révoqué.');
  }
  return c;
}

async function lireJetonMfa(ctx: Contexte, jeton: string, but: ButMfa): Promise<JetonMfa> {
  let j: JetonMfa;
  try {
    j = await ctx.jetons.lireMfa(jeton);
  } catch {
    throw nonAuthentifie('jeton_mfa_invalide', 'Étape expirée : recommence la connexion.');
  }
  if (j.but !== but) throw nonAuthentifie('jeton_mfa_invalide', 'Étape inattendue : recommence la connexion.');
  return j;
}

interface ActeurEnrolement {
  compteId: string;
  posteId: string | null;
  /** Vrai à la première connexion : l'activation du facteur ouvre la session. */
  premier: boolean;
}

/**
 * Enrôler un facteur MFA : soit à la première connexion (jeton MFA "enroler"),
 * soit connecté, en reconfirmant le mot de passe.
 */
async function acteurEnrolement(ctx: Contexte, req: FastifyRequest, corps: { jetonMfa?: string; motDePasse?: string }): Promise<ActeurEnrolement> {
  if (corps.jetonMfa) {
    const j = await lireJetonMfa(ctx, corps.jetonMfa, 'enroler');
    await verifierEtat(ctx, j);
    const f = await facteursMfa(ctx.pool, j.compteId);
    if (f.totp || f.passkeys) throw conflit('mfa_deja_configuree', 'Un facteur est déjà configuré : connecte-toi avec.');
    return { compteId: j.compteId, posteId: j.posteId, premier: true };
  }
  const u = await authentifier(ctx, req);
  if (!corps.motDePasse) throw invalide('mot_de_passe_requis', 'Confirme ton mot de passe pour ajouter un facteur.');
  const [c] = await ctx.pool.query('SELECT mot_de_passe_hash FROM comptes WHERE id = ?', [u.id]);
  if (!(await verifierMotDePasse(c.mot_de_passe_hash, corps.motDePasse))) throw refusIdentifiants();
  return { compteId: u.id, posteId: u.posteId, premier: false };
}

const champsEnrolement = { jetonMfa: z.string().optional(), motDePasse: z.string().max(MDP_MAX).optional() };

export async function routesAuth(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  const rp = () => ({ rpID: ctx.config.domaine, origines: ctx.config.originesWebauthn });

  // 1. Mot de passe (+ identifiants du poste desktop s'il y en a un).
  app.post('/auth/connexion', { config: LIMITE_AUTH }, async (req) => {
    const corps = z.object({ email: z.string().max(254), motDePasse: z.string().max(MDP_MAX), poste: SchemaPoste.optional() }).parse(req.body);
    const email = normaliserEmail(corps.email);
    const [c] = await ctx.pool.query('SELECT id, role, actif, mot_de_passe_hash, bloque_jusqu_a FROM comptes WHERE email = ?', [email]);
    if (!c) {
      await verifierFactice(corps.motDePasse);
      await journaliser(ctx.pool, { action: 'connexion.mot_de_passe', resultat: 'refus', ip: req.ip, details: { email, motif: 'inconnu' } });
      throw refusIdentifiants();
    }
    const bloque = c.bloque_jusqu_a && new Date(c.bloque_jusqu_a) > new Date();
    const ok = await verifierMotDePasse(c.mot_de_passe_hash, corps.motDePasse);
    if (!ok || bloque || !c.actif) {
      if (!ok && !bloque) await enregistrerEchec(ctx, c.id);
      await journaliser(ctx.pool, { action: 'connexion.mot_de_passe', resultat: 'refus', acteurId: c.id, ip: req.ip, details: { motif: bloque ? 'bloque' : !ok ? 'mot_de_passe' : 'inactif' } });
      throw refusIdentifiants();
    }

    let posteId: string | null = null;
    if (corps.poste) {
      try {
        posteId = await verifierPoste(ctx, corps.poste);
      } catch (e) {
        await journaliser(ctx.pool, { action: 'connexion.poste', resultat: 'refus', acteurId: c.id, ip: req.ip, cibleType: 'poste', cibleId: corps.poste.id });
        throw e;
      }
    } else if (c.role === 'user') {
      await journaliser(ctx.pool, { action: 'connexion.poste', resultat: 'refus', acteurId: c.id, ip: req.ip, details: { motif: 'poste_requis' } });
      throw interdit('Les comptes User se connectent uniquement depuis un poste enrôlé.');
    }

    const f = await facteursMfa(ctx.pool, c.id);
    const methodes = [...(f.totp ? ['totp'] : []), ...(f.passkeys ? ['passkey'] : [])];
    const but: ButMfa = methodes.length ? 'verifier' : 'enroler';
    await journaliser(ctx.pool, { action: 'connexion.mot_de_passe', resultat: 'ok', acteurId: c.id, posteId, ip: req.ip });
    return {
      etape: but === 'verifier' ? 'mfa' : 'mfa_enrolement',
      jetonMfa: await ctx.jetons.mfa({ compteId: c.id, posteId, but }),
      methodes,
    };
  });

  // 2a. Code TOTP.
  app.post('/auth/mfa/totp', { config: LIMITE_AUTH }, async (req) => {
    const corps = z.object({ jetonMfa: z.string(), code: z.string().max(10) }).parse(req.body);
    const j = await lireJetonMfa(ctx, corps.jetonMfa, 'verifier');
    await verifierEtat(ctx, j);
    const [t] = await ctx.pool.query('SELECT secret_chiffre, dernier_pas FROM mfa_totp WHERE compte_id = ? AND active = 1', [j.compteId]);
    const pas = t ? verifierTotp(dechiffrer(ctx.config.cleChiffrement, t.secret_chiffre), corps.code.replace(/\s/g, ''), t.dernier_pas) : null;
    // Mise à jour conditionnelle : un même code ne peut servir qu'une fois, même en parallèle.
    const r = pas === null ? null : await ctx.pool.query(
      'UPDATE mfa_totp SET dernier_pas = ? WHERE compte_id = ? AND (dernier_pas IS NULL OR dernier_pas < ?)', [pas, j.compteId, pas]);
    if (!r?.affectedRows) {
      await enregistrerEchec(ctx, j.compteId);
      await journaliser(ctx.pool, { action: 'connexion.mfa', resultat: 'refus', acteurId: j.compteId, posteId: j.posteId, ip: req.ip, details: { methode: 'totp' } });
      throw refusCode();
    }
    return ouvrirSession(ctx, { compteId: j.compteId, posteId: j.posteId, methode: 'totp', ip: req.ip, agent: req.headers['user-agent'] });
  });

  // 2b. Passkey : options puis vérification de la signature.
  app.post('/auth/mfa/passkey/options', { config: LIMITE_AUTH }, async (req) => {
    const corps = z.object({ jetonMfa: z.string() }).parse(req.body);
    const j = await lireJetonMfa(ctx, corps.jetonMfa, 'verifier');
    await verifierEtat(ctx, j);
    const cles = await ctx.pool.query('SELECT id, transports FROM mfa_passkeys WHERE compte_id = ?', [j.compteId]);
    const options = await generateAuthenticationOptions({
      rpID: rp().rpID,
      userVerification: 'required',
      allowCredentials: cles.map((k: { id: string; transports: string | null }) => ({ id: k.id, transports: k.transports?.split(',') })),
    });
    memoriserDefi(`auth:${j.compteId}`, options.challenge);
    return options;
  });

  app.post('/auth/mfa/passkey', { config: LIMITE_AUTH }, async (req) => {
    const corps = z.object({ jetonMfa: z.string(), reponse: z.looseObject({ id: z.string() }) }).parse(req.body);
    const j = await lireJetonMfa(ctx, corps.jetonMfa, 'verifier');
    await verifierEtat(ctx, j);
    const defi = consommerDefi(`auth:${j.compteId}`);
    const [k] = await ctx.pool.query('SELECT id, cle_publique, compteur, transports FROM mfa_passkeys WHERE id = ? AND compte_id = ?', [corps.reponse.id, j.compteId]);
    let verifie = false;
    if (defi && k) {
      try {
        const v = await verifyAuthenticationResponse({
          response: corps.reponse as never,
          expectedChallenge: defi,
          expectedOrigin: rp().origines,
          expectedRPID: rp().rpID,
          requireUserVerification: true,
          credential: { id: k.id, publicKey: new Uint8Array(k.cle_publique), counter: k.compteur, transports: k.transports?.split(',') },
        });
        verifie = v.verified;
        if (verifie) await ctx.pool.query('UPDATE mfa_passkeys SET compteur = ?, derniere_utilisation = NOW(3) WHERE id = ?', [v.authenticationInfo.newCounter, k.id]);
      } catch {
        verifie = false;
      }
    }
    if (!verifie) {
      await enregistrerEchec(ctx, j.compteId);
      await journaliser(ctx.pool, { action: 'connexion.mfa', resultat: 'refus', acteurId: j.compteId, posteId: j.posteId, ip: req.ip, details: { methode: 'passkey' } });
      throw refusCode();
    }
    return ouvrirSession(ctx, { compteId: j.compteId, posteId: j.posteId, methode: 'passkey', ip: req.ip, agent: req.headers['user-agent'] });
  });

  // Enrôlement TOTP : 1) initier (secret + lien otpauth pour le QR code), 2) activer avec un premier code.
  app.post('/mfa/totp/initier', { config: LIMITE_AUTH }, async (req) => {
    const corps = z.object(champsEnrolement).parse(req.body ?? {});
    const a = await acteurEnrolement(ctx, req, corps);
    const [t] = await ctx.pool.query(
      'SELECT active, secret_chiffre, cree_le > NOW(3) - INTERVAL 30 MINUTE AS recent FROM mfa_totp WHERE compte_id = ?', [a.compteId]);
    if (t?.active) throw conflit('totp_deja_actif', 'Une application d’authentification est déjà configurée.');
    // Si la personne revient sur l'écran (retour, reconnexion), on lui remontre le même QR code :
    // sinon celui déjà scanné ne marche plus alors que son application le garde, et ses codes sont refusés.
    let secret: string;
    if (t?.recent) {
      secret = dechiffrer(ctx.config.cleChiffrement, t.secret_chiffre);
    } else {
      secret = nouveauSecretTotp();
      await ctx.pool.query(
        'REPLACE INTO mfa_totp (compte_id, secret_chiffre, active) VALUES (?, ?, 0)',
        [a.compteId, chiffrer(ctx.config.cleChiffrement, secret)],
      );
    }
    const [c] = await ctx.pool.query('SELECT email FROM comptes WHERE id = ?', [a.compteId]);
    const uri = uriOtpauth(secret, c.email, ctx.config.nomService);
    // QR code en SVG (image data:) pour le scanner avec l'application d'authentification.
    const svg = await QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { secret, uri, qr: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` };
  });

  app.post('/mfa/totp/activer', { config: LIMITE_AUTH }, async (req) => {
    const corps = z.object({ ...champsEnrolement, code: z.string().max(10) }).parse(req.body);
    const a = await acteurEnrolement(ctx, req, corps);
    const [t] = await ctx.pool.query('SELECT secret_chiffre FROM mfa_totp WHERE compte_id = ? AND active = 0', [a.compteId]);
    if (!t) throw invalide('totp_non_initie', 'Commence par initier l’enrôlement.');
    const pas = verifierTotp(dechiffrer(ctx.config.cleChiffrement, t.secret_chiffre), corps.code.replace(/\s/g, ''), null);
    if (pas === null) {
      await journaliser(ctx.pool, { action: 'mfa.totp.activation', resultat: 'refus', acteurId: a.compteId, posteId: a.posteId, ip: req.ip });
      throw refusCode();
    }
    await ctx.pool.query('UPDATE mfa_totp SET active = 1, dernier_pas = ? WHERE compte_id = ?', [pas, a.compteId]);
    await journaliser(ctx.pool, { action: 'mfa.totp.activation', resultat: 'ok', acteurId: a.compteId, posteId: a.posteId, ip: req.ip });
    if (a.premier) return ouvrirSession(ctx, { compteId: a.compteId, posteId: a.posteId, methode: 'totp', ip: req.ip, agent: req.headers['user-agent'] });
    return { ok: true };
  });

  // Enrôlement passkey.
  app.post('/mfa/passkey/initier', { config: LIMITE_AUTH }, async (req) => {
    const corps = z.object(champsEnrolement).parse(req.body ?? {});
    const a = await acteurEnrolement(ctx, req, corps);
    const [c] = await ctx.pool.query('SELECT email, nom FROM comptes WHERE id = ?', [a.compteId]);
    const existantes = await ctx.pool.query('SELECT id, transports FROM mfa_passkeys WHERE compte_id = ?', [a.compteId]);
    const options = await generateRegistrationOptions({
      rpName: ctx.config.nomService,
      rpID: rp().rpID,
      userName: c.email,
      userDisplayName: c.nom,
      userID: new TextEncoder().encode(a.compteId),
      attestationType: 'none',
      excludeCredentials: existantes.map((k: { id: string; transports: string | null }) => ({ id: k.id, transports: k.transports?.split(',') })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    });
    memoriserDefi(`enr:${a.compteId}`, options.challenge);
    return options;
  });

  app.post('/mfa/passkey/activer', { config: LIMITE_AUTH }, async (req) => {
    const corps = z.object({ ...champsEnrolement, nom: z.string().min(1).max(120).default('Passkey'), reponse: z.looseObject({ id: z.string() }) }).parse(req.body);
    const a = await acteurEnrolement(ctx, req, corps);
    const defi = consommerDefi(`enr:${a.compteId}`);
    if (!defi) throw invalide('passkey_non_initiee', 'Commence par initier l’enrôlement.');
    let v;
    try {
      v = await verifyRegistrationResponse({
        response: corps.reponse as never,
        expectedChallenge: defi,
        expectedOrigin: rp().origines,
        expectedRPID: rp().rpID,
        requireUserVerification: true,
      });
    } catch {
      v = null;
    }
    if (!v?.verified) {
      await journaliser(ctx.pool, { action: 'mfa.passkey.activation', resultat: 'refus', acteurId: a.compteId, posteId: a.posteId, ip: req.ip });
      throw refusCode();
    }
    const cred = v.registrationInfo.credential;
    await ctx.pool.query(
      'INSERT INTO mfa_passkeys (id, compte_id, cle_publique, compteur, transports, nom) VALUES (?, ?, ?, ?, ?, ?)',
      [cred.id, a.compteId, Buffer.from(cred.publicKey), cred.counter, cred.transports?.join(',') ?? null, corps.nom],
    );
    await journaliser(ctx.pool, { action: 'mfa.passkey.activation', resultat: 'ok', acteurId: a.compteId, posteId: a.posteId, ip: req.ip, cibleType: 'passkey', cibleId: cred.id });
    if (a.premier) return ouvrirSession(ctx, { compteId: a.compteId, posteId: a.posteId, methode: 'passkey', ip: req.ip, agent: req.headers['user-agent'] });
    return { ok: true };
  });

  // Renouveler le jeton d'accès (toutes les 10 min). Depuis un poste, ses identifiants sont exigés.
  app.post('/auth/rafraichir', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const corps = z.object({ jetonRafraichissement: z.string().min(20).max(200), poste: SchemaPoste.optional() }).parse(req.body);
    const posteId = corps.poste ? await verifierPoste(ctx, corps.poste) : null;
    return rafraichir(ctx, corps.jetonRafraichissement, posteId, req.ip);
  });

  app.post('/auth/deconnexion', { preHandler: (req) => authentifier(ctx, req).then(() => undefined) }, async (req) => {
    const u = utilisateur(req);
    await revoquerSessions(ctx.pool, 'id = ?', [u.sessionId], 'deconnexion');
    await journaliser(ctx.pool, { action: 'session.fermee', resultat: 'ok', acteurId: u.id, posteId: u.posteId, ip: req.ip, cibleType: 'session', cibleId: u.sessionId });
    return { ok: true };
  });
}

