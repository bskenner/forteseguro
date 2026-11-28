import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { bundleSprites } from './sprite-bundle.mjs';

test('prebuilt atlas preserves placement, pixels and deterministic content identity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fiefdom-atlas-'));
  try {
    await writeFile(join(directory, 'buildings.json'), JSON.stringify([
      { name: 'keep', rotation: 0, width: 3, height: 4 },
    ]));
    await writeFile(join(directory, 'units.json'), JSON.stringify({
      sprites: [{ name: 'ox_walk_3_7', width: 2, height: 2 }],
    }));
    for (const [file, width, height, colour] of [
      ['keep_0.png', 3, 4, '#fe0000'],
      ['ox_walk_3_7.png', 2, 2, '#00fd00'],
    ]) {
      await sharp({ create: { width, height, channels: 4, background: colour } })
        .png().toFile(join(directory, file));
    }
    const manifest = await bundleSprites(directory);
    assert.equal(manifest.count, 2);
    assert.deepEqual([manifest.width, manifest.height], [16, 12]);
    const atlas = join(directory, manifest.pages[0]);
    for (const [file, left, top, width, height] of [
      ['keep_0.png', 2, 2, 3, 4],
      ['ox_walk_3_7.png', 7, 2, 2, 2],
    ]) {
      const region = await sharp(atlas).extract({ left, top, width, height }).raw().toBuffer();
      assert.deepEqual(region, await sharp(join(directory, file)).raw().toBuffer());
    }
    const cached = await bundleSprites(directory);
    assert.equal(cached.hash, manifest.hash);
    assert.deepEqual(await readFile(atlas), await readFile(join(directory, cached.pages[0])));
    await sharp({ create: { width: 2, height: 2, channels: 4, background: '#0000fc' } })
      .png().toFile(join(directory, 'ox_walk_3_7.png'));
    assert.notEqual((await bundleSprites(directory)).hash, manifest.hash);
    await rm(join(directory, 'ox_walk_3_7.png'));
    await assert.rejects(bundleSprites(directory));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
