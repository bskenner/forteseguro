import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldFetchAnim, animPathsFromDirListing } from '../src/engine/unitAnims';

test('a stamped manifest is the only set of anim files that are fetched', () => {
  const available = ['0ad/spearman.anim.bin', '0ad/lord.anim.bin'];
  assert.equal(shouldFetchAnim(available, '0ad/spearman.anim.bin'), true);
  assert.equal(shouldFetchAnim(available, 'spearman.anim.bin'), false);
  assert.equal(shouldFetchAnim(available, '0ad/missing.anim.bin'), false);
  assert.equal(shouldFetchAnim([], 'spearman.anim.bin'), false);
});

test('with no manifest, the loader still probes (developer trees with Mixamo)', () => {
  assert.equal(shouldFetchAnim(undefined, 'spearman.anim.bin'), true);
  assert.equal(shouldFetchAnim(undefined, '0ad/spearman.anim.bin'), true);
});

test('directory listings become a sorted manifest, Mixamo and 0 A.D. apart', () => {
  assert.deepEqual(animPathsFromDirListing(
    ['spearman.json', 'spearman.bin', 'units.json', '0ad', 'lord.anim.bin'],
    ['spearman.anim.bin', 'readme.txt', 'lord.anim.bin'],
  ), ['0ad/lord.anim.bin', '0ad/spearman.anim.bin', 'lord.anim.bin']);
  assert.deepEqual(animPathsFromDirListing(['units.json'], []), []);
});
