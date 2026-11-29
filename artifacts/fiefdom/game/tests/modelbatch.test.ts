import { test } from 'node:test';
import assert from 'node:assert/strict';
import './_dom';
import * as THREE from 'three';
import { ModelBatch, type ModelLibrary } from '../src/engine/models';

// Replit integration: per-instance culling and change-aware uploads.

const lib = () => ({
  entries: new Map([['tree', {
    geometry: new THREE.BoxGeometry(1, 2, 1).translate(0.5, 1, -0.5),
    materials: [new THREE.MeshBasicMaterial()],
    footprint: [1, 1] as [number, number],
  }]]),
}) as unknown as ModelLibrary;

const mesh = (b: ModelBatch) => b.group.children[0] as THREE.InstancedMesh;

/** A 20x20 view square at the origin, seen from straight above (no slide). */
const view = (x0: number) => ({
  corners: [[x0, 0], [x0 + 20, 0], [x0 + 20, 20], [x0, 20]] as [number, number][],
  slideX: 0, slideZ: 0, groundTop: 0,
});

test('only instances near the view are drawn, and all of them come back', () => {
  const b = new ModelBatch(lib());
  for (let x = 0; x < 200; x += 2) b.add('tree', x, 0, 10);
  b.flush();
  assert.equal(mesh(b).count, 100);
  b.cull(view(0));
  const near = mesh(b).count;
  assert.ok(near >= 10 && near < 20, `drew ${near}`);
  // Nothing inside the view is ever dropped.
  const xs: number[] = [];
  const m = new THREE.Matrix4();
  for (let i = 0; i < mesh(b).count; i++) { mesh(b).getMatrixAt(i, m); xs.push(m.elements[12]); }
  for (let x = 0; x <= 20; x += 2) assert.ok(xs.includes(x), `tree at ${x} missing`);
  b.cull(null);
  assert.equal(mesh(b).count, 100);
});

test('an unchanged rebuild is not a change', () => {
  const b = new ModelBatch(lib());
  b.add('tree', 1, 0, 1); b.add('tree', 5, 0, 5); b.flush();
  const v = b.version;
  b.clear(); b.add('tree', 1, 0, 1); b.add('tree', 5, 0, 5); b.flush();
  assert.equal(b.version, v);
  b.clear(); b.add('tree', 1, 0, 1); b.flush();
  assert.equal(b.version, v + 1);
  assert.equal(mesh(b).count, 1);
});

test('growing past the first buffer keeps every instance', () => {
  const b = new ModelBatch(lib());
  for (let i = 0; i < 100; i++) b.add('tree', i, 0, 0);
  b.flush();
  assert.equal(mesh(b).count, 100);
  const m = new THREE.Matrix4();
  mesh(b).getMatrixAt(99, m);
  assert.equal(m.elements[12], 99);
});
