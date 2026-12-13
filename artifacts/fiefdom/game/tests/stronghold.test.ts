import { test } from 'node:test';
import assert from 'node:assert/strict';
import './_dom';
import { GameState } from '../src/game/state';
import { RATIONS, RATION_LEVELS, TAX_LEVELS, TAX_ORDER } from '../src/game/defs';

// Replit integration: Stronghold's ladder ends -- bribes and double rations.

const taxLine = (s: GameState) => s.popularityBreakdown().find(f => f.cat === 'taxes')!.value;

test('a bribe pays the peasants out of the treasury and buys goodwill', () => {
  const s = new GameState();
  s.population = 50;
  s.gold = 100;
  s.taxLevel = TAX_ORDER[0];
  assert.ok(TAX_LEVELS[s.taxLevel].gold < 0);
  assert.ok(taxLine(s) > TAX_LEVELS[0].popularity);
  s.tickEconomy(60);
  assert.ok(s.gold < 100 && s.gold >= 80, `paid about 15, left ${s.gold}`);
});

test('an empty treasury pays no bribe and buys nothing, and never goes negative', () => {
  const s = new GameState();
  s.population = 50;
  s.gold = 3;
  s.taxLevel = TAX_ORDER[0];
  s.tickEconomy(60);
  assert.equal(s.gold, 0);
  assert.equal(taxLine(s), 0);
});

test('double rations are the top of the ladder: most food, most goodwill', () => {
  assert.equal(RATION_LEVELS.at(-1), 'double');
  assert.ok(RATIONS.double.rate > RATIONS.extra.rate);
  assert.ok(RATIONS.double.popularity > RATIONS.extra.popularity);
});

test('the tax panel shows every level exactly once', () => {
  assert.deepEqual([...TAX_ORDER].sort(), TAX_LEVELS.map((_, i) => i));
});
