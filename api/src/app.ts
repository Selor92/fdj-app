import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { Contexte } from './contexte.js';
import { ErreurApi } from './erreurs.js';
import { routesSante } from './routes/sante.js';
import { routesAuth } from './routes/auth.js';
import { routesMoi } from './routes/moi.js';
import { routesComptes } from './routes/comptes.js';
import { routesPostes } from './routes/postes.js';
import { routesAudit } from './routes/audit.js';
import { routesPortail } from './routes/portail.js';
import { routesMedias } from './routes/medias.js';
import { routesCompositions } from './routes/compositions.js';
import { routesVersions } from './routes/versions.js';
import { routesSequences } from './routes/sequences.js';

export async function construireApp(ctx: Contexte, options: { journal?: boolean; limiteRequetes?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    // L'API n'est joignable que par Caddy (réseau Docker interne) : on lit l'IP réelle dans X-Forwarded-For.
    trustProxy: true,
    bodyLimit: 1024 * 1024,
    logger: options.journal === false ? false : {
      level: process.env.NIVEAU_JOURNAL ?? 'info',
      // Jamais de mots de passe, codes ou jetons dans les journaux.
      redact: ['req.headers.authorization', 'req.headers.cookie'],
    },
  });
  app.decorate('ctx', ctx);

  // Limite de débit par IP (plus stricte sur les routes de connexion). Désactivable pour les tests.
  if (options.limiteRequetes !== false) await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  app.setErrorHandler((err, req, rep) => {
    if (err instanceof ZodError) {
      return rep.code(400).send({ erreur: 'requete_invalide', message: 'Données invalides.', details: err.issues.map((i) => ({ champ: i.path.join('.'), message: i.message })) });
    }
    if (err instanceof ErreurApi) return rep.code(err.statut).send({ erreur: err.code, message: err.message });
    const statut = (err as { statusCode?: number }).statusCode;
    if (statut === 429) return rep.code(429).send({ erreur: 'trop_de_requetes', message: 'Trop de tentatives, réessaie dans une minute.' });
    if (statut && statut >= 400 && statut < 500) return rep.code(statut).send({ erreur: 'requete_invalide', message: (err as Error).message });
    req.log.error(err);
    return rep.code(500).send({ erreur: 'erreur_interne', message: 'Erreur interne.' });
  });
  app.setNotFoundHandler((_req, rep) => rep.code(404).send({ erreur: 'introuvable', message: 'Route inconnue.' }));

  await app.register(routesSante);
  await app.register(routesAuth);
  await app.register(routesMoi);
  await app.register(routesComptes);
  await app.register(routesPostes);
  await app.register(routesAudit);
  await app.register(routesMedias);
  await app.register(routesCompositions);
  await app.register(routesVersions);
  await app.register(routesSequences);
  await app.register(routesPortail);
  return app;
}
