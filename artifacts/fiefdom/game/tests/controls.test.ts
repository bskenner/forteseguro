import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decideRightClick, decideEscape, DRAG_SLOP, type RightClickState,
} from '../src/game/controls';

const idle: RightClickState = {
  dragged: false,
  placingRally: false,
  placingPatrol: false,
  placingBuilding: false,
  demolishing: false,
  troopsSelected: false,
  hasSelection: false,
};

test('right-click cancels placement, including when troops are also selected', () => {
  assert.equal(decideRightClick({ ...idle, placingBuilding: true }), 'cancel-placement');
  assert.equal(
    decideRightClick({ ...idle, placingBuilding: true, troopsSelected: true, hasSelection: true }),
    'cancel-placement',
  );
});

test('right-click cancels rally, patrol and the wrecking tool before anything else', () => {
  assert.equal(decideRightClick({ ...idle, placingRally: true }), 'cancel-rally');
  assert.equal(decideRightClick({ ...idle, placingPatrol: true, troopsSelected: true }), 'cancel-patrol');
  assert.equal(decideRightClick({ ...idle, demolishing: true }), 'cancel-demolish');
});

test('right-click with troops selected and no tool in hand is an RTS order, not a deselect', () => {
  assert.equal(
    decideRightClick({ ...idle, troopsSelected: true, hasSelection: true }),
    'order',
  );
});

test('right-click deselects a leftover selection when there is no troop order to issue', () => {
  assert.equal(decideRightClick({ ...idle, hasSelection: true }), 'deselect');
});

test('a right-drag is ignored so the camera can pan without cancelling or ordering', () => {
  assert.equal(decideRightClick({ ...idle, dragged: true, placingBuilding: true }), 'ignore');
  assert.equal(decideRightClick({ ...idle, dragged: true, troopsSelected: true }), 'ignore');
  assert.equal(DRAG_SLOP, 3);
});

test('a bare right-click with nothing in hand is a no-op', () => {
  assert.equal(decideRightClick(idle), 'noop');
});

test('Esc backs out of the tool, then clears a selection, then pauses', () => {
  assert.equal(decideEscape({ ...idle, placingBuilding: true }), 'cancel-placement');
  assert.equal(decideEscape({ ...idle, placingRally: true }), 'cancel-rally');
  assert.equal(decideEscape({ ...idle, placingPatrol: true }), 'cancel-patrol');
  assert.equal(decideEscape({ ...idle, demolishing: true }), 'cancel-demolish');
  assert.equal(decideEscape({ ...idle, troopsSelected: true, hasSelection: true }), 'deselect');
  assert.equal(decideEscape({ ...idle, hasSelection: true }), 'deselect');
  assert.equal(decideEscape(idle), 'pause');
});
