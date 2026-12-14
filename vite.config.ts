import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Static site build: the harness, integrated docs reader, standalone CLI bundle,
 * raw Markdown docs, and plain-HTML example pages.
 * Browsers cannot run .ts files, so everything is compiled into site-dist/ and only that folder is deployed.
 */
const here = import.meta.dirname;
const docsDir = resolve(here, 'docs');
const cliBundle = resolve(here, 'dist', 'datacalc.mjs');
const siteOutDir = resolve(here, 'site-dist');

function datacalcSiteAssets(): Plugin {
  return {
    name: 'datacalc-site-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0] ?? '';
        if (url === '/datacalc.mjs' && existsSync(cliBundle)) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.end(readFileSync(cliBundle));
          return;
        }
        if (url.startsWith('/docs/') && url.endsWith('.md')) {
          const name = url.slice('/docs/'.length);
          if (!name.includes('/') && !name.includes('..')) {
            const full = resolve(docsDir, name);
            if (existsSync(full)) {
              res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
              res.end(readFileSync(full));
              return;
            }
          }
        }
        next();
      });
    },
    closeBundle() {
      const outDocs = resolve(siteOutDir, 'docs');
      mkdirSync(outDocs, { recursive: true });
      for (const file of readdirSync(docsDir)) {
        if (file.endsWith('.md')) {
          copyFileSync(resolve(docsDir, file), resolve(outDocs, file));
        }
      }
      if (existsSync(cliBundle)) {
        copyFileSync(cliBundle, resolve(siteOutDir, 'datacalc.mjs'));
      }
    },
  };
}

export default defineConfig({
  // Relative asset URLs, so pages in subfolders (examples/) and any deploy prefix both work.
  base: './',
  plugins: [datacalcSiteAssets()],
  build: {
    outDir: 'site-dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(here, 'index.html'),
        docs: resolve(here, 'docs.html'),
        mortgage: resolve(here, 'examples/mortgage.html'),
        views: resolve(here, 'examples/views.html'),
        embed: resolve(here, 'examples/embed.html'),
      },
    },
  },
});
