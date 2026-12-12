import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * Static site build: the harness plus the plain-HTML example pages.
 * Browsers cannot run .ts files, so everything is compiled into site-dist/ and only that folder is deployed.
 */
const here = import.meta.dirname;

export default defineConfig({
  // Relative asset URLs, so pages in subfolders (examples/) and any deploy prefix both work.
  base: './',
  build: {
    outDir: 'site-dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(here, 'index.html'),
        mortgage: resolve(here, 'examples/mortgage.html'),
        views: resolve(here, 'examples/views.html'),
        embed: resolve(here, 'examples/embed.html'),
      },
    },
  },
});
