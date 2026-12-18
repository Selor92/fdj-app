// Appels à l'API FDJ. Les jetons et le secret du poste ne quittent jamais le processus principal.
import { Readable } from 'node:stream';

export class ErreurApi extends Error {
  constructor(public readonly statut: number, public readonly code: string, message: string) {
    super(message);
  }
}

/** Serveur injoignable (pas de réseau, DNS, coupure) : on bascule en mode hors ligne. */
export class ErreurReseau extends Error {
  constructor() {
    super('Serveur injoignable. Vérifie la connexion internet du poste.');
  }
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function normaliserServeur(url: string): string {
  let u = url.trim();
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  const p = new URL(u);
  // HTTP seulement pour un serveur de développement local.
  if (p.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(p.hostname)) throw new Error('Le serveur doit être en HTTPS.');
  return p.origin;
}

export class ClientApi {
  constructor(private readonly fetcher: Fetch, private readonly serveur: () => string, private readonly agent: string) {}

  private async appel(methode: string, chemin: string, corps?: unknown, jeton?: string): Promise<Response> {
    const entetes: Record<string, string> = { 'user-agent': this.agent };
    if (corps !== undefined) entetes['content-type'] = 'application/json';
    if (jeton) entetes.authorization = `Bearer ${jeton}`;
    let r: Response;
    try {
      r = await this.fetcher(`${this.serveur()}${chemin}`, {
        method: methode,
        headers: entetes,
        body: corps === undefined ? undefined : JSON.stringify(corps),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new ErreurReseau();
    }
    if (!r.ok) {
      // 502/503/504 : le proxy répond mais l'API ne suit pas, on traite comme hors ligne.
      if (r.status >= 502 && r.status <= 504) throw new ErreurReseau();
      let d: { erreur?: string; message?: string } = {};
      try { d = (await r.json()) as typeof d; } catch { /* pas de JSON */ }
      throw new ErreurApi(r.status, d.erreur ?? 'erreur', d.message ?? `Erreur ${r.status}`);
    }
    return r;
  }

  async json<T>(methode: string, chemin: string, corps?: unknown, jeton?: string): Promise<T> {
    const r = await this.appel(methode, chemin, corps, jeton);
    return (await r.json()) as T;
  }

  /** Envoi d'un fichier en flux (médiathèque des Admins). */
  async envoyer<T>(chemin: string, corps: Readable, mime: string, jeton: string, signal?: AbortSignal): Promise<T> {
    let r: Response;
    try {
      r = await this.fetcher(`${this.serveur()}${chemin}`, {
        method: 'POST',
        // Pas de Content-Length : Chromium le refuse sur un corps en flux (envoi par morceaux).
        headers: { authorization: `Bearer ${jeton}`, 'content-type': mime, 'user-agent': this.agent },
        body: Readable.toWeb(corps) as ReadableStream,
        duplex: 'half',
        signal,
      } as RequestInit);
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new ErreurReseau();
    }
    if (!r.ok) {
      let d: { erreur?: string; message?: string } = {};
      try { d = (await r.json()) as typeof d; } catch { /* pas de JSON */ }
      throw new ErreurApi(r.status, d.erreur ?? 'erreur', d.message ?? `Erreur ${r.status}`);
    }
    return (await r.json()) as T;
  }

  /** Téléchargement en flux (fichiers médias). */
  async flux(chemin: string, jeton: string): Promise<Readable> {
    let r: Response;
    try {
      r = await this.fetcher(`${this.serveur()}${chemin}`, { headers: { authorization: `Bearer ${jeton}`, 'user-agent': this.agent } });
    } catch {
      throw new ErreurReseau();
    }
    if (!r.ok || !r.body) throw new ErreurApi(r.status, 'telechargement', `Téléchargement impossible (${r.status}).`);
    return Readable.fromWeb(r.body as never);
  }
}
