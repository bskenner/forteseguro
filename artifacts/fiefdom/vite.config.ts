import { defineConfig } from 'vite';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveBuildId } from './game/src/game/buildId';
import { animPathsFromDirListing } from './game/src/engine/unitAnims';

const root = fileURLToPath(new URL('./game/', import.meta.url));
const repo = fileURLToPath(new URL('../../', import.meta.url));
const publicDir = fileURLToPath(new URL('../../generated-artifacts/fiefdom/public/', import.meta.url));
const pkg = JSON.parse(readFileSync(new URL('./game/package.json', import.meta.url), 'utf8'));

function gitShortSha(): string | null {
  try {
    return execSync('git rev-parse --short HEAD', {
      cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

const buildId = resolveBuildId({
  env: process.env.FIEFDOM_BUILD_ID,
  gitShort: gitShortSha(),
  fallback: 'dev',
});

function shippedUnitAnims(): string[] {
  const units = join(publicDir, 'assets/units');
  if (!existsSync(units)) return [];
  const zero = join(units, '0ad');
  return animPathsFromDirListing(
    readdirSync(units),
    existsSync(zero) ? readdirSync(zero) : [],
  );
}

export default defineConfig({
  root,
  base: process.env.BASE_PATH || '/fiefdom/',
  publicDir,
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
    __SPRITE_BUNDLE__: 'true',
    // Content hash of the asset tree, set by scripts/build.mjs; the build id
    // above is the source commit and would not change when only an asset did.
    __ASSET_VERSION__: JSON.stringify(process.env.FIEFDOM_ASSET_VERSION || ''),
    __VERSION__: JSON.stringify(pkg.version),
    // Animation files actually present in this asset tree. The unit loader
    // only fetches these, so a packed build that has no Mixamo motion does
    // not 404 sixteen times on every load.
    __UNIT_ANIMS__: JSON.stringify(shippedUnitAnims()),
  },
  build: {
    outDir: fileURLToPath(new URL('./dist/public/', import.meta.url)),
    emptyOutDir: true,
  },
  server: { host: '0.0.0.0', allowedHosts: true },
});
