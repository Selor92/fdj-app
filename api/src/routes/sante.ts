import type { FastifyInstance } from 'fastify';

export async function routesSante(app: FastifyInstance): Promise<void> {
  const ctx = app.ctx;
  // Utilisé par Docker et par la supervision : réponse courte, sans authentification.
  app.get('/sante', { logLevel: 'warn', config: { rateLimit: false } }, async (_req, rep) => {
    rep.type('text/plain');
    return 'ok';
  });

  app.get('/sante/detail', async (_req, rep) => {
    let base: 'ok' | 'erreur' = 'ok';
    try {
      await ctx.pool.query('SELECT 1');
    } catch {
      base = 'erreur';
    }
    const stockage = await ctx.stockage.etat();
    if (base !== 'ok') rep.code(503);
    return { base, stockage };
  });
}
