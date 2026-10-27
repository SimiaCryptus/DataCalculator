#!/usr/bin/env node
/**
 * Dependency preflight: every dependency in package.json must be installed and recorded in
 * package-lock.json. Catches the "lockfile predates a new devDependency" case, where an install
 * from the lockfile leaves a package (e.g. jsdom) out and Vitest fails with confusing errors.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const lockPath = path.join(root, 'package-lock.json');
const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : undefined;

const deps = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) });
const missing = deps.filter((d) => !existsSync(path.join(root, 'node_modules', d, 'package.json')));
const unlocked = lock ? deps.filter((d) => !lock.packages?.[`node_modules/${d}`]) : [];

if (missing.length === 0 && unlocked.length === 0) {
  console.log(`preflight: ${deps.length} dependencies installed and locked`);
  process.exit(0);
}
if (unlocked.length) {
  console.error(`preflight: package-lock.json is out of date; not recorded: ${unlocked.join(', ')}`);
}
if (missing.length) {
  console.error(`preflight: not installed: ${missing.join(', ')}`);
}
console.error('preflight: run `npm install` (and commit the updated package-lock.json)');
process.exit(1);
