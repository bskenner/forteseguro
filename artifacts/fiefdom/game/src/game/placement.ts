import { WATER_REACH, BUILDINGS, STORE_SPRITES, TURNABLE, TURNS,
         RESOURCE_LABELS, type Resource, type TerrainNeed } from './defs';
import type { GameState } from './state';
import { t } from '../i18n';

export interface PlacementWorld {
  /** Every tile of the footprint flat and at one level? */
  isFlat(x: number, z: number, w: number, d: number): boolean;
  /** Ground type name at a tile. */
  groundAt(x: number, z: number): string;
  /** Already taken by a building, tree or rock? */
  isOccupied(x: number, z: number): boolean;
  inBounds(x: number, z: number, w: number, d: number): boolean;
  /**
   * Is this footprint on ground you are allowed to build on -- within your
   * lands? Border pieces (walls, towers, gatehouses) are allowed a little past
   * the edge, since planting them is how the border is pushed out.
   */
  territoryOk(name: string, x: number, z: number, w: number, d: number): boolean;
}

export interface PlacementCheck {
  ok: boolean;
  reason: string;
}

function terrainNeedLabel(need: TerrainNeed): string {
  return t(`place.terrain.${need}`);
}

function terrainAllows(need: TerrainNeed, ground: string): boolean {
  // Nothing but a pitch rig stands in a bog. 'any' means any DRY ground --
  // otherwise marsh would quietly become ordinary buildable land and the
  // player could pave over the one hazard the map gives them.
  // Water takes nothing at all -- not even the pitch rig that a bog takes.
  // It is checked before marsh so that 'marsh' cannot be read as "any wet
  // ground" and let a rig be floated out onto a lake.
  if (ground === 'water') return false;
  if (ground === 'marsh') return need === 'marsh';
  if (need === 'marsh') return false;
  switch (need) {
    case 'any': return true;
    case 'green': return ground === 'grass' || ground === 'grass_dark';
    case 'rock': return ground === 'rock';
    case 'iron': return ground === 'iron';
    case 'sand': return ground === 'sand' || ground === 'scrub';
  }
}

/**
 * Build mode: what is selected, where the cursor is, and whether it may go there.
 *
 * The checks run in the order the player would think of them -- off the map,
 * blocked, wrong ground, too uneven, too expensive -- so the message they see
 * is the most fundamental reason rather than whichever test happened to run first.
 */
export class Placement {
  selected: string | null = null;
  hover: { x: number; z: number } | null = null;
  lastCheck: PlacementCheck = { ok: false, reason: '' };
  /**
   * Quarter turns the thing in hand is to be laid at, 0 to 3.
   *
   * Kept across placements rather than reset with every click: setting a row
   * of huts to face the street means turning ONE of them and then laying the
   * row. Kept across a change of building too -- a player who has turned the
   * view of their town in their head has not changed their mind about it
   * because they reached for a different tool.
   *
   * Always 0 for a building with no turned art, so nothing is ever stored or
   * sent that the game cannot draw.
   */
  turn = 0;

  /**
   * Where a dragged run began, or null while nothing is being dragged.
   *
   * Set on the press and cleared on the release; `run()` reads it against the
   * hovered tile to say which tiles the release would build.
   */
  dragFrom: { x: number; z: number } | null = null;

  constructor(private world: PlacementWorld, private state: GameState) {}

  select(name: string | null): void {
    this.selected = name === this.selected ? null : name;
    this.dragFrom = null;
  }

  cancel(): void {
    this.selected = null;
    this.hover = null;
    this.dragFrom = null;
  }

  /** Whether what is in hand can be turned at all. */
  get turnable(): boolean {
    return !!this.selected && TURNABLE.has(this.selected);
  }

  /** The turn the thing in hand would actually be laid at. */
  get facing(): number {
    return this.turnable ? this.turn : 0;
  }

  /**
   * Turn the thing in hand a quarter, either way. Returns whether it moved.
   *
   * False for a building with no turned art, which is the caller's cue to say
   * so rather than to silently do nothing -- a key that appears dead is worse
   * than a key that tells you why.
   */
  turnBy(quarters: number): boolean {
    if (!this.turnable) return false;
    this.turn = (((this.turn + quarters) % TURNS) + TURNS) % TURNS;
    return true;
  }

  /**
   * May the thing in hand be laid in a dragged run?
   *
   * The single-tile things you build in LINES -- curtain wall, moat, pitch
   * ditch, yard squares. Anything bigger than one tile is a decision per
   * placement rather than a stroke, and a dragged row of gatehouses is not a
   * thing anybody wants.
   */
  get runnable(): boolean {
    const def = this.selected ? BUILDINGS[this.selected] : null;
    return !!def && !!def.paintable
      && def.footprint[0] === 1 && def.footprint[1] === 1;
  }

  /**
   * The tiles a release would build: the whole dragged run, or the one tile
   * under the cursor when nothing is being dragged.
   *
   * The run turns ONE corner. A drag from the press to the release, along
   * whichever axis it covers more of first and then the other, so a single
   * stroke lays a straight wall when the drag is straight and two sides of a
   * bailey when it is not -- which is what a player dragging diagonally across
   * a corner of their castle means. Building it as a bare straight line would
   * throw away half of every diagonal drag, and as a filled rectangle would
   * put a hundred tiles of wall inside the courtyard.
   */
  run(): { x: number; z: number }[] {
    if (!this.hover) return [];
    // Capped, because the preview re-checks every tile of the stroke on every
    // frame and a drag from one corner of the map to the other is 400 of them.
    // Well past any wall anybody lays in one go.
    const MAX_RUN = 128;
    const a = this.dragFrom;
    if (!a) return [{ ...this.hover }];
    const b = this.hover;
    const sx = Math.sign(b.x - a.x), sz = Math.sign(b.z - a.z);
    const alongX = Math.abs(b.x - a.x) >= Math.abs(b.z - a.z);
    const out: { x: number; z: number }[] = [];
    let x = a.x, z = a.z;
    out.push({ x, z });
    const runX = () => {
      while (x !== b.x && out.length < MAX_RUN) { x += sx; out.push({ x, z }); }
    };
    const runZ = () => {
      while (z !== b.z && out.length < MAX_RUN) { z += sz; out.push({ x, z }); }
    };
    if (alongX) { runX(); runZ(); } else { runZ(); runX(); }
    return out;
  }

  /**
   * May `name` go at (x, z)?
   *
   * `also` is ground the caller is about to build on in the same stroke, and
   * exists for one rule: a store square must touch the store. Laying a row of
   * granary bays works tile by tile because each one touches the last, but the
   * GHOST is drawn all at once, against a store that does not have the row in
   * it yet -- so without this the preview of a legal row is red from the second
   * bay onward.
   */
  check(name: string, x: number, z: number,
        also: { x: number; z: number }[] = []): PlacementCheck {
    const def = BUILDINGS[name];
    if (!def) return { ok: false, reason: t('place.unknown') };
    const [w, d] = def.footprint;

    if (!this.world.inBounds(x, z, w, d)) {
      return { ok: false, reason: t('place.outsideMap') };
    }

    for (let dz = 0; dz < d; dz++) {
      for (let dx = 0; dx < w; dx++) {
        if (!this.world.isOccupied(x + dx, z + dz)) continue;
        // Water marks itself occupied so that nothing is ever scattered or
        // pathed onto it, which means it reaches this test before the ground
        // rules below and would otherwise be reported as a tree in the way.
        return {
          ok: false,
          reason: this.world.groundAt(x + dx, z + dz) === 'water'
            ? t('place.onWater')
            : t('place.inTheWay'),
        };
      }
    }

    // A store grows out of itself, as in Stronghold: squares must touch what is
    // already there. Without this a "stockpile" is just a free 1x1 building you
    // sprinkle next to each workshop, and the whole point -- one place where
    // you can see everything you own -- evaporates. Each store checks only its
    // own squares, so a granary bay may not annex the yard.
    // Only the PAINTED stores, which is what STORE_SPRITES says. The armoury is
    // a whole building rather than a square you extend, so a second one belongs
    // wherever the workshops are, not welded to the side of the first.
    if (def.storeFor && STORE_SPRITES[def.storeFor]) {
      const own = this.state.storeTiles(def.storeFor);
      const touching = (t: { x: number; z: number }) =>
        Math.abs(t.x - x) + Math.abs(t.z - z) === 1;
      if (own.length && !own.some(touching) && !also.some(touching)) {
        return {
          ok: false,
          reason: t('place.mustTouch', {
            building: (BUILDINGS[def.storeFor]?.label ?? def.storeFor).toLowerCase(),
          }),
        };
      }
    }

    // Run this for EVERY building, including terrain: 'any'.
    //
    // It used to be skipped for 'any', which quietly exempted hovels, markets,
    // walls and most of the game from the ground rules -- so a marsh could be
    // paved over with housing and stopped being a hazard at all. 'any' means
    // any DRY ground, and terrainAllows is what knows that.
    for (let dz = 0; dz < d; dz++) {
      for (let dx = 0; dx < w; dx++) {
        const ground = this.world.groundAt(x + dx, z + dz);
        // A line piece is allowed the bog as well as the slope: see
        // onRoughGround. It does not stop being a bog -- what is walled is one
        // tile of it, paid for in stone, and the rest still slows whoever is
        // wading through it at the wall.
        const allowed = terrainAllows(def.terrain, ground)
          || (def.onRoughGround && ground === 'marsh');
        if (!allowed) {
          return {
            ok: false,
            reason: ground === 'marsh' && def.terrain !== 'marsh'
              ? t('place.tooBoggy')
              : t('place.mustBeOn', { terrain: terrainNeedLabel(def.terrain) }),
          };
        }
      }
    }

    // Broken ground stops a building with a floor, not a wall. See
    // onRoughGround: the tiles a wall most needs are the ones a man walks over
    // without noticing, and refusing them left a hole in every castle.
    if (!def.onRoughGround && !this.world.isFlat(x, z, w, d)) {
      return { ok: false, reason: t('place.notLevel') };
    }

    // Checked after the ground and level tests on purpose: "must be built on a
    // shore" is only useful advice once the spot is otherwise legal, and a
    // player dragging a hut across open desert should be told the ordinary
    // reason first.
    if (def.needsWater && !this.nearWater(x, z, w, d)) {
      return { ok: false, reason: t('place.mustShore') };
    }

    // Within your own lands. Kept near the end, after the ground is otherwise
    // fine, so a spot that fails for a plainer reason is reported by that reason
    // first. Walls, towers and gatehouses are how the lands are extended, so
    // they answer to a looser boundary than everything else.
    if (!this.world.territoryOk(name, x, z, w, d)) {
      return {
        ok: false,
        reason: t('place.outsideLands'),
      };
    }

    if (!this.state.canAfford(def.cost)) {
      const missing = Object.entries(def.cost)
        .filter(([r, n]) => this.state.stock[r as never] < (n ?? 0))
        .map(([r]) => (RESOURCE_LABELS[r as Resource] ?? r).toLowerCase());
      return {
        ok: false,
        reason: t('place.notEnough', { names: missing.join(` ${t('list.and')} `) }),
      };
    }

    return { ok: true, reason: '' };
  }

  /** Is there open water within reach of this footprint's edge? */
  private nearWater(x: number, z: number, w: number, d: number): boolean {
    const r = WATER_REACH;
    for (let tz = z - r; tz < z + d + r; tz++) {
      for (let tx = x - r; tx < x + w + r; tx++) {
        if (this.world.groundAt(tx, tz) === 'water') return true;
      }
    }
    return false;
  }

  /** Update the hovered tile. Returns whether it is a legal spot. */
  moveTo(x: number, z: number): boolean {
    if (!this.selected) { this.hover = null; return false; }
    this.hover = { x, z };
    this.lastCheck = this.check(this.selected, x, z);
    return this.lastCheck.ok;
  }

  /**
   * Build one tile, checks and all, saying why if it would not go there.
   *
   * Separate from `commit` because a dragged run places many tiles from one
   * gesture and must not be routed through the hovered tile to do it -- and
   * because a run reports at most one refusal for the whole stroke rather than
   * one per tile it stepped over.
   */
  placeAt(name: string, x: number, z: number): PlacementCheck {
    const check = this.check(name, x, z);
    if (!check.ok) return check;
    const def = BUILDINGS[name];
    this.state.spend(def.cost);
    this.state.addBuilding(name, x, z, TURNABLE.has(name) ? this.turn : 0);
    this.state.assignWorkers();
    return check;
  }

  /** Try to build at the hovered tile. Returns the building name if placed. */
  commit(): string | null {
    if (!this.selected || !this.hover) return null;
    const check = this.placeAt(this.selected, this.hover.x, this.hover.z);
    if (!check.ok) {
      this.state.notify(check.reason, 'warn');
      return null;
    }
    return this.selected;
  }
}
