import { test } from 'node:test';
import assert from 'node:assert/strict';
import './_dom';
import { GameState, NOTICE_LIFE_MS } from '../src/game/state';

// Replit integration: notices are deduplicated against everything on screen
// and live in REAL time, so a stalled or paused game clock cannot pin them.

test('an identical notice on screen is counted, not stacked, and not re-announced', () => {
  const s = new GameState();
  let sounds = 0;
  s.onNotice = () => { sounds++; };
  s.notices.length = 0;
  s.notify('Not enough wood', 'warn');
  s.notify('Something else', 'info');
  s.notify('Not enough wood', 'warn');
  s.notify('Not enough wood', 'warn');
  const wood = s.notices.filter(n => n.text === 'Not enough wood');
  assert.equal(wood.length, 1);
  assert.equal(wood[0].count, 3);
  // The repeat moves to the bottom, where the newest notice is read.
  assert.equal(s.notices[s.notices.length - 1].text, 'Not enough wood');
  assert.equal(sounds, 2);
});

test('notices expire by real time even when the game clock does not move', () => {
  const s = new GameState();
  s.notices.length = 0;
  s.notify('Game loaded', 'info');
  const n = s.notices[s.notices.length - 1];
  assert.ok(typeof n.shownAt === 'number');
  // Pretend it went up long ago in real time; elapsed has not changed at all.
  n.shownAt -= NOTICE_LIFE_MS.info + 1;
  n.firstAt = n.shownAt;
  s.notify('Game loaded', 'info');
  // Expired, so this is a fresh notice rather than a refresh of the old one.
  assert.equal(s.notices.filter(x => x.text === 'Game loaded').length, 2);
});
