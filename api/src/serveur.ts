import { construireApp } from './app.js';
import { preparerContexte } from './demarrage.js';

const ctx = await preparerContexte();
const app = await construireApp(ctx);
if ((await ctx.stockage.etat()) === 'non_configure') app.log.warn('Stockage S3 non configuré (S3_CLE_ID ou fichier secret manquant).');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    app.log.info(`${signal} reçu, arrêt propre.`);
    await app.close();
    await ctx.pool.end();
    process.exit(0);
  });
}

await app.listen({ host: '0.0.0.0', port: ctx.config.port });
