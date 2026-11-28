// Replit integration, AGPL-3.0-only. The game itself is imported unchanged
// except for URL prefixes and source/help links documented in IMPORT.md.
import { mkdir, access, cp, writeFile, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { build } from 'vite';
import { bundleSprites } from './sprite-bundle.mjs';

const dir = fileURLToPath(new URL('../', import.meta.url));
const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const cache = `${workspace}generated-artifacts/fiefdom`;
const revision = '8bb66ceeb5a8ec1f77ec899130090061c25078b3';
const run = (command, args, cwd = dir) => {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
};

await mkdir(cache, { recursive: true });
let cached = false;
try {
  cached = (await readFile(`${cache}/revision`, 'utf8')).trim() === revision;
  await access(`${cache}/public/assets/tiles/tiles.json`);
} catch { cached = false; }
if (!cached) {
  // Only a reproducible build cache, not persistent application data.
  // No service, credentials, Docker or Blender are required.
  const archive = `${cache}/upstream.tar.gz`;
  run('curl', ['--fail', '--location', '--retry', '2', '--output', archive,
    `https://codeload.github.com/halvar20000/fiefdom/tar.gz/${revision}`]);
  const unpack = `${cache}/unpack`;
  await mkdir(unpack, { recursive: true });
  run('tar', ['-xzf', archive, '-C', unpack]);
  const upstream = `${unpack}/fiefdom-${revision}`;
  await rm(`${cache}/public`, { recursive: true, force: true });
  await cp(`${upstream}/public`, `${cache}/public`, { recursive: true });
  await cp(`${upstream}/icon.png`, `${cache}/public/icon.png`);
  await writeFile(`${cache}/revision`, `${revision}\n`);
  await rm(unpack, { recursive: true, force: true });
  await rm(archive, { force: true });
}
await bundleSprites(`${cache}/public/assets/sprites`);
run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json', '--noEmit']);
await build({ configFile: `${dir}vite.config.ts` });
await cp(`${dir}game/LICENSE`, `${dir}dist/public/LICENSE`);
await cp(`${dir}docs/compatibilidade.html`, `${dir}dist/public/compatibilidade.html`);
// Network users can retrieve the exact modified source (AGPL section 13).
// Original art sources/tools and provenance are included; binary asset cache
// is reproducible from the pinned revision above.
run('tar', ['-czf', `${dir}dist/public/source.tar.gz`,
  '--exclude=node_modules', '--exclude=game/tests/.build',
  'artifacts/fiefdom/game', 'artifacts/fiefdom/scripts',
  'artifacts/fiefdom/docs', 'artifacts/fiefdom/IMPORT.md',
  'artifacts/fiefdom/package.json', 'artifacts/fiefdom/tsconfig.json',
  'artifacts/fiefdom/vite.config.ts', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'package.json'], workspace);
