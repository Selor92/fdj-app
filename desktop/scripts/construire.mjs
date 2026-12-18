// Compile le processus principal et les preloads (CommonJS, exigé par Electron en mode sandbox).
import { build } from 'esbuild';

const commun = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], sourcemap: false, logLevel: 'info' };
await Promise.all([
  build({ ...commun, entryPoints: ['src/main/index.ts'], outfile: 'dist/main.cjs' }),
  build({ ...commun, entryPoints: ['src/preload/console.ts'], outfile: 'dist/preload-console.cjs' }),
  build({ ...commun, entryPoints: ['src/preload/sortie.ts'], outfile: 'dist/preload-sortie.cjs' }),
]);
