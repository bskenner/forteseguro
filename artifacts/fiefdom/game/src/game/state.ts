import {
  ALL_RESOURCES, BUILDINGS, RAW_RESOURCES, FOOD_RESOURCES, RATIONS, TAX_LEVELS,
  FOOD_VARIETY_BONUS, PRICES, buildingHp, TRADE_BATCH, TRADE_INTERVAL, TRADE_MIN_BAND,
  INN_CAPACITY, ALE_PER_PERSON_PER_MIN, ALE_POPULARITY_MAX,
  RELIGION_POPULARITY_MAX, HEALTH_POPULARITY_MAX,
  BEAUTY_CAP, BEAUTY_PER, SPEED_LEVELS, NORMAL_SPEED,
  STOCKPILE_TILE_CAPACITY, STOCKPILE_LEVELS,
  GRANARY_TILE_CAPACITY, ARMOURY_CAPACITY, WEAPON_RESOURCES, storeOf, STORE_LABELS,
  type BuildingDef, type RationLevel, type Resource, type Store, type TradeOrder,
} from './defs';
import { Ledger } from './ledger';
import { StoreLayout } from './stores';
import { t, tn } from '../i18n/locale';

export interface PlacedBuilding {
  id: number;
  name: string;
  def: BuildingDef;
  /** North-west tile of the footprint. */
  x: number;
  z: number;
  /** Workers currently assigned. */
  staff: number;
  /** Buffered inputs held at the building between cycles. */
  held: Partial<Record<Resource, number>>;
  /** Damage left before it falls. Only siege engines reduce it. */
  hp: number;
  /**
   * A drawbridge that is up.
   *
   * The only mutable passability in the game: everything else decides once, at
   * placement, whether it is `walkable` and never changes its mind. Kept on the
   * placed building rather than the def for exactly that reason.
   */
  raised?: boolean;
  /**
   * Quarter turns this building was set to before it was placed, 0 to 3.
   *
   * Absent means 0, like `raised` and `alt`: most buildings are not turnable
   * at all, and an old save has no field here. Purely how it is drawn -- every
   * footprint is square, so nothing about where it sits depends on this.
   */
  turn?: number;
  /**
   * This workshop is cutting its ALTERNATE product -- pikes rather than
   * spears, maces rather than swords, crossbows rather than bows.
   *
   * On the placed building rather than the def, like `raised`, because two
   * poleturners either side of a castle are allowed to be making different
   * things. Read it through `productionOf`, never directly.
   */
  alt?: boolean;
  /**
   * Seconds this building has been burning. Absent or 0 is not burning.
   *
   * On the placed building because it is a state, not a kind: two hovels
   * side by side are one alight and one not. What lights it, what it does
   * while alight and what puts it out all live in main.ts with the ground
   * fires; the number here is the one thing everybody -- the renderer, the
   * tooltip, the firefighters -- has to agree on.
   */
  ablaze?: number;
  /**
   * A moat that is marked out and not yet dug: walkable earth until an idle
   * peasant has spent MOAT_DIG_SECONDS on it. Only ever set on a moat, and
   * only true; a dug tile clears it. Absent means dug, so a save from before
   * moats were dug loads exactly as it was.
   */
  undug?: boolean;
}

export interface Notice {
  text: string;
  at: number;
  kind: 'info' | 'warn';
  /**
   * Tells one notice from the next, so the HUD can leave the ones already on
   * screen alone.
   *
   * The notices used to be rebuilt from scratch every frame, which was free
   * when they were text and fatal the moment they became clickable: a press
   * and a release sixteen milliseconds apart land on two different elements
   * and the browser reports no click at all.
   */
  id: number;
  /**
   * Where on the map this is about, if it is about anywhere.
   *
   * A point rather than a building: a notice outlives the thing it names --
   * "your granary has been destroyed" is precisely the case where there is no
   * building left to hold on to -- and where it happened is what the player
   * wants to be shown either way.
   */
  where?: { x: number; z: number };
  /**
   * Replit integration: when it was shown, in REAL milliseconds
   * (performance.now). Notices used to live 6 seconds of GAME time, so with
   * the game paused or running slow they stayed up for minutes and piled up.
   */
  shownAt: number;
  /** When it first appeared; a repeat can keep it up, but not for ever. */
  firstAt: number;
  /** How many times it has been said while on screen (shown as ×N). */
  count: number;
}

/** Replit integration: how long a notice stays up, in real milliseconds. */
export const NOTICE_LIFE_MS: Record<Notice['kind'], number> = { info: 4000, warn: 5500 };
/** A notice repeated over and over is kept up at most this long. */
const NOTICE_MAX_LIFE_MS = 10000;
/** The same words are not spoken aloud again sooner than this. */
const NOTICE_REPEAT_SOUND_MS = 12000;
const realNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** The middle of a building's footprint, for a notice that is about it. */
export function siteOf(b: PlacedBuilding): { x: number; z: number } {
  const [w, d] = b.def.footprint;
  return { x: b.x + w / 2, z: b.z + d / 2 };
}

/** The band a popularity factor belongs to, for grouping in the history chart. */
export type PopCat = 'food' | 'rations' | 'taxes' | 'fear';
export interface PopFactor { label: string; value: number; cat: PopCat; }

/**
 * The whole economy's mutable state.
 *
 * Stocks are global rather than per-store-building: the original tracks a
 * single stockpile and a single granary total too, and per-building inventory
 * would add bookkeeping the player never sees.
 */
export class GameState {
  gold = 1000;
  stock: Record<Resource, number> = Object.fromEntries(
    ALL_RESOURCES.map(r => [r, 0]),
  ) as Record<Resource, number>;

  buildings: PlacedBuilding[] = [];
  private nextId = 1;

  /** Which square of each store holds which good. Quantities stay in `stock`. */
  readonly stockpile = new StoreLayout(
    RAW_RESOURCES, STOCKPILE_TILE_CAPACITY, STOCKPILE_LEVELS);
  readonly granary = new StoreLayout(
    FOOD_RESOURCES, GRANARY_TILE_CAPACITY, STOCKPILE_LEVELS);

  /** Peasants living in the settlement, including those working. */
  population = 8;
  /** Peasants not currently assigned to a building. */
  idle = 8;

  popularity = 50;
  rations: RationLevel = 'normal';
  taxLevel = 0;

  /**
   * How fast the world runs: an index into SPEED_LEVELS.
   *
   * Only the frame loop reads it, to scale the dt it hands the simulation. The
   * state never ticks itself, so nothing here has to know about speed at all.
   * Pause is a multiplier of 0 rather than a second flag beside `speed`: one
   * number to read, and no way to be paused and ticking at the same time.
   */
  speed: number = NORMAL_SPEED;
  /** What Pause returns to. Never Pause itself, or the toggle would stick. */
  private lastRunningSpeed = NORMAL_SPEED;

  /** Simulation seconds per real second. 0 while paused. */
  get speedMult(): number {
    return SPEED_LEVELS[this.speed]?.mult ?? 1;
  }

  get paused(): boolean {
    return this.speedMult === 0;
  }

  /**
   * Multiplayer runs at one speed, for everybody.
   *
   * Each player's browser simulates its own castle, so a player at 3x would
   * grow three times as fast as the man he is fighting -- and a paused one
   * would stop feeding his peasants while his walls stayed up. There is no
   * sensible way to let one player change the pace of a shared war, so in a
   * match nobody can.
   */
  speedLocked = false;

  setSpeed(i: number): void {
    if (this.speedLocked) return;
    if (i < 0 || i >= SPEED_LEVELS.length) return;
    if (SPEED_LEVELS[i].mult > 0) this.lastRunningSpeed = i;
    this.speed = i;
  }

  /** Pause, or resume at whatever speed was running before it. */
  togglePause(): void {
    if (this.speedLocked) return;
    this.setSpeed(this.paused ? this.lastRunningSpeed : 0);
  }

  /**
   * Step one notch faster or slower.
   *
   * Clamped rather than wrapped: a player leaning on the key to speed up should
   * never find themselves suddenly paused at the far end.
   */
  nudgeSpeed(step: number): void {
    this.setSpeed(Math.max(0, Math.min(SPEED_LEVELS.length - 1, this.speed + step)));
  }

  /** Accumulates fractional food/gold between ticks. */
  private foodDebt = 0;
  private goldDebt = 0;
  private aleDebt = 0;

  /**
   * How hungry the town is, 0..1, eased rather than switched.
   *
   * A binary "no food" penalty flips on and off every time the last loaf is
   * baked and immediately eaten -- measured at 19 flips in 300 seconds, which
   * makes popularity thrash and the breakdown unreadable. Easing turns a
   * momentary empty granary into a small dip and sustained famine into the
   * full penalty.
   */
  private hunger = 0;

  /**
   * Fraction of the population currently drinking, 0..1.
   *
   * Eased rather than snapped so running dry shows as happiness sliding away
   * over a few seconds -- long enough to notice and do something about.
   */
  aleCoverage = 0;

  notices: Notice[] = [];
  elapsed = 0;
  readonly ledger = new Ledger();

  /**
   * Standing trade orders, one per good.
   *
   * 'buy' tops the stock up to `threshold`; 'sell' disposes of anything above
   * it. This is the part of Stronghold's market worth copying: you state the
   * level you want to hold and stop thinking about it.
   */
  trade: Record<Resource, TradeOrder> = Object.fromEntries(
    ALL_RESOURCES.map(r => [r, { buyOn: false, buyLevel: 20, sellOn: false, sellLevel: 80 }]),
  ) as Record<Resource, TradeOrder>;
  private tradeClock = 0;
  /** Gold earned and spent by standing orders, for the stats panel. */
  tradeIncome = 0;
  tradeSpend = 0;

  constructor() {
    this.stock.wood = 200;
    this.stock.stone = 100;
    this.stock.bread = 40;
  }

  /**
   * Anything the game wants to tell the player.
   *
   * Fires `onNotice` as well as queueing the text, which is what lets the same
   * message be heard as well as read without every caller having to remember
   * to make a sound. The de-duplication above is doing double duty now: it
   * already stopped the screen repeating itself, and it stops the voice
   * repeating itself too.
   */
  onNotice: (text: string, kind: Notice['kind']) => void = () => {};

  private nextNoticeId = 1;

  notify(text: string, kind: Notice['kind'] = 'info',
         where?: { x: number; z: number }): void {
    // Replit integration: dedupe against EVERY notice still on screen, not
    // just the newest, so "Not enough wood" clicked five times is one notice
    // marked ×5 rather than a stack. The repeat is moved to the bottom and
    // kept up (within NOTICE_MAX_LIFE_MS) but makes no second sound.
    const now = realNow();
    const same = this.notices.find(n => n.text === text && n.kind === kind
      && now - n.shownAt < NOTICE_LIFE_MS[n.kind]);
    if (same) {
      same.count++;
      same.at = this.elapsed;
      if (now - same.firstAt < NOTICE_MAX_LIFE_MS) same.shownAt = now;
      if (where) same.where = where;
      this.notices.splice(this.notices.indexOf(same), 1);
      this.notices.push(same);
      return;
    }
    this.notices.push({
      text, at: this.elapsed, kind, id: this.nextNoticeId++, where,
      shownAt: now, firstAt: now, count: 1,
    });
    if (this.notices.length > 6) this.notices.shift();
    // The sound (and the spoken line) is throttled per text, as the old
    // 12-second "same as the last one" rule did.
    const spoke = this.spokenAt.get(text);
    if (spoke !== undefined && now - spoke < NOTICE_REPEAT_SOUND_MS) return;
    this.spokenAt.set(text, now);
    if (this.spokenAt.size > 64) this.spokenAt.clear();
    this.onNotice(text, kind);
  }
  private spokenAt = new Map<string, number>();

  get housing(): number {
    return this.buildings.reduce((n, b) => n + (b.def.housing ?? 0), 0);
  }

  get totalFood(): number {
    return FOOD_RESOURCES.reduce((n, f) => n + this.stock[f], 0);
  }

  /** How many distinct foods are actually available right now. */
  get foodVariety(): number {
    return FOOD_RESOURCES.filter(f => this.stock[f] > 0).length;
  }

  /** Somewhere this kind can be kept: its own store, or a storehouse. */
  hasStore(kind: Store): boolean {
    return this.buildings.some(b => b.def.storeFor === kind || b.def.storeAll);
  }

  /** Every square of a store, in placement order. */
  storeTiles(kind: Store): PlacedBuilding[] {
    return this.buildings.filter(b => b.def.storeFor === kind);
  }

  /**
   * The layout that owns a good: food to the granary, everything else the yard.
   *
   * Only the two PAINTED stores have one. The armoury is a shed with a pooled
   * capacity and no per-square art, so it is deliberately not expressible here
   * -- see `armouryCapacity`.
   */
  layoutFor(kind: 'stockpile' | 'granary'): StoreLayout {
    return kind === 'granary' ? this.granary : this.stockpile;
  }

  get stockpileTiles(): PlacedBuilding[] { return this.storeTiles('stockpile'); }
  get granaryTiles(): PlacedBuilding[] { return this.storeTiles('granary'); }

  get stockpileCapacity(): number {
    return this.stockpileTiles.length * STOCKPILE_TILE_CAPACITY;
  }

  get granaryCapacity(): number {
    return this.granaryTiles.length * GRANARY_TILE_CAPACITY;
  }

  get stockpileUsed(): number {
    return RAW_RESOURCES.reduce((n, r) => n + Math.max(0, this.stock[r]), 0);
  }

  /**
   * Weapons the armouries can hold, and how much of that is spoken for.
   *
   * Pooled across kinds rather than reserved per kind, unlike the yard. The
   * yard reserves because bulk goods arrive by the dozen and one flood would
   * starve every other chain; kit arrives one piece at a time and is spent one
   * piece at a time, so pooling is simply the shed being a shed.
   */
  get armouryCapacity(): number {
    return this.storeTiles('armoury').length * ARMOURY_CAPACITY;
  }

  get armouryUsed(): number {
    return WEAPON_RESOURCES.reduce((n, r) => n + Math.max(0, this.stock[r]), 0);
  }

  /**
   * The storehouses' shelf: room for any good whose own store is full.
   *
   * Shared across kinds -- see DEPOT_CAPACITY -- so what is on it is the sum
   * of every store's overflow, and the room left is one number for all.
   */
  get shelfCapacity(): number {
    return this.buildings.reduce((n, b) => n + (b.def.storeAll ?? 0), 0);
  }

  get shelfUsed(): number {
    return this.stockpile.overflow(this.stockpileTiles, this.stock)
      + this.granary.overflow(this.granaryTiles, this.stock)
      + Math.max(0, this.armouryUsed - this.armouryCapacity);
  }

  /** How much more of a good its store will take, shelf included. */
  roomFor(resource: Resource): number {
    const kind = storeOf(resource);
    const own = kind === 'armoury'
      ? this.armouryCapacity - this.armouryUsed
      : this.layoutFor(kind).spaceFor(resource, this.storeTiles(kind), this.stock);
    return Math.max(0, own) + Math.max(0, this.shelfCapacity - this.shelfUsed);
  }

  /** How many people the inns could serve if ale holds out. */
  get innCapacity(): number {
    return this.buildings.filter(b => b.name === 'inn').length * INN_CAPACITY;
  }

  /**
   * Fraction of the town a coverage lever reaches, 0..1.
   *
   * Reads `def.serves` off whatever declares the right `coverage` kind rather
   * than matching one building by name. The name match was correct while there
   * was exactly one church and silently wrong the moment a chapel existed --
   * it would have been built, paid for, and counted for nothing.
   */
  private coverageOf(kind: 'religion' | 'health'): number {
    if (this.population <= 0) return 0;
    const served = this.buildings.reduce(
      (n, b) => n + (b.def.coverage === kind ? (b.def.serves ?? 0) : 0), 0);
    return Math.min(1, served / this.population);
  }

  /** Fraction of the town within reach of a shrine, chapel, church or cathedral. */
  get religionCoverage(): number { return this.coverageOf('religion'); }

  /** Fraction of the town within reach of a pharmacy. Mirrors the church. */
  get healthCoverage(): number { return this.coverageOf('health'); }

  /**
   * Popularity from aesthetic buildings, already capped and eroded by size.
   * A bare number here; the panel adds the label.
   */
  get beautyBonus(): number {
    const beauty = this.buildings.reduce(
      (n, b) => n + (b.def.beauty ?? 0), 0);
    const eroded = beauty - Math.floor(this.population / BEAUTY_PER);
    return Math.max(0, Math.min(BEAUTY_CAP, eroded));
  }

  /** The strongest fear building in place, or null. Gallows do not stack. */
  get fearEffect(): { popularity: number; taxMultiplier: number } | null {
    let best: { popularity: number; taxMultiplier: number } | null = null;
    for (const b of this.buildings) {
      const f = b.def.fear;
      if (f && (!best || f.taxMultiplier > best.taxMultiplier)) best = f;
    }
    return best;
  }

  /**
   * Every contribution to the popularity target, itemised.
   *
   * This IS the calculation -- `tickEconomy` sums this list rather than
   * repeating the arithmetic, so what the player reads can never drift from
   * what the simulation applies.
   */
  popularityBreakdown(): PopFactor[] {
    const ration = RATIONS[this.rations];
    const tax = TAX_LEVELS[this.taxLevel];
    // No "starting goodwill" line any more. 50 is where popularity BEGINS, not
    // a force acting on it; listing it as a factor was what made the panel read
    // as "you are at 51 because 50 + 1" instead of "you are rising by 1 a
    // minute".
    //
    // Every item also carries a `cat`, so the history chart can group these many
    // lines into four legible bands (see `popularityFactors`) without a second
    // copy of the arithmetic that could drift from this one.
    const out: PopFactor[] = [
      { label: ration.label, value: ration.popularity, cat: 'rations' },
      // An empty treasury pays no bribe, and buys no goodwill.
      { label: tax.label, value: tax.gold < 0 && this.gold <= 0 ? 0 : tax.popularity, cat: 'taxes' },
    ];

    const variety = FOOD_VARIETY_BONUS[Math.min(FOOD_VARIETY_BONUS.length - 1, this.foodVariety)];
    out.push({
      label: this.foodVariety > 1
        ? tn('pop.foodVariety', this.foodVariety, { n: this.foodVariety })
        : tn('pop.foodVariety', 1),
      value: variety, cat: 'food',
    });

    if (this.innCapacity > 0) {
      out.push({
        label: t('pop.ale', { n: Math.round(this.aleCoverage * 100) }),
        value: ALE_POPULARITY_MAX * this.aleCoverage, cat: 'food',
      });
    }
    const religion = this.religionCoverage;
    if (religion > 0) {
      out.push({
        label: t('pop.religion', { n: Math.round(religion * 100) }),
        value: RELIGION_POPULARITY_MAX * religion, cat: 'food',
      });
    }
    const health = this.healthCoverage;
    if (health > 0) {
      out.push({
        label: t('pop.health', { n: Math.round(health * 100) }),
        value: HEALTH_POPULARITY_MAX * health, cat: 'food',
      });
    }
    const beauty = this.beautyBonus;
    if (beauty > 0) out.push({ label: t('pop.gardens'), value: beauty, cat: 'food' });
    const fear = this.fearEffect;
    if (fear) out.push({ label: t('pop.fear'), value: fear.popularity, cat: 'fear' });
    if (this.hunger > 0.02) {
      out.push({
        label: this.hunger > 0.6 ? t('pop.starving') : t('pop.foodShort'),
        value: -45 * this.hunger, cat: 'food',
      });
    }
    if (this.population >= this.housing) {
      // A nudge to build, not a wall. At -6 it exactly cancelled a fed and
      // untaxed town's +6, so a full settlement could never pass 67 no matter
      // what else it did -- and the cap on population is already the real
      // pressure to build more housing. Stronghold has no such penalty at all.
      out.push({ label: t('pop.overcrowded'), value: -2, cat: 'fear' });
    }
    return out;
  }

  /**
   * The popularity breakdown folded into four bands, for the history chart.
   *
   * `food` gathers everything you PROVIDE -- variety, ale, church, gardens, and
   * the shortage penalty when it bites; `rations` and `taxes` are the two dials
   * you set directly; `fear` is the harsh pressures (rule by fear, overcrowding).
   * They partition the breakdown exactly, so the four always sum to
   * `popularityRate` and the chart can never quietly lose a factor.
   */
  popularityFactors(): Record<PopCat, number> {
    const bands: Record<PopCat, number> = { food: 0, rations: 0, taxes: 0, fear: 0 };
    for (const f of this.popularityBreakdown()) bands[f.cat] += f.value;
    return bands;
  }

  /**
   * Points per minute popularity is currently moving.
   *
   * Positive and it climbs to 100, negative and it falls to 0 -- as in
   * Stronghold, where a fed and untaxed town ends up loved rather than parked
   * at whatever its modifiers happen to add up to. Taxes are then paid for by
   * out-earning them with food, variety and ale, which is the trade the whole
   * economy exists to let you make.
   */
  get popularityRate(): number {
    return this.popularityBreakdown().reduce((n, f) => n + f.value, 0);
  }

  /** Where popularity ends up if nothing changes: one end of the scale. */
  get popularityTarget(): number {
    const r = this.popularityRate;
    return r > 0.05 ? 100 : r < -0.05 ? 0 : Math.round(this.popularity);
  }

  /** Ale actually sitting in the inns, ready to serve. */
  get aleInInns(): number {
    return this.buildings.reduce(
      (n, b) => n + (b.name === 'inn' ? (b.held.ale ?? 0) : 0), 0);
  }

  /**
   * Drink from the inns' own barrels, nearest-full first.
   * Returns how much was actually served.
   */
  private drawAle(want: number): number {
    let need = want;
    for (const b of this.buildings) {
      if (need <= 0) break;
      if (b.name !== 'inn') continue;
      const have = b.held.ale ?? 0;
      if (have <= 0) continue;
      const take = Math.min(have, need);
      b.held.ale = have - take;
      need -= take;
    }
    const served = want - need;
    if (served > 0) this.ledger.recordConsumed('ale', served);
    return served;
  }

  /** Ale drunk per minute at the current coverage. */
  get aleDemandPerMin(): number {
    return Math.min(this.population, this.innCapacity) * ALE_PER_PERSON_PER_MIN;
  }

  /** Trading of any kind needs somewhere to trade. */
  get hasMarket(): boolean {
    return this.buildings.some(b => b.name === 'market');
  }

  /**
   * Settle standing trade orders.
   *
   * Deliberately gradual: a batch every couple of seconds rather than an
   * instant correction, so a surplus visibly drains away and a large purchase
   * is something you watch your gold pay for. Runs inside tickEconomy so the
   * headless test path exercises exactly the same code as the game.
   */
  private tickTrade(dt: number): void {
    if (!this.hasMarket) return;
    this.tradeClock += dt;
    if (this.tradeClock < TRADE_INTERVAL) return;
    this.tradeClock = 0;

    for (const r of ALL_RESOURCES) {
      const order = this.trade[r];
      if (!order.buyOn && !order.sellOn) continue;
      const price = PRICES[r];
      if (!price) continue;
      const [buyPrice, sellPrice] = price;
      const held = this.stock[r];

      // Sell the surplus above the sell level.
      if (order.sellOn && held > order.sellLevel) {
        const n = Math.min(TRADE_BATCH, held - order.sellLevel);
        this.stock[r] -= n;
        const earned = n * sellPrice;
        this.gold += earned;
        this.tradeIncome += earned;
        this.ledger.recordConsumed(r, n);
        continue;                       // never buy and sell the same good in one tick
      }

      // Top back up when it falls below the buy level.
      if (order.buyOn && held < order.buyLevel) {
        const affordable = Math.floor(this.gold / buyPrice);
        const room = this.roomFor(r);
        const n = Math.min(TRADE_BATCH, order.buyLevel - held, affordable, room);
        if (n <= 0) {
          // Distinguish the two, or a full yard reads as bankruptcy.
          this.notify(room <= 0
            ? t('notice.noRoomFor', { store: t(`storeNoun.${storeOf(r)}`), resource: tn(`res.${r}`, 2) })
            : t('notice.notEnoughGoldBuy'), 'warn');
          continue;
        }
        const cost = n * buyPrice;
        this.gold -= cost;
        this.tradeSpend += cost;
        this.stock[r] += n;
        this.ledger.recordProduced(r, n);
      }
    }
  }

  /**
   * Adjust a trade level, keeping the buy level below the sell level.
   *
   * If the two ever cross, the good is bought and sold in alternate ticks and
   * the market's spread quietly drains the treasury.
   */
  setTradeLevel(r: Resource, which: 'buy' | 'sell', value: number): void {
    const t = this.trade[r];
    if (which === 'buy') {
      t.buyLevel = Math.max(0, Math.min(value, t.sellLevel - TRADE_MIN_BAND));
    } else {
      t.sellLevel = Math.max(t.buyLevel + TRADE_MIN_BAND, value);
    }
  }

  canAfford(cost: Partial<Record<Resource, number>>): boolean {
    return Object.entries(cost).every(
      ([r, n]) => this.stock[r as Resource] >= (n ?? 0));
  }

  spend(cost: Partial<Record<Resource, number>>): void {
    for (const [r, n] of Object.entries(cost)) {
      this.stock[r as Resource] -= n ?? 0;
    }
  }

  /** Deposit produced goods, but only if the matching store has room. */
  deposit(resource: Resource, amount: number): boolean {
    const needed = storeOf(resource);
    if (!this.hasStore(needed)) return false;

    // A part load is accepted and the remainder spills. The carrier is already
    // standing on the yard with the goods in its arms, and sending it home
    // still holding them needs a state the worker loop does not have. The
    // spill is at most a few units, and only on the delivery that fills the
    // last square -- by which point the player has been warned.
    const room = this.roomFor(resource);
    const put = Math.min(amount, room);
    if (put <= 0) {
      const where = STORE_LABELS[needed];
      this.notify(
        t('notice.storeFullPut', { where, resource: tn(`res.${resource}`, 2) }),
        'warn');
      return false;
    }
    this.stock[resource] += put;
    this.ledger.recordProduced(resource, put);
    return true;
  }

  /** Take goods out of store, recording it as consumption. */
  consume(resource: Resource, amount: number): boolean {
    if (this.stock[resource] < amount) return false;
    this.stock[resource] -= amount;
    this.ledger.recordConsumed(resource, amount);
    return true;
  }

  /** Food eaten per minute at the current population and ration level. */
  get foodDemandPerMin(): number {
    return this.population * RATIONS[this.rations].rate;
  }

  /** Minutes of food left at the current net rate, or null if not shrinking. */
  get foodMinutesLeft(): number | null {
    const net = this.ledger.producedPerMin('bread')
      + this.ledger.producedPerMin('cheese')
      + this.ledger.producedPerMin('apples')
      - this.foodDemandPerMin;
    if (net >= -0.01) return null;
    return this.totalFood / -net;
  }

  addBuilding(name: string, x: number, z: number, turn = 0): PlacedBuilding {
    const def = BUILDINGS[name];
    const b: PlacedBuilding = {
      id: this.nextId++, name, def, x, z, staff: 0, held: {}, hp: buildingHp(def),
      ...(turn ? { turn } : {}),
    };
    this.buildings.push(b);
    return b;
  }

  removeBuilding(b: PlacedBuilding): void {
    const i = this.buildings.indexOf(b);
    if (i >= 0) {
      this.idle += b.staff;
      this.buildings.splice(i, 1);
    }
  }

  /**
   * Population, food, taxes and popularity.
   *
   * Popularity eases toward a target rather than snapping to it, so a bad
   * decision shows as a slide you can still correct.
   */
  tickEconomy(dt: number): void {
    this.elapsed += dt;
    this.ledger.advance(dt);

    const ration = RATIONS[this.rations];
    const tax = TAX_LEVELS[this.taxLevel];

    // --- eating ---
    let starving = false;
    if (ration.rate > 0 && this.population > 0) {
      this.foodDebt += (this.population * ration.rate * dt) / 60;
      while (this.foodDebt >= 1) {
        const available = FOOD_RESOURCES.filter(f => this.stock[f] > 0);
        if (available.length === 0) { starving = true; this.foodDebt = 0; break; }
        const pick = available[Math.floor(Math.random() * available.length)];
        this.consume(pick, 1);
        this.foodDebt -= 1;
      }
    }

    // --- taxes ---
    if (tax.gold < 0 && this.population > 0) {
      // A bribe: paid out of the treasury while there is anything in it.
      this.goldDebt += (this.population * -tax.gold * dt) / 60;
      const whole = Math.min(Math.floor(this.goldDebt), this.gold);
      if (whole > 0) { this.gold -= whole; this.goldDebt -= whole; }
      if (this.gold <= 0) this.goldDebt = 0;
    } else if (tax.gold > 0 && this.population > 0) {
      // A gallows frightens people into paying more -- the other half of the
      // popularity it costs. No fear building, and the multiplier is 1.
      const fearMult = this.fearEffect?.taxMultiplier ?? 1;
      this.goldDebt += (this.population * tax.gold * fearMult * dt) / 60;
      const whole = Math.floor(this.goldDebt);
      if (whole > 0) { this.gold += whole; this.goldDebt -= whole; }
    }

    // --- ale ---
    // Inns serve whoever they can reach, for as long as the ale lasts.
    let aleTarget = 0;
    const capacity = this.innCapacity;
    if (capacity > 0 && this.population > 0) {
      const served = Math.min(this.population, capacity);
      this.aleDebt += (served * ALE_PER_PERSON_PER_MIN * dt) / 60;
      const whole = Math.floor(this.aleDebt);
      if (whole > 0) {
        const drunk = this.drawAle(whole);
        this.aleDebt -= drunk;
        if (drunk < whole) this.aleDebt = 0;      // barrels are dry
      }
      // Coverage depends on ale being AT the inn, not merely in the stockpile:
      // the drayman has to have carried it there first.
      if (this.aleInInns > 0) aleTarget = served / this.population;
    }
    this.aleCoverage += (aleTarget - this.aleCoverage) * Math.min(1, dt * 0.25);

    // --- hunger ---
    const empty = this.totalFood <= 0 ? 1 : 0;
    this.hunger += (empty - this.hunger) * Math.min(1, dt * 0.35);

    // --- popularity ---
    // Accumulates rather than easing to a target: the modifiers are a rate.
    this.popularity = Math.max(0, Math.min(100,
      this.popularity + (this.popularityRate * dt) / 60));

    // --- population drift ---
    const room = this.housing - this.population;
    if (this.popularity > 52 && room > 0) {
      if (Math.random() < dt * (this.popularity - 50) * 0.012) {
        this.population += 1;
        this.idle += 1;
      }
    } else if (this.popularity < 45 && this.population > 0) {
      // Leaving is slower than arriving on purpose. Now that popularity
      // travels the whole scale rather than parking at a target, a town dips
      // below 45 on the way to somewhere better -- and at the old rate a dip
      // to 30 emptied eight people in forty seconds, which is a death spiral
      // rather than a warning.
      if (Math.random() < dt * (50 - this.popularity) * 0.004) {
        this.population -= 1;
        if (this.idle > 0) this.idle -= 1;
        else this.layOffOne();
      }
    }

    this.tickTrade(dt);

    if (starving) this.notify(t('notice.starving'), 'warn');
  }

  /** Pull a worker off a building when the population shrinks below staffing. */
  private layOffOne(): void {
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      const b = this.buildings[i];
      if (b.staff > 0) { b.staff -= 1; return; }
    }
  }

  /** Fill vacant jobs from the idle pool, nearest-built first. */
  assignWorkers(): void {
    for (const b of this.buildings) {
      while (b.staff < b.def.workers && this.idle > 0) {
        b.staff += 1;
        this.idle -= 1;
      }
    }
  }
}
