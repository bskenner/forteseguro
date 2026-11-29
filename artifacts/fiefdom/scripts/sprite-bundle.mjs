// Lossless distribution-only atlas: original art, scale and frame metadata stay unchanged.
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

export async function bundleSprites(directory) {
  const buildings = JSON.parse(await readFile(join(directory, 'buildings.json'), 'utf8'));
  const units = JSON.parse(await readFile(join(directory, 'units.json'), 'utf8'));
  const entries = [
    ...buildings.map(m => ({ ...m, file: `${m.name}_${m.rotation}.png` })),
    ...units.sprites.map(m => ({ ...m, file: `${m.name}.png` })),
  ].sort((a, b) => b.height - a.height);
  // v3: same pixels, smaller file (see the png() options below). The seed is
  // part of the hash, so a cached v2 page is rebuilt rather than reused.
  const digest = createHash('sha256').update('lossless-atlas-v3');
  digest.update(JSON.stringify([buildings, units]));
  for (const file of [...new Set(entries.map(e => e.file))].sort()) {
    const bytes = await readFile(join(directory, file));
    digest.update(file).update(bytes);
  }
  const hash = digest.digest('hex').slice(0, 20);
  try {
    const cached = JSON.parse(await readFile(join(directory, 'packed.json'), 'utf8'));
    if (cached.version === 2 && cached.hash === hash) {
      for (const file of cached.pages) await readFile(join(directory, file));
      console.log(`[sprites] reused ${cached.pages.length} prebuilt atlas page(s)`);
      return cached;
    }
  } catch { /* Regenerate a missing or outdated build cache. */ }
  // Match packFrames' shelf placement exactly, including its two-pixel border.
  let x = 2, y = 2, shelf = 0, usedW = 0, page = 0;
  const heights = [], layers = [[]];
  for (const e of entries) {
    const w = e.width + 2, h = e.height + 2;
    if (x + w > 8192) { x = 2; y += shelf; shelf = 0; }
    if (y + Math.max(shelf, h) + 2 > 8192 && y > 2) {
      heights[page] = y + shelf + 2;
      layers[++page] = [];
      x = 2; y = 2; shelf = 0;
    }
    layers[page].push({ input: join(directory, e.file), left: x, top: y });
    x += w; usedW = Math.max(usedW, x); shelf = Math.max(shelf, h);
  }
  heights[page] = y + shelf + 2;
  const quad = n => Math.ceil(Math.max(1, n) / 4) * 4;
  const width = Math.min(8192, quad(usedW + 2));
  const height = Math.min(8192, quad(Math.max(...heights)));
  sharp.cache(false);
  const pages = [];
  for (let p = 0; p < layers.length; p++) {
    const file = `packed-${hash}-${p}.png`;
    await sharp({ create: { width, height, channels: 4, background: '#00000000' } })
      // Replit integration: maximum lossless compression. This page is the
      // biggest download in the game (~65 MB at level 3); level 9 with
      // adaptive filtering brings it to ~50 MB for ~30 s more, once, at build
      // time (the page is cached in generated-artifacts and reused after).
      .composite(layers[p]).png({ compressionLevel: 9, adaptiveFiltering: true })
      .toFile(join(directory, file));
    pages.push(file);
  }
  const manifest = { version: 2, hash, width, height, count: entries.length, pages };
  await writeFile(join(directory, 'packed.json'), JSON.stringify(manifest));
  // This is an ignored build cache, never user data.
  for (const old of await readdir(directory)) {
    if (/^packed-[a-f0-9]{20}(?:-\d+\.png|\.bin)$/.test(old) && !pages.includes(old)) {
      await rm(join(directory, old));
    }
  }
  console.log(`[sprites] ${entries.length} sprites prebuilt into ${pages.length} lossless atlas page(s)`);
  return manifest;
}
