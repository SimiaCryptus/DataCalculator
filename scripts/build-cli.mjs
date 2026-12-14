#!/usr/bin/env node
/**
 * Bundle the standalone, zero-dependency Node.js CLI (`dist/datacalc.mjs`).
 *
 * Uses Vite's built-in Rollup/esbuild pipeline (no extra dependencies).
 * The output is a single executable ES module that works both:
 *   - as a CLI:    node datacalc.mjs check model.datacalc
 *   - as a module: import { load, Workbook } from './datacalc.mjs'
 */
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist');
const outFile = path.join(outDir, 'datacalc.mjs');

const nodeExternals = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => (m.startsWith('node:') ? m : `node:${m}`)),
]);

mkdirSync(outDir, { recursive: true });

await build({
  root,
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: false,
    target: 'node18',
    minify: false,
    sourcemap: false,
    lib: {
      entry: path.join(root, 'src/bin/datacalc.ts'),
      formats: ['es'],
      fileName: () => 'datacalc.mjs',
    },
    rollupOptions: {
      external: (id) => nodeExternals.has(id),
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});

const body = readFileSync(outFile, 'utf8').replace(/^#!.*\r?\n/, '');
const banner = [
  '#!/usr/bin/env node',
  '// DataCalculator Standalone Node.js CLI & Library — single-file zero-dependency bundle.',
  '// Download: https://calc.cognotik.com/datacalc.mjs',
  '// Usage:    node datacalc.mjs --help',
  '// Library:  import { load, Workbook } from "./datacalc.mjs";',
  '',
].join('\n');

writeFileSync(outFile, `${banner}${body}`, 'utf8');
chmodSync(outFile, 0o755);

const kb = (statSync(outFile).size / 1024).toFixed(1);
console.log(`Built dist/datacalc.mjs (${kb} KB)`);
