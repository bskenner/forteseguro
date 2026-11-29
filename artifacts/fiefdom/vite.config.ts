import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./game/', import.meta.url));
const pkg = JSON.parse(readFileSync(new URL('./game/package.json', import.meta.url), 'utf8'));
export default defineConfig({
  root,
  base: process.env.BASE_PATH || '/fiefdom/',
  publicDir: fileURLToPath(new URL('../../generated-artifacts/fiefdom/public/', import.meta.url)),
  define: {
    __BUILD_ID__: JSON.stringify('8bb66ce-replit-packed-sprites'),
    __SPRITE_BUNDLE__: 'true',
    // Content hash of the asset tree, set by scripts/build.mjs; the build id
    // above is a fixed label and would never bust a cached asset.
    __ASSET_VERSION__: JSON.stringify(process.env.FIEFDOM_ASSET_VERSION || ''),
    __VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    outDir: fileURLToPath(new URL('./dist/public/', import.meta.url)),
    emptyOutDir: true,
  },
  server: { host: '0.0.0.0', allowedHosts: true },
});
