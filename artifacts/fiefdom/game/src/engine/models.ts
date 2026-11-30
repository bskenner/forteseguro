import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ASSET_QUERY } from './assets';
import { fetchJson, fetchOptionalBytes } from './fetchRetry';

/**
 * The static world as real meshes.
 *
 * Every building, tree, pile and yard square is a glTF exported from the same
 * Blender builders that used to be rendered to sprites (tools/render/
 * export_glb.py). Here they are drawn as one InstancedMesh per model: a few
 * thousand wall segments are one draw call, and the depth buffer sorts them
 * against each other, the terrain and the unit sprites without any painter's
 * ordering at all.
 *
 * Materials are shared, not per model. The exporter bakes each procedural
 * material once as a tileable colour + normal pair over a 4x4-tile plane;
 * a model's glTF carries only material KEYS, and the geometry's UVs are in
 * map tiles, so one castle-stone texture dresses the keep, every wall and
 * every tower at the same texel density whatever their size.
 *
 * Conventions, matching the sprite anchor they replace:
 *  - A model's origin is the north-west corner of its footprint. It extends
 *    +X across and -Z down the footprint (Blender +Y became -Z on export), so
 *    a building on tile (x, z) with depth d is placed at (x, y, z + d).
 *  - A quarter turn is +90 degrees about +Y around the footprint's middle,
 *    which is exactly what rig.turn_object did to the sprite renders.
 */

export interface ModelEntry {
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
  footprint: [number, number];
}

export interface ModelManifest {
  [name: string]: { footprint: [number, number] };
}

interface MaterialSpec {
  name: string;
  roughness: number;
  col?: string;
  nrm?: string;
  span?: number;
  emissive?: [number, number, number];
  emissiveStrength?: number;
}

/**
 * Every static model, loaded once. Missing files are reported, not fatal: a
 * building with no model simply draws nothing, the way a missing sprite did.
 */
export class ModelLibrary {
  readonly entries = new Map<string, ModelEntry>();
  readonly materials = new Map<string, THREE.Material>();
  readonly missing: string[] = [];
  private fallback = new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.9 });

  static async load(base: string, anisotropy: number,
                    onProgress?: (done: number, total: number) => void): Promise<ModelLibrary> {
    const lib = new ModelLibrary();
    // Replit integration: every URL carries the asset version (?v=), so the
    // server can let the browser cache it for good -- see ASSET_QUERY.
    const [manifest, specs] = await Promise.all([
      fetchJson<ModelManifest>(`${base}/models.json${ASSET_QUERY}`),
      fetchJson<Record<string, MaterialSpec>>(`${base}/materials.json${ASSET_QUERY}`),
    ]);
    const textures = lib.buildMaterials(base, specs, anisotropy);

    const names = Object.keys(manifest);
    const loader = new GLTFLoader();
    let done = 0;
    // A dozen at a time. Six was right for HTTP/1.1, where the browser queues
    // past six per host anyway; the published app is served over HTTP/2 and
    // every request pays ~0.5-1.5 s of latency before its first byte, so six
    // in flight left the link idle most of the time and 146 models took
    // minutes. Twelve keeps it busy without letting all ~150 start at once.
    const queue = names.slice();
    const worker = async () => {
      for (;;) {
        const name = queue.shift();
        if (!name) return;
        // Replit integration: downloaded through fetchRetry (retries, then a
        // clear error naming the file) and only then parsed. A model this
        // build does not ship (404) or cannot parse is still just "missing",
        // as before; a download that keeps failing stops the load instead of
        // silently leaving holes in the world.
        const bytes = await fetchOptionalBytes(`${base}/${name}.glb${ASSET_QUERY}`);
        try {
          if (!bytes) throw new Error('not in this build');
          const gltf = await loader.parseAsync(bytes, `${base}/`);
          lib.adopt(name, gltf, manifest[name].footprint);
        } catch {
          lib.missing.push(name);
        }
        done++;
        onProgress?.(done, names.length);
      }
    };
    await Promise.all([...Array.from({ length: 12 }, worker), ...textures]);
    return lib;
  }

  /** Builds the materials; returns the texture loads to wait on. */
  private buildMaterials(base: string, specs: Record<string, MaterialSpec>, anisotropy: number): Promise<unknown>[] {
    const tl = new THREE.TextureLoader();
    const pending: Promise<unknown>[] = [];
    const tile = (path: string, span: number, srgb: boolean) => {
      let done: () => void = () => {};
      pending.push(new Promise<void>(resolve => { done = resolve; }));
      // settled either way: a tile that fails to load is a plain material
      const t = tl.load(`${base}/${path}${ASSET_QUERY}`, () => done(), undefined, () => done());
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(1 / span, 1 / span);
      t.anisotropy = anisotropy;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return t;
    };
    for (const [key, spec] of Object.entries(specs)) {
      const m = new THREE.MeshStandardMaterial({
        roughness: spec.roughness ?? 0.85,
        metalness: 0,
        side: THREE.DoubleSide,
      });
      if (spec.emissive) {
        // the coals in a forge: no bake, they simply glow
        m.color.setRGB(0, 0, 0);
        m.emissive.setRGB(...spec.emissive);
        m.emissiveIntensity = Math.min(2, (spec.emissiveStrength ?? 1) / 3);
      } else if (spec.col && spec.nrm) {
        const span = spec.span ?? 4;
        m.map = tile(spec.col, span, true);
        m.normalMap = tile(spec.nrm, span, false);
      }
      m.name = spec.name;
      this.materials.set(key, m);
    }
    return pending;
  }

  private adopt(name: string, gltf: GLTF, footprint: [number, number]): void {
    // One glTF mesh with several primitives arrives as several Meshes; put
    // them back into one geometry with a group per material so a single
    // InstancedMesh draws the whole model.
    const geoms: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld);
      geoms.push(g);
      const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
      // Blender numbers a repeated name: "m409e6242d2.001"
      const key = src.name.replace(/\.\d+$/, '');
      mats.push(this.materials.get(key) ?? this.fallback);
    });
    if (!geoms.length) { this.missing.push(name); return; }
    for (const g of geoms) {
      // every primitive must carry the same attributes to merge; a part
      // without tangents just gets none (the normal map then goes unused)
      if (!g.getAttribute('tangent') && g.getAttribute('uv')) g.computeTangents();
    }
    const merged = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, true);
    if (!merged) { this.missing.push(name); return; }
    this.entries.set(name, { geometry: merged, materials: mats, footprint });
  }

  has(name: string): boolean { return this.entries.has(name); }
}

interface Slot {
  mesh: THREE.InstancedMesh;
  count: number;
  /**
   * Every placed instance, kept on the CPU: 16 floats of matrix and 3 of
   * colour each, plus the middle of its footprint on the ground. The mesh's
   * own buffers hold only the ones that survived the last cull (see cull()).
   */
  mats: Float32Array;
  cols: Float32Array;
  mid: Float32Array;
  /** How far past its footprint's middle this model can show: its half
   *  diagonal plus the shadow it throws. */
  reach: number;
  /** The model's height above its footing. */
  height: number;
}

const _m = new THREE.Matrix4();
const _t = new THREE.Matrix4();
const _r = new THREE.Matrix4();

/** The sun's elevation is 48 degrees (iso.ts): a shadow is ~0.9x as long as
 *  the thing that throws it. Rounded up. */
const SHADOW_PER_HEIGHT = 1.0;

/**
 * What cull() needs to know about the view: the four corners of the screen
 * cast onto the ground at height 0 (world x/z, in order around the screen),
 * how far that quad slides per unit of height (a tall thing whose foot is
 * off screen can still poke into view), and the height of the highest ground.
 */
export interface ViewGround {
  corners: [number, number][];
  slideX: number; slideZ: number; groundTop: number;
}

/** The view may drift this far (tiles) before the batch re-culls; the cull
 *  margin includes it, so nothing that should show is ever missing. */
const RECULL_DRIFT = 1;

/** Whether (x, z) is inside the convex quad `q`, or within `k` of it. */
function nearQuad(q: Float64Array, x: number, z: number, k: number): boolean {
  for (let i = 0; i < 4; i++) {
    // q holds, per edge, its start point and unit outward normal
    const ax = q[i * 4], az = q[i * 4 + 1], nx = q[i * 4 + 2], nz = q[i * 4 + 3];
    if ((x - ax) * nx + (z - az) * nz > k) return false;
  }
  return true;
}

/** Edge start points and unit outward normals of a convex quad, slid. */
function quadEdges(c: [number, number][], dx: number, dz: number): Float64Array {
  const out = new Float64Array(16);
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const [x0, z0] = c[i], [x1, z1] = c[(i + 1) & 3];
    area += x0 * z1 - x1 * z0;
  }
  const sign = area > 0 ? 1 : -1;
  for (let i = 0; i < 4; i++) {
    const [x0, z0] = c[i], [x1, z1] = c[(i + 1) & 3];
    const ex = x1 - x0, ez = z1 - z0, len = Math.hypot(ex, ez) || 1;
    // outward is to the right of the edge for a counter-clockwise quad
    out[i * 4] = x0 + dx; out[i * 4 + 1] = z0 + dz;
    out[i * 4 + 2] = (ez / len) * sign; out[i * 4 + 3] = (-ex / len) * sign;
  }
  return out;
}

/**
 * A set of placed instances, rebuilt on demand. One per purpose -- the
 * static scenery, the few restless buildings that change every frame, the
 * placement ghost -- so the big one is only re-uploaded when something is
 * built or felled.
 *
 * Replit integration: per-instance culling. The meshes used to be drawn
 * whole every frame with frustum culling off (one InstancedMesh spans the
 * map, so three.js' per-object test could only ever say "visible"): every
 * bush, oak and palm on the 200x200 map, ~2.2 million triangles, went
 * through the main pass AND the shadow pass, though the view shows a small
 * part of it. Now the full list lives on the CPU and only the instances
 * near the view (see cull) are copied into the GPU buffer.
 */
export class ModelBatch {
  readonly group = new THREE.Group();
  private slots = new Map<string, Slot>();
  /**
   * Bumped whenever what this batch draws actually changes -- so the shadow
   * map, which only these meshes cast into, can be redrawn only then (see
   * main.ts). A restless batch is rebuilt every frame with the same contents
   * nearly always; that is not a change.
   */
  version = 0;
  /** The view the instances were last culled for, or null for all of them. */
  private rect: ViewGround | null = null;

  constructor(
    private lib: ModelLibrary,
    private opts: { shadows: boolean; ghost?: boolean } = { shadows: true },
  ) {
    this.group.frustumCulled = false;
  }

  clear(): void {
    for (const s of this.slots.values()) s.count = 0;
  }

  /**
   * Place `name` on tile (x, z) with its footing at height y.
   * `turn` is in quarter turns; `tint` multiplies the colour (a rival's
   * stone, a ghost's verdict).
   */
  add(name: string, x: number, y: number, z: number, turn = 0,
      tint?: [number, number, number]): boolean {
    const entry = this.lib.entries.get(name);
    if (!entry) return false;
    const slot = this.slot(name, entry);
    if (slot.count >= slot.mesh.instanceMatrix.count) this.grow(name, slot);

    const [w, d] = entry.footprint;
    _m.makeTranslation(x, y, z + d);
    if (turn) {
      // rotate about the footprint's middle, in place
      const cx = x + w / 2, cz = z + d / 2;
      _t.makeTranslation(cx, 0, cz)
        .multiply(_r.makeRotationY(turn * Math.PI / 2))
        .multiply(new THREE.Matrix4().makeTranslation(-cx, 0, -cz));
      _m.premultiply(_t);
    }
    const i = slot.count;
    _m.toArray(slot.mats, i * 16);
    if (tint) { slot.cols[i * 3] = tint[0]; slot.cols[i * 3 + 1] = tint[1]; slot.cols[i * 3 + 2] = tint[2]; }
    else { slot.cols[i * 3] = 1; slot.cols[i * 3 + 1] = 1; slot.cols[i * 3 + 2] = 1; }
    slot.mid[i * 2] = x + w / 2;
    slot.mid[i * 2 + 1] = z + d / 2;
    slot.count++;
    return true;
  }

  /**
   * Limit drawing to instances that can show inside `rect` -- the ground the
   * screen covers, already widened for height (see main.ts viewGround) --
   * each allowed its own reach past it. null draws everything. Cheap to
   * call every frame: it only re-copies when the rectangle actually moved.
   */
  cull(rect: ViewGround | null): void {
    const r = this.rect;
    if (rect === r) return;
    if (rect && r && rect.slideX === r.slideX && rect.slideZ === r.slideZ
        && rect.groundTop === r.groundTop
        && rect.corners.every(([x, z], i) =>
          Math.abs(x - r.corners[i][0]) <= RECULL_DRIFT && Math.abs(z - r.corners[i][1]) <= RECULL_DRIFT)) return;
    this.rect = rect ? { ...rect, corners: rect.corners.map(([x, z]) => [x, z] as [number, number]) } : null;
    this.flush();
  }

  /**
   * Upload what was added since clear() (and survives the cull) -- but only
   * if it differs from what the GPU already has: a restless batch is rebuilt
   * every frame, and re-sending identical matrices was a wasted upload and,
   * worse, would force the shadow map to be redrawn every frame.
   */
  flush(): void {
    const r = this.rect;
    const q0 = r ? quadEdges(r.corners, 0, 0) : null;
    let changed = false;
    for (const s of this.slots.values()) {
      const dstM = s.mesh.instanceMatrix.array as Float32Array;
      const dstC = s.mesh.instanceColor!.array as Float32Array;
      let n = 0, differs = false;
      // The quad on the ground, and the same quad slid to where the screen
      // meets the top of this model standing on the highest ground; an
      // instance near either can show. The margin is the model's own
      // footprint and shadow, plus the drift allowed before a re-cull.
      const k = s.reach + RECULL_DRIFT * 1.5;
      const h = r ? r.groundTop + s.height : 0;
      const q1 = r ? quadEdges(r.corners, r.slideX * h, r.slideZ * h) : null;
      for (let i = 0; i < s.count; i++) {
        if (q0 && q1) {
          const mx = s.mid[i * 2], mz = s.mid[i * 2 + 1];
          if (!nearQuad(q0, mx, mz, k) && !nearQuad(q1, mx, mz, k)) continue;
        }
        for (let e = 0; e < 16; e++) {
          const v = s.mats[i * 16 + e];
          if (dstM[n * 16 + e] !== v) { dstM[n * 16 + e] = v; differs = true; }
        }
        for (let e = 0; e < 3; e++) {
          const v = s.cols[i * 3 + e];
          if (dstC[n * 3 + e] !== v) { dstC[n * 3 + e] = v; differs = true; }
        }
        n++;
      }
      if (n !== s.mesh.count) differs = true;
      if (!differs) continue;
      changed = true;
      s.mesh.count = n;
      s.mesh.visible = n > 0;
      if (n > 0) {
        // Only the part in use goes up to the GPU.
        s.mesh.instanceMatrix.clearUpdateRanges();
        s.mesh.instanceMatrix.addUpdateRange(0, n * 16);
        s.mesh.instanceMatrix.needsUpdate = true;
        s.mesh.instanceColor!.clearUpdateRanges();
        s.mesh.instanceColor!.addUpdateRange(0, n * 3);
        s.mesh.instanceColor!.needsUpdate = true;
      }
    }
    if (changed) this.version++;
  }

  private slot(name: string, entry: ModelEntry): Slot {
    let s = this.slots.get(name);
    if (s) return s;
    const geo = entry.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const height = Math.max(0, geo.boundingBox!.max.y);
    const [w, d] = entry.footprint;
    s = {
      mesh: this.make(entry, 16), count: 0,
      mats: new Float32Array(16 * 16), cols: new Float32Array(16 * 3), mid: new Float32Array(16 * 2),
      // Half the footprint's diagonal, one tile of slack for models that
      // overhang their squares, and the shadow.
      reach: Math.hypot(w, d) / 2 + 1 + height * SHADOW_PER_HEIGHT,
      height,
    };
    s.mesh.name = name;
    this.slots.set(name, s);
    this.group.add(s.mesh);
    return s;
  }

  private make(entry: ModelEntry, capacity: number): THREE.InstancedMesh {
    let material: THREE.Material | THREE.Material[] = entry.materials;
    if (this.opts.ghost) {
      material = entry.materials.map(m => {
        const g = m.clone();
        g.transparent = true;
        g.opacity = 0.6;
        g.depthWrite = false;
        return g;
      });
    }
    const mesh = new THREE.InstancedMesh(entry.geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // allocate the colour buffer up front; flush() fills it
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = this.opts.shadows;
    mesh.receiveShadow = this.opts.shadows;
    mesh.frustumCulled = false;
    // Nothing drawn until flush() says so (it compares against this).
    mesh.count = 0;
    mesh.visible = false;
    if (this.opts.ghost) mesh.renderOrder = 11;
    return mesh;
  }

  private grow(name: string, slot: Slot): void {
    const old = slot.mesh;
    const entry = this.lib.entries.get(name)!;
    const cap = old.instanceMatrix.count * 2;
    const bigger = this.make(entry, cap);
    bigger.name = name;
    // The CPU lists carry everything; the new mesh is filled by flush().
    const grown = (a: Float32Array, per: number) => { const b = new Float32Array(cap * per); b.set(a); return b; };
    slot.mats = grown(slot.mats, 16);
    slot.cols = grown(slot.cols, 3);
    slot.mid = grown(slot.mid, 2);
    this.group.remove(old);
    old.dispose();
    this.group.add(bigger);
    slot.mesh = bigger;
  }

  dispose(): void {
    for (const s of this.slots.values()) { this.group.remove(s.mesh); s.mesh.dispose(); }
    this.slots.clear();
  }
}
