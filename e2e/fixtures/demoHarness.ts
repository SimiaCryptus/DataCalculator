import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  createDemoHarness,
  demoClick,
  demoSelect,
  demoType,
  installDemoCursor,
  startStaticServer,
} from '@cognotik/e2e-demo-kit';

export { demoClick, demoSelect, demoType, installDemoCursor };

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const SITE_DIST_DIR = path.join(REPO_ROOT, 'site-dist');
const TOKENS_CSS_PATH = path.join(REPO_ROOT, 'harness', 'themes.css');

export const harness = createDemoHarness({
  projectName: 'DataCalculator',
  brandLabel: 'DataCalculator · Typed Reactive Workbook',
  repoRoot: REPO_ROOT,
  repoUrl: 'https://github.com/SimiaCryptus/DataCalculator',
  installCmd: 'npm install && npm run build:site',
  tokensCssPath: TOKENS_CSS_PATH,
  startServer: async () => {
    const indexHtml = path.join(SITE_DIST_DIR, 'index.html');
    if (!existsSync(indexHtml)) {
      throw new Error(
        `Built site not found at ${indexHtml}. Run "npm run build:site" in tools/DataCalculator first.`,
      );
    }
    return startStaticServer({
      rootDir: SITE_DIST_DIR,
      mimeTypes: {
        '.webmanifest': 'application/manifest+json; charset=utf-8',
        '.md': 'text/markdown; charset=utf-8',
        '.mjs': 'application/javascript; charset=utf-8',
      },
    });
  },
});

export const {
  DEMO_ROOT,
  SERIES_DIR,
  defineEpisode,
  showIntroSplash,
  showOutroSplash,
  buildSeriesIndex,
} = harness;
