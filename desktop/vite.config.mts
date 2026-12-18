// Pages de l'interface (console et sortie), chargées en fichiers locaux par Electron.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome140',
    rollupOptions: {
      input: {
        console: resolve(import.meta.dirname, 'src/renderer/console.html'),
        sortie: resolve(import.meta.dirname, 'src/renderer/sortie.html'),
      },
    },
  },
});
