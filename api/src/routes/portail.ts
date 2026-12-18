// Portail web d'administration : pages statiques (HTML/CSS/JS sans dépendance externe),
// servies avec une politique de sécurité stricte (aucun script tiers, aucun script en ligne).
import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DOSSIER = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'portail');

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

export async function routesPortail(app: FastifyInstance): Promise<void> {
  await app.register(fastifyStatic, {
    root: DOSSIER,
    prefix: '/portail/',
    index: false,
    setHeaders: (rep) => {
      rep.header('Content-Security-Policy', CSP);
      rep.header('Cache-Control', 'no-cache');
    },
  });
  app.get('/', { logLevel: 'warn' }, async (_req, rep) => {
    rep.header('Content-Security-Policy', CSP).header('Cache-Control', 'no-cache');
    return rep.sendFile('index.html');
  });
}
