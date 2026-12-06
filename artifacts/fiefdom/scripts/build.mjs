// Replit integration, AGPL-3.0-only. The game itself is imported unchanged
// except for URL prefixes and source/help links documented in IMPORT.md.
import { mkdir, access, cp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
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

// Replit integration: one content hash over the whole game asset tree, handed
// to the client as __ASSET_VERSION__ and appended to every asset URL as ?v=.
// The server caches versioned asset URLs for good (see cacheControl in
// game/docker/server.mjs), so a reload -- which is how a save is loaded --
// hits the browser cache instead of revalidating ~60 files one round trip at
// a time; and a rebuilt asset changes the hash, so nothing stale survives.
async function hashTree(root) {
  const digest = createHash('sha256');
  const walk = async dir => {
    const items = (await readdir(dir, { withFileTypes: true }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of items) {
      const path = join(dir, item.name);
      if (item.isDirectory()) await walk(path);
      else digest.update(relative(root, path)).update('\0').update(await readFile(path));
    }
  };
  await walk(root);
  return digest.digest('hex').slice(0, 16);
}
process.env.FIEFDOM_ASSET_VERSION = await hashTree(`${cache}/public/assets`);
console.log(`[assets] version ${process.env.FIEFDOM_ASSET_VERSION}`);
run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json', '--noEmit']);
await build({ configFile: `${dir}vite.config.ts` });
await cp(`${dir}game/LICENSE`, `${dir}dist/public/LICENSE`);
{
  // The compatibility page states the running version, stamped in here.
  const pkg = JSON.parse(await readFile(`${dir}game/package.json`, 'utf8'));
  let build = process.env.FIEFDOM_BUILD_ID?.trim() || '';
  if (!build) {
    const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: workspace, encoding: 'utf8' });
    build = r.status === 0 ? r.stdout.trim() : 'dev';
  }
  const page = (await readFile(`${dir}docs/compatibilidade.html`, 'utf8'))
    .replaceAll('{{VERSION}}', pkg.version).replaceAll('{{BUILD}}', build || 'dev');
  await writeFile(`${dir}dist/public/compatibilidade.html`, page);
}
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
