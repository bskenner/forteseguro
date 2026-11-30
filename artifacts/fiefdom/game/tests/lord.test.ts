import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lord, type LordBuilding, type LordWorld } from '../src/game/lord';
import type { Army } from '../src/game/army';

function worldOf(buildings: LordBuilding[]): LordWorld {
  const keep = { x: 10, z: 10 };
  return {
    buildings: () => buildings,
    build: () => false,
    muster: () => {
      const bar = buildings.find(b => b.name === 'barracks');
      return bar ? { x: bar.x + 1, z: bar.z + 4 } : null;
    },
    home: () => keep,
    target: () => null,
    garrisonPost: () => null,
    ringOpen: () => 0,
    gatesWanted: () => 1,
    towersWanted: () => 4,
    siegePoint: () => null,
    gateThreatened: () => false,
    setGate: () => {},
    notify: () => {},
    fortune: () => 1,
  };
}

test('status reports a barracks as soon as the world has one, including after a load', () => {
  const buildings: LordBuilding[] = [
    { name: 'keep', x: 10, z: 10, staff: 0 },
  ];
  const lord = new Lord({ of: () => [] } as unknown as Army, worldOf(buildings));
  assert.equal(lord.status().barracks, 'none');

  // A save restore adds the barracks without running update().
  buildings.push({ name: 'barracks', x: 14, z: 14, staff: 0 });
  assert.equal(lord.status().barracks, 'none', 'stale until syncBarracks');
  const at = lord.syncBarracks();
  assert.deepEqual(at, { x: 15, z: 18 });
  assert.equal(lord.status().barracks, 'standing');
});

test('syncBarracks clears the flag when the barracks is gone', () => {
  const buildings: LordBuilding[] = [
    { name: 'keep', x: 10, z: 10, staff: 0 },
    { name: 'barracks', x: 14, z: 14, staff: 0 },
  ];
  const lord = new Lord({ of: () => [] } as unknown as Army, worldOf(buildings));
  lord.syncBarracks();
  assert.equal(lord.status().barracks, 'standing');
  buildings.pop();
  lord.syncBarracks();
  assert.equal(lord.status().barracks, 'none');
});
