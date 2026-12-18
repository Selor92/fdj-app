// Enrôlement du poste, connexion (mot de passe + double authentification) et jetons.
// Le jeton d'accès (10 min) reste en mémoire ; le jeton de rafraichissement et le secret
// du poste sont gardés dans le coffre chiffré par le système (DPAPI sous Windows).
import type { Readable } from 'node:stream';
import type { ResultatConnexion, Role } from '../shared/types.js';
import { ClientApi, ErreurApi, ErreurReseau } from './client.js';

export interface Utilisateur {
  nom: string;
  email: string;
  role: Role;
}

export interface DonneesCoffre {
  serveur: string;
  poste: { id: string; nom: string; secret: string } | null;
  /** Clé AES du cache local (base64). */
  cleCache: string | null;
  session: { jetonRafraichissement: string; utilisateur: Utilisateur; valideLe: string } | null;
  /** Date de la dernière synchronisation réussie des médias. */
  derniereSynchro?: string | null;
}

interface Jetons {
  jetonAcces: string;
  jetonRafraichissement: string;
  expireDans: number;
}

/** Durée pendant laquelle un poste peut fonctionner sans joindre le serveur. */
export const DUREE_HORS_LIGNE_MS = 30 * 24 * 3600 * 1000;

const CODES_SESSION_FINIE = new Set(['jeton_invalide', 'session_revoquee', 'non_authentifie']);

export type Reprise = 'en_ligne' | 'hors_ligne' | 'connexion' | 'poste_revoque';

export class Session {
  private acces: { jeton: string; expireA: number } | null = null;
  private jetonMfa: string | null = null;
  private rafraichissement: Promise<void> | null = null;
  doitChangerMotDePasse = false;

  constructor(
    private readonly client: ClientApi,
    private readonly coffre: { lire(): DonneesCoffre; ecrire(d: DonneesCoffre): void },
    private readonly infosPoste: { plateforme: string; version: string },
  ) {}

  get donnees(): DonneesCoffre {
    return this.coffre.lire();
  }

  get utilisateur(): Utilisateur | null {
    return this.coffre.lire().session?.utilisateur ?? null;
  }

  private maj(fn: (d: DonneesCoffre) => void): void {
    const d = this.coffre.lire();
    fn(d);
    this.coffre.ecrire(d);
  }

  private identifiantsPoste(): { id: string; secret: string } {
    const p = this.coffre.lire().poste;
    if (!p) throw new ErreurApi(401, 'poste_invalide', 'Ce poste n’est pas enrôlé.');
    return { id: p.id, secret: p.secret };
  }

  async enroler(serveur: string, code: string): Promise<void> {
    this.maj((d) => { d.serveur = serveur; });
    const r = await this.client.json<{ posteId: string; nom: string; secretPoste: string }>('POST', '/postes/enroler', {
      code, plateforme: this.infosPoste.plateforme, versionApp: this.infosPoste.version,
    });
    this.maj((d) => {
      d.poste = { id: r.posteId, nom: r.nom, secret: r.secretPoste };
      d.session = null;
    });
  }

  async connexion(email: string, motDePasse: string): Promise<ResultatConnexion> {
    const r = await this.client.json<{ etape: 'mfa' | 'mfa_enrolement'; jetonMfa: string; methodes: string[] }>('POST', '/auth/connexion', {
      email, motDePasse, poste: this.identifiantsPoste(),
    });
    if (r.etape === 'mfa' && !r.methodes.includes('totp'))
      throw new ErreurApi(400, 'totp_requis', 'Ton compte n’utilise que des passkeys. Ajoute une application d’authentification depuis le portail web (Mon compte) pour te connecter sur l’app.');
    this.jetonMfa = r.jetonMfa;
    return { etape: r.etape };
  }

  private exigerJetonMfa(): string {
    if (!this.jetonMfa) throw new ErreurApi(401, 'jeton_mfa_invalide', 'Étape expirée : recommence la connexion.');
    return this.jetonMfa;
  }

  async verifierTotp(code: string): Promise<ResultatConnexion> {
    const j = await this.client.json<Jetons>('POST', '/auth/mfa/totp', { jetonMfa: this.exigerJetonMfa(), code });
    return this.ouvrir(j);
  }

  async initierTotp(): Promise<{ qr: string; secret: string }> {
    return this.client.json('POST', '/mfa/totp/initier', { jetonMfa: this.exigerJetonMfa() });
  }

  async activerTotp(code: string): Promise<ResultatConnexion> {
    const j = await this.client.json<Jetons>('POST', '/mfa/totp/activer', { jetonMfa: this.exigerJetonMfa(), code });
    return this.ouvrir(j);
  }

  private async ouvrir(j: Jetons): Promise<ResultatConnexion> {
    this.jetonMfa = null;
    this.retenir(j);
    const moi = await this.client.json<{ nom: string; email: string; role: Role; doitChangerMotDePasse: boolean }>('GET', '/moi', undefined, j.jetonAcces);
    this.doitChangerMotDePasse = moi.doitChangerMotDePasse;
    this.maj((d) => {
      d.session = { jetonRafraichissement: j.jetonRafraichissement, utilisateur: { nom: moi.nom, email: moi.email, role: moi.role }, valideLe: new Date().toISOString() };
    });
    return { etape: 'connecte' };
  }

  private retenir(j: Jetons): void {
    this.acces = { jeton: j.jetonAcces, expireA: Date.now() + (j.expireDans - 60) * 1000 };
    this.maj((d) => {
      if (d.session) {
        d.session.jetonRafraichissement = j.jetonRafraichissement;
        d.session.valideLe = new Date().toISOString();
      }
    });
  }

  async changerMotDePasse(actuel: string, nouveau: string): Promise<void> {
    await this.appel('POST', '/moi/mot-de-passe', { actuel, nouveau });
    this.doitChangerMotDePasse = false;
  }

  /** Renouvelle le jeton d'accès (un seul renouvellement à la fois : le jeton ne sert qu'une fois). */
  async rafraichir(): Promise<void> {
    this.rafraichissement ??= (async () => {
      const s = this.coffre.lire().session;
      if (!s) throw new ErreurApi(401, 'non_authentifie', 'Connexion requise.');
      try {
        const j = await this.client.json<Jetons>('POST', '/auth/rafraichir', { jetonRafraichissement: s.jetonRafraichissement, poste: this.identifiantsPoste() });
        this.retenir(j);
      } catch (e) {
        if (e instanceof ErreurApi && e.statut === 401) {
          this.acces = null;
          this.maj((d) => { d.session = null; });
        }
        throw e;
      }
    })().finally(() => { this.rafraichissement = null; });
    return this.rafraichissement;
  }

  async jeton(): Promise<string> {
    if (!this.acces || Date.now() > this.acces.expireA) await this.rafraichir();
    return this.acces!.jeton;
  }

  /** Appel authentifié. */
  async appel<T>(methode: string, chemin: string, corps?: unknown): Promise<T> {
    return this.client.json<T>(methode, chemin, corps, await this.jeton());
  }

  async envoyer<T>(chemin: string, corps: Readable, mime: string, signal?: AbortSignal): Promise<T> {
    return this.client.envoyer<T>(chemin, corps, mime, await this.jeton(), signal);
  }

  async telecharger(chemin: string): Promise<Readable> {
    return this.client.flux(chemin, await this.jeton());
  }

  /** Au démarrage : reprendre la session enregistrée, en ligne si possible. */
  async reprendre(): Promise<Reprise> {
    const d = this.coffre.lire();
    if (!d.session) return 'connexion';
    try {
      await this.rafraichir();
      const moi = await this.appel<{ nom: string; email: string; role: Role; doitChangerMotDePasse: boolean }>('GET', '/moi');
      this.doitChangerMotDePasse = moi.doitChangerMotDePasse;
      this.maj((x) => { if (x.session) x.session.utilisateur = { nom: moi.nom, email: moi.email, role: moi.role }; });
      return 'en_ligne';
    } catch (e) {
      if (e instanceof ErreurReseau) {
        const age = Date.now() - new Date(d.session.valideLe).getTime();
        return age < DUREE_HORS_LIGNE_MS ? 'hors_ligne' : 'connexion';
      }
      if (estPosteRevoque(e)) return 'poste_revoque';
      if (e instanceof ErreurApi && (e.statut === 401 || CODES_SESSION_FINIE.has(e.code))) return 'connexion';
      throw e;
    }
  }

  async deconnexion(): Promise<void> {
    try {
      if (this.acces) await this.client.json('POST', '/auth/deconnexion', {}, this.acces.jeton);
    } catch { /* déjà déconnecté ou hors ligne */ }
    this.acces = null;
    this.jetonMfa = null;
    this.maj((d) => { d.session = null; });
  }

  /** Oublie le poste (révoqué) : il faudra un nouveau code d'enrôlement. */
  oublierPoste(): void {
    this.acces = null;
    this.jetonMfa = null;
    this.maj((d) => { d.poste = null; d.session = null; d.cleCache = null; });
  }
}

export function estPosteRevoque(e: unknown): boolean {
  return e instanceof ErreurApi && e.code === 'poste_invalide';
}
