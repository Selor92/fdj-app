// Protocole fdj-media://m/<id> : sert les médias du cache en les déchiffrant à la volée,
// avec prise en charge des plages (Range) pour que les vidéos puissent avancer/reculer.
import { protocol } from 'electron';
import { Readable } from 'node:stream';
import type { CacheMedias } from './cache.js';
import { lirePortion } from './chiffrement.js';
import { lirePlage } from './protocole-plage.js';

export const SCHEMA = 'fdj-media';

export function urlMedia(id: string): string {
  return `${SCHEMA}://m/${encodeURIComponent(id)}`;
}

/** À appeler avant app.ready. */
export function declarerSchema(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEMA, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
  ]);
}

export function brancherProtocole(cache: () => CacheMedias | null): void {
  protocol.handle(SCHEMA, async (req) => {
    const url = new URL(req.url);
    const id = decodeURIComponent(url.pathname.replace(/^\//, ''));
    const c = cache();
    const f = c?.trouver(id);
    if (!c || !f) return new Response('Média absent du cache', { status: 404 });
    const plage = lirePlage(req.headers.get('range'), f.taille);
    if (plage === 'invalide') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${f.taille}` } });
    const { debut, fin } = plage ?? { debut: 0, fin: f.taille - 1 };
    const flux = await lirePortion(f.chemin, c.cleChiffrement, debut, fin);
    const entetes: Record<string, string> = {
      'Content-Type': f.media.mime,
      'Content-Length': String(fin - debut + 1),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    };
    if (plage) entetes['Content-Range'] = `bytes ${debut}-${fin}/${f.taille}`;
    return new Response(Readable.toWeb(flux) as ReadableStream, { status: plage ? 206 : 200, headers: entetes });
  });
}
