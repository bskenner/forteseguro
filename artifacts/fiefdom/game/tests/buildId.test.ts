import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveBuildId } from '../src/game/buildId';

test('an explicit env id wins, even over a git sha', () => {
  assert.equal(resolveBuildId({ env: '  ship-123  ', gitShort: 'abcdef1', fallback: 'dev' }), 'ship-123');
});

test('a git short sha is used when the env is empty', () => {
  assert.equal(resolveBuildId({ env: '', gitShort: '871f8d0', fallback: 'dev' }), '871f8d0');
  assert.equal(resolveBuildId({ env: undefined, gitShort: '871f8d0581a7', fallback: 'dev' }), '871f8d0581a7');
  assert.equal(resolveBuildId({ gitShort: '871f8d0581a78172b1be967a16edad0f84d4e8e3' }), '871f8d0581a7');
});

test('a missing or non-sha git value falls back', () => {
  assert.equal(resolveBuildId({ gitShort: null, fallback: 'dev' }), 'dev');
  assert.equal(resolveBuildId({ gitShort: '', fallback: 'dev' }), 'dev');
  assert.equal(resolveBuildId({ gitShort: 'not a sha', fallback: 'dev' }), 'dev');
  assert.equal(resolveBuildId({ gitShort: '../oops', fallback: 'dev' }), 'dev');
  assert.equal(resolveBuildId({}), 'dev');
});
