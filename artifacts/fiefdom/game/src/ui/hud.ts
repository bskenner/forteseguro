import { fullscreenAvailable, isFullscreen, toggleFullscreen, onFullscreenChange }
  from './fullscreen';
import { isTouchUi } from './touch';
import {
  BUILDINGS, BUILD_MENU, PRICES, RATIONS, RATION_LEVELS, TAX_ORDER,
  RESOURCE_LABELS, ALL_RESOURCES, RESOURCE_BAR, FOOD_RESOURCES, goodName,
  SOLDIER_TYPES, SOLDIER_ORDER, SPEED_LEVELS, SPRITE_STANDIN, storeSquare,
  TURNABLE,
  type RationLevel, type Resource,
} from '../game/defs';
import type { GameState } from '../game/state';
import { NOTICE_LIFE_MS } from '../game/state';
import { readGraphicsMode, GRAPHICS_MODES, GRAPHICS_EVENT } from '../engine/quality';
import type { Placement } from '../game/placement';
import type { Audio } from '../engine/audio';
import { t as tr, tn, LOCALE_EVENT } from '../i18n';

/**
 * A good's name for a COUNT of it: "1 bow", "2 bows".
 *
 * Only kit needs it -- the bulk goods are mass nouns and read the same either
 * way ("2 wood"), whereas a recruit is issued exactly one of a countable thing
 * and "1 bows" looks like a bug in the panel.
 */
const one = goodName;

/** The views the right-hand panel can show, in dropdown order. */
const VIEW_IDS = ['food', 'popularity', 'production', 'barracks', 'market'] as const;
type ViewName = typeof VIEW_IDS[number];
const VIEW_KEYS: Record<ViewName, string> = {
  food: 'hud.viewFood',
  popularity: 'hud.viewPopularity',
  production: 'hud.viewProduction',
  barracks: 'hud.viewBarracks',
  market: 'hud.viewMarket',
};

const CSS = `
:root {
  --panel: rgba(24, 19, 12, .93);
  --edge: rgba(196, 162, 96, .34);
  --ink: #ecdfc2;
  --gold: #f0c869;
  --warn: #e2794f;
  --good: #8fbf6a;
}
#ui, #ui * { box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
#ui { position: fixed; inset: 0; pointer-events: none; color: var(--ink); font-size: 12px; }
#ui .panel {
  background: var(--panel); border: 1px solid var(--edge); border-radius: 5px;
  box-shadow: 0 4px 18px rgba(0,0,0,.5); pointer-events: auto;
}

#topbar {
  /* Pinned BETWEEN the side panels rather than centred on the viewport.
     Centring plus a vw-based max-width is fragile: the arithmetic has to be
     re-derived every time a side panel changes width, and it silently starts
     overlapping when one grows. Anchoring to both edges cannot drift. */
  position: absolute; top: 10px; left: 214px; right: 282px;
  display: flex; flex-wrap: wrap; justify-content: center; gap: 2px 0;
  padding: 7px 10px; align-items: center;
}
#topbar .res { display: flex; align-items: baseline; gap: 5px; padding: 0 8px;
  cursor: pointer; border-radius: 3px; transition: background .12s; }
#topbar .res:hover { background: rgba(240,200,105,.14); }
#topbar .res + .res { border-left: 1px solid rgba(196,162,96,.16); }

/* Resource history chart, opened by clicking a bar chip. */
#chart { position: fixed; inset: 0; z-index: 55; display: grid; place-items: center;
  background: rgba(8,8,7,.72); backdrop-filter: blur(2px); pointer-events: auto; }
#chart .cbox { width: min(560px, 94vw); background: rgba(24,19,12,.98);
  border: 1px solid rgba(196,162,96,.34); border-radius: 8px;
  box-shadow: 0 14px 46px rgba(0,0,0,.6); padding: 14px 16px 12px; }
#chart .chead { display: flex; align-items: center; gap: 10px; margin-bottom: 6px;
  flex-wrap: wrap; }
#chart .ct { font-size: 15px; font-weight: 600; color: var(--gold); letter-spacing: .04em; }
#chart .clegs { display: flex; gap: 12px; }
#chart .cleg { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; opacity: .82; }
#chart .cleg i { width: 11px; height: 3px; border-radius: 2px; display: inline-block; }
#chart .cnow { margin-left: auto; font-size: 12px; opacity: .85; white-space: nowrap; }
#chart .cnow b { color: var(--gold); font-variant-numeric: tabular-nums; }
#chart .cnow b.up { color: #8fbf6a; }
#chart .cnow b.dn { color: #e2794f; }
#chart .cbetween { fill: rgba(143,191,106,.10); stroke: none; }
#chart .cx { width: 26px; height: 26px; padding: 0; font: inherit; cursor: pointer;
  color: var(--ink); background: rgba(60,48,28,.7); border: 1px solid var(--edge);
  border-radius: 4px; }
#chart .cx:hover { border-color: var(--gold); }
#chart .cempty { padding: 28px 8px; text-align: center; font-size: 12px; opacity: .6; }
#chart .csvg { display: block; height: 250px; }
#chart .cgrid { stroke: rgba(196,162,96,.14); stroke-width: 1; }
#chart .czero { stroke: rgba(236,223,194,.4); stroke-width: 1.5; stroke-dasharray: 4 3; }
#chart .cyl { fill: rgba(236,223,194,.55); font-size: 10px; text-anchor: end;
  font-family: ui-monospace, monospace; }
#chart .cxl { fill: rgba(236,223,194,.55); font-size: 10px; font-family: ui-monospace, monospace; }
#chart .carea { fill: rgba(240,200,105,.12); stroke: none; }
#chart .cline { fill: none; stroke: var(--gold); stroke-width: 2;
  stroke-linejoin: round; stroke-linecap: round; }
#topbar .res .n { color: var(--gold); font-weight: 600; font-variant-numeric: tabular-nums; }
#topbar .res .k { opacity: .62; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; }

/* Left-hand column, same reasoning as the right: both panels live in flow, so
   the build menu growing can never land on top of the stats panel. It used to
   be anchored to the bottom with no top bound, and once the castle and siege
   groups were added it was taller than the window and ran up over the food
   and popularity rows. */
#leftcol { position: absolute; left: 12px; top: 10px; bottom: 12px;
  display: flex; flex-direction: column; align-items: flex-start; gap: 8px;
  pointer-events: none; }
#leftcol > * { pointer-events: auto; }
#stats { padding: 9px 11px; min-width: 190px; flex: 0 0 auto; }
#stats .row { display: flex; justify-content: space-between; gap: 14px; line-height: 1.65; }
#stats .row.hist { cursor: pointer; border-radius: 3px; margin: 0 -5px; padding: 0 5px; }
#stats .row.hist:hover { background: rgba(196,162,96,.12); }
#stats .row b { color: var(--gold); font-weight: 600; font-variant-numeric: tabular-nums; }
#stats .bar { height: 5px; background: rgba(255,255,255,.10); border-radius: 3px; margin-top: 5px; overflow: hidden; }
#stats .bar i { display: block; height: 100%; background: var(--good); transition: width .3s, background .3s; }

/* The build menu, Stronghold-style: a bar of categories with one open at a
   time. Every building laid out at once wanted 729px of column -- taller than
   most windows -- and buried the four you actually use under a scroll. */
#buildwrap { margin-top: auto; display: flex; flex-direction: column;
  align-items: flex-start; gap: 6px; min-height: 0; }

#buildbar { padding: 6px; width: 232px; flex: 0 0 auto;
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
#buildbar button { position: relative; pointer-events: auto; cursor: pointer;
  background: rgba(255,255,255,.045); color: var(--ink);
  border: 1px solid rgba(196,162,96,.20); border-radius: 3px;
  padding: 7px 2px 5px; font-size: 10px; letter-spacing: .02em; }
#buildbar button:hover { background: rgba(255,255,255,.11); border-color: rgba(196,162,96,.45); }
#buildbar button.open { background: rgba(240,200,105,.20); border-color: var(--gold); color: #fff; }
/* The digit shortcut, on the button that uses it. A key nobody can see is a
   key nobody presses. */
#buildbar button i { position: absolute; top: 1px; left: 3px;
  font-style: normal; font-size: 8px; opacity: .42; }

#buildmenu { padding: 8px; width: 232px; flex: 0 1 auto;
  min-height: 0; overflow-y: auto; }
#buildmenu.hidden { display: none; }
#buildmenu .items { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
#buildmenu button {
  pointer-events: auto; cursor: pointer; text-align: center;
  display: flex; flex-direction: column; align-items: center; gap: 1px;
  background: rgba(255,255,255,.045); color: var(--ink);
  border: 1px solid rgba(196,162,96,.20); border-radius: 3px;
  padding: 4px 3px 5px; font-size: 10.5px; line-height: 1.25;
}
#buildmenu button:hover { background: rgba(255,255,255,.11); border-color: rgba(196,162,96,.45); }
#buildmenu button.on { background: rgba(240,200,105,.20); border-color: var(--gold); color: #fff; }
#buildmenu button.poor { opacity: .42; }
#buildmenu button canvas { display: block; width: 46px; height: 34px; }
#buildmenu button .c { font-size: 9px; opacity: .62; }
/* How many you already have, top-right of the tile. */
#buildmenu button { position: relative; }
#buildmenu button .n {
  position: absolute; top: 2px; right: 3px; min-width: 13px; padding: 0 3px;
  font-size: 9px; line-height: 13px; text-align: center; border-radius: 7px;
  background: rgba(240,200,105,.22); color: var(--gold); font-weight: 600;
  font-variant-numeric: tabular-nums; }
#buildmenu button.on .n { background: rgba(0,0,0,.35); color: #fff; }
/* The turn mark: this one can be set down facing any of four ways. */
#buildmenu button .t {
  position: absolute; top: 2px; left: 4px; font-size: 11px; line-height: 13px;
  color: var(--gold); opacity: .75; }

#buildbar button.demolish { grid-column: 1 / -1; color: #e8b9a4; }
#buildbar button.demolish:hover { border-color: rgba(226,121,79,.6); }
#buildbar button.demolish.on {
  background: rgba(226,121,79,.26); border-color: var(--warn); color: #fff; }
#buildmenu::-webkit-scrollbar { width: 7px; }
#buildmenu::-webkit-scrollbar-thumb { background: rgba(196,162,96,.30); border-radius: 4px; }
#buildmenu::-webkit-scrollbar-track { background: transparent; }

/* Shrinkable rather than fixed. Rations and taxes are the part that must stay
   reachable; the key hints below them can scroll, and do on a short window now
   that the minimap wants a share of the column. */
#controls { padding: 9px 11px; width: 218px; margin-top: auto;
  flex: 0 1 auto; min-height: 108px; overflow-y: auto; }
#controls .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: .08em;
  opacity: .58; margin-bottom: 4px; font-weight: 600; }
#controls .seg { display: flex; gap: 3px; margin-bottom: 9px; }
#controls .hintbar { display: flex; justify-content: space-between;
  cursor: pointer; pointer-events: auto; }
#controls .hintbar:hover { opacity: .9; }
#controls .hintbar .tw { font-weight: 400; letter-spacing: 0;
  text-transform: none; opacity: .7; }
#controls .hint.hidden { display: none; }
#controls .seg button {
  flex: 1; pointer-events: auto; cursor: pointer; padding: 4px 0; font-size: 10px;
  background: rgba(255,255,255,.045); color: var(--ink);
  border: 1px solid rgba(196,162,96,.20); border-radius: 3px;
}
#controls .seg button.on { background: rgba(240,200,105,.22); border-color: var(--gold); color: #fff; }
#controls .seg button:disabled { opacity: .35; cursor: default; }
#controls .hint { font-size: 10px; opacity: .55; line-height: 1.5; }

#market { padding: 9px 11px; width: 392px; display: none;
  flex: 2 1 auto; min-height: 220px; overflow-y: auto; }
#market.open { display: block; }
#market .r { display: grid;
  grid-template-columns: 1fr auto auto auto auto auto auto;
  gap: 3px; align-items: center; line-height: 1.7; }
#market .r > span.nm { font-size: 11px; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; }
#market .modes { display: flex; gap: 2px; }
#market .modes button { padding: 2px 5px; font-size: 9px; min-width: 22px; }
#market .modes button.on { background: rgba(240,200,105,.26); border-color: var(--gold); color: #fff; }
#market .thr { display: flex; align-items: center; gap: 2px; }
#market .thr b { min-width: 22px; text-align: right; font-size: 10px;
  color: var(--gold); font-variant-numeric: tabular-nums; }
#market .thr button { padding: 1px 5px; font-size: 10px; }
#market .head { display: grid;
  grid-template-columns: 1fr auto auto auto auto auto auto;
  gap: 3px; font-size: 9px; opacity: .5; text-transform: uppercase;
  letter-spacing: .05em; margin-bottom: 3px; }
#market .head span { text-align: center; }
#market .head span:first-child { text-align: left; }
#market .lvl { display: flex; align-items: center; gap: 1px; }
#market .lvl b { min-width: 24px; text-align: center; font-size: 10px;
  font-variant-numeric: tabular-nums; }
#market .lvl button { padding: 1px 4px; font-size: 10px; }
#market .tog { padding: 2px 6px; font-size: 9px; min-width: 30px; }
#market .tog.on { border-color: var(--gold); color: #fff; }
#market .tog.buy.on { background: rgba(120,170,220,.26); }
#market .tog.sell.on { background: rgba(240,200,105,.26); }
#market .lvl b.off { opacity: .3; }
#market .warn { color: var(--warn); font-size: 10px; margin-bottom: 6px; }
#market .totals { border-top: 1px solid rgba(196,162,96,.16); margin-top: 7px;
  padding-top: 6px; display: flex; justify-content: space-between; font-size: 11px; }
#market button { pointer-events: auto; cursor: pointer; font-size: 10px; padding: 2px 7px;
  background: rgba(255,255,255,.05); color: var(--ink);
  border: 1px solid rgba(196,162,96,.22); border-radius: 3px; }
#market button:hover { background: rgba(255,255,255,.13); }
#market h4 { margin: 0 0 6px; font-size: 10px; letter-spacing: .09em;
  text-transform: uppercase; opacity: .58; }

/* Right-hand column. Both panels live in flow here, so one growing can never
   land on top of the other -- which is exactly what happened when the ale
   block made the stats panel taller than the market's hard-coded offset. */
#rightcol { position: absolute; right: 12px; top: 10px; bottom: 12px;
  display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
  pointer-events: none; }
#rightcol > * { pointer-events: auto; }
/* Both scrollable with a floor, so neither can starve the other. The stats
   panel is ~23 rows once the popularity breakdown is open; left un-capped it
   squeezed the market down to a single visible row. */
/* One right-hand panel, one view at a time. Everything used to be on screen
   at once and the two large panels fought over the same column. */
/* The floor matters: the minimap and the controls below are both fixed-height,
   and without it a short window squeezed this to 18px of unreadable stub. */
#rightpanel { width: 268px; display: flex; flex-direction: column;
  min-height: 140px; flex: 1 1 auto; padding: 8px 9px; overflow-y: auto; }
#rightpanel.wide { width: 392px; }
#rightpanel.hidden { display: none; }
#rightpanel .head { display: flex; gap: 6px; align-items: center;
  margin-bottom: 7px; flex: 0 0 auto; }
#rightpanel select {
  flex: 1; pointer-events: auto; cursor: pointer;
  background: rgba(255,255,255,.06); color: var(--ink);
  border: 1px solid rgba(196,162,96,.28); border-radius: 3px;
  padding: 3px 5px; font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
#rightpanel select:focus { outline: 1px solid var(--gold); }
#rightpanel .head button {
  pointer-events: auto; cursor: pointer; padding: 3px 7px; font-size: 11px;
  background: rgba(255,255,255,.05); color: var(--ink);
  border: 1px solid rgba(196,162,96,.22); border-radius: 3px;
}
#rightpanel .view { display: none; overflow-y: auto; min-height: 0; flex: 1 1 auto; }
#rightpanel .view.on { display: block; }

#rightpanel h4 { margin: 7px 0 5px; font-size: 10px; letter-spacing: .09em;
  text-transform: uppercase; opacity: .58; font-weight: 600; }
#rightpanel h4:first-child { margin-top: 0; }
#rightpanel .food { border-bottom: 1px solid rgba(196,162,96,.16);
  padding-bottom: 7px; margin-bottom: 7px; }
#rightpanel .fr { display: flex; justify-content: space-between; line-height: 1.7; }
#rightpanel .fr b { font-variant-numeric: tabular-nums; }
#rightpanel .g { color: var(--good); }
#rightpanel .w { color: var(--warn); }
#rightpanel .n { color: var(--gold); }
#rightpanel .dim { opacity: .45; }
#rightpanel table { width: 100%; border-collapse: collapse; }
#rightpanel td { padding: 1px 0; font-size: 11px; font-variant-numeric: tabular-nums; }
#rightpanel td.r { text-align: right; width: 46px; }
#rightpanel td.name { opacity: .82; }
#rightpanel .hint { font-size: 10px; opacity: .5; margin-top: 6px; line-height: 1.45; }
/* Soldier rows need their own grid. Reusing #market .r crammed name, price,
   count and button into one column with no gaps.

   Two rows, not one. The price is the longest thing in a soldier row and the
   only one that grows without limit -- "55g + 1 pike + 1 armour" is half again
   the width of "20g + 1 spear" -- so on one line it pushed the Recruit button
   off the side of a 268px panel the moment a unit wanted two pieces of kit.
   Under the name it can be as long as it likes and wrap if it must. */
#view-barracks .r { display: grid;
  grid-template-columns: minmax(0, 1fr) 24px 58px;
  grid-template-areas: "nm v btn" "cost cost btn";
  column-gap: 8px; row-gap: 1px; align-items: center;
  padding: 4px 0; border-bottom: 1px solid rgba(196,162,96,.12); }
#view-barracks .r > .nm { grid-area: nm; font-size: 11px; }
#view-barracks .r > .c { grid-area: cost; font-size: 10px; opacity: .72; }
#view-barracks .r > .v { grid-area: v; font-size: 11px; text-align: right;
  color: var(--gold); }
#view-barracks .r > button { grid-area: btn; }
#view-barracks .tog { padding: 3px 6px; font-size: 10px; width: 100%; }
#view-barracks .tog.poor { opacity: .40; }
#view-barracks .row { display: flex; justify-content: space-between;
  margin-top: 8px; font-size: 11px; }
#view-barracks .warn { font-size: 11px; color: var(--warn); margin-bottom: 6px; }
#rightpanel .pf { display: flex; justify-content: space-between; line-height: 1.6;
  font-size: 11px; }
#rightpanel .pf span { opacity: .82; }
#rightpanel .pf b { font-variant-numeric: tabular-nums; min-width: 34px; text-align: right; }
#rightpanel .pf.zero { opacity: .38; }
#rightpanel .pf.total { border-top: 1px solid rgba(196,162,96,.16);
  margin-top: 4px; padding-top: 4px; }
#rightpanel .pf.total b { color: var(--gold); }
#market .warn { color: var(--warn); font-size: 10px; margin-bottom: 6px; }
#market .totals { border-top: 1px solid rgba(196,162,96,.16); margin-top: 7px;
  padding-top: 6px; display: flex; justify-content: space-between; font-size: 11px; }
#market .r { display: grid;
  grid-template-columns: 1fr auto auto auto auto auto auto;
  gap: 3px; align-items: center; line-height: 1.7; }
#market .r > span.nm { font-size: 11px; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; }
#market .modes { display: flex; gap: 2px; }
#market .modes button { padding: 2px 5px; font-size: 9px; min-width: 22px; }
#market .modes button.on { background: rgba(240,200,105,.26); border-color: var(--gold); color: #fff; }
#market .thr { display: flex; align-items: center; gap: 2px; }
#market .thr b { min-width: 22px; text-align: right; font-size: 10px;
  color: var(--gold); font-variant-numeric: tabular-nums; }
#market .thr button { padding: 1px 5px; font-size: 10px; }
#market .head { display: grid;
  grid-template-columns: 1fr auto auto auto auto auto auto;
  gap: 3px; font-size: 9px; opacity: .5; text-transform: uppercase;
  letter-spacing: .05em; margin-bottom: 3px; }
#market .head span { text-align: center; }
#market .head span:first-child { text-align: left; }
#market .lvl { display: flex; align-items: center; gap: 1px; }
#market .lvl b { min-width: 24px; text-align: center; font-size: 10px;
  font-variant-numeric: tabular-nums; }
#market .lvl button { padding: 1px 4px; font-size: 10px; }
#market .tog { padding: 2px 6px; font-size: 9px; min-width: 30px; }
#market .tog.on { border-color: var(--gold); color: #fff; }
#market .tog.buy.on { background: rgba(120,170,220,.26); }
#market .tog.sell.on { background: rgba(240,200,105,.26); }
#market .lvl b.off { opacity: .3; }
#market .warn { color: var(--warn); font-size: 10px; margin-bottom: 6px; }
#market .totals { border-top: 1px solid rgba(196,162,96,.16); margin-top: 7px;
  padding-top: 6px; display: flex; justify-content: space-between; font-size: 11px; }
#market button { pointer-events: auto; cursor: pointer; font-size: 10px; padding: 2px 7px;
  background: rgba(255,255,255,.05); color: var(--ink);
  border: 1px solid rgba(196,162,96,.22); border-radius: 3px; }
#market button:hover { background: rgba(255,255,255,.13); }
#market h4 { margin: 0 0 6px; font-size: 10px; letter-spacing: .09em;
  text-transform: uppercase; opacity: .58; }

/* Right-hand column. Both panels live in flow here, so one growing can never
   land on top of the other -- which is exactly what happened when the ale
   block made the stats panel taller than the market's hard-coded offset. */
#rightcol { position: absolute; right: 12px; top: 10px; bottom: 12px;
  display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
  pointer-events: none; }
#rightcol > * { pointer-events: auto; }
/* Both scrollable with a floor, so neither can starve the other. The stats
   panel is ~23 rows once the popularity breakdown is open; left un-capped it
   squeezed the market down to a single visible row. */
#stats2 { padding: 9px 11px; width: 258px;
  flex: 1 1 auto; min-height: 130px; overflow-y: auto; }
#stats2 h4 { margin: 0 0 6px; font-size: 10px; letter-spacing: .09em;
  text-transform: uppercase; opacity: .58; }
#stats2 .food { border-bottom: 1px solid rgba(196,162,96,.16);
  padding-bottom: 7px; margin-bottom: 7px; }
#stats2 .fr { display: flex; justify-content: space-between; line-height: 1.7; }
#stats2 .fr b { font-variant-numeric: tabular-nums; }
#stats2 .g { color: var(--good); }
#stats2 .w { color: var(--warn); }
#stats2 .n { color: var(--gold); }
#stats2 table { width: 100%; border-collapse: collapse; }
#stats2 td { padding: 1px 0; font-size: 11px; font-variant-numeric: tabular-nums; }
#stats2 td.r { text-align: right; width: 46px; }
#stats2 td.name { opacity: .82; }
#stats2 .dim { opacity: .40; }
#stats2 .hint { font-size: 10px; opacity: .5; margin-top: 6px; line-height: 1.45; }
#stats2 .pop { border-top: 1px solid rgba(196,162,96,.16); margin-top: 7px; padding-top: 6px; }
#stats2 .pf { display: flex; justify-content: space-between; line-height: 1.6;
  font-size: 11px; }
#stats2 .pf span { opacity: .82; }
#stats2 .pf b { font-variant-numeric: tabular-nums; min-width: 34px; text-align: right; }
#stats2 .pf.zero { opacity: .38; }
#stats2 .pf.total { border-top: 1px solid rgba(196,162,96,.16);
  margin-top: 4px; padding-top: 4px; }
#stats2 .pf.total b { color: var(--gold); }

/* The paused banner. Centred on the viewport like the notices rather than
   pinned between the side panels, because the phone layout hides those panels
   and stretches the resource ticker across the whole width. */
/* The top offset here is a first-frame fallback only -- update() anchors the
   banner to the measured bottom of the resource bar, which wraps to a second
   line at some widths. */
#paused { position: absolute; top: 52px; left: 50%; transform: translateX(-50%);
  display: none; pointer-events: none; }
#paused.on { display: block; }
#paused span { display: block; padding: 4px 15px; border-radius: 3px;
  font-size: 11px; letter-spacing: .22em; text-transform: uppercase;
  font-weight: 600; color: var(--gold); background: rgba(24,19,12,.93);
  border: 1px solid rgba(240,200,105,.45); }

#notices { position: absolute; left: 50%; bottom: 74px; transform: translateX(-50%);
  display: flex; flex-direction: column; gap: 4px; align-items: center; }
#notices div { padding: 5px 11px; border-radius: 3px; font-size: 11px;
  background: rgba(24,19,12,.93); border: 1px solid var(--edge); }
#notices div.warn { color: var(--warn); border-color: rgba(226,121,79,.45); }
/* A notice that knows where it happened takes the click that goes there. The
   rest stay transparent to the pointer: #ui is pointer-events:none precisely
   so the map underneath a message is still the map. */
#notices div.go { pointer-events: auto; cursor: pointer; padding-right: 22px;
  position: relative; }
#notices div.go::after { content: '\\27A4'; position: absolute; right: 8px;
  top: 50%; transform: translateY(-50%); font-size: 9px; opacity: .55; }
#notices div.go:hover { border-color: var(--gold); }
#notices div.go:hover::after { opacity: 1; }

/* Narrow windows: the panels are sized for a desktop, and at laptop widths
   they otherwise overlap each other and cover the map. */
@media (max-width: 1000px) {
  #ui { font-size: 11px; }
  #buildbar, #buildmenu { width: 186px; padding: 6px; }
  #buildmenu button { font-size: 10px; padding: 3px 2px 4px; }
  #buildmenu button canvas { width: 38px; height: 28px; }
  #controls { width: 178px; padding: 7px 8px; }
  #stats { min-width: 154px; padding: 7px 9px; }
  #topbar { padding: 5px 6px; }
  #topbar .res { padding: 0 5px; }
  #topbar .res .k { display: none; }
  /* the trade table needs its columns; never squeeze it below this */
  #rightcol { right: 6px; }
  #leftcol { left: 6px; }
  #market { width: 330px; }
  #stats2 { width: 210px; padding: 7px 8px; }
}
@media (max-height: 780px) {
  #buildmenu .items { gap: 3px; }
  #buildmenu button canvas { width: 38px; height: 28px; }
  #controls .seg { margin-bottom: 6px; }
}

/* Minimap. Sits above the controls in the right-hand column. */
#minimap { padding: 7px; flex: 0 0 auto; }
/* Square by its own 200x200 intrinsic size, but never so tall on a short
   window that it starves the panel above it. */
#minimap canvas { display: block; width: min(100%, 22vh); height: auto;
  margin: 0 auto; cursor: crosshair; border-radius: 3px;
  background: #14110c; image-rendering: pixelated; }
#minimap.hidden { display: none; }

/* What the cursor is over. */
#tip { position: absolute; display: none; pointer-events: none; max-width: 260px;
  padding: 5px 9px 6px; border-radius: 4px; background: rgba(24,19,12,.96);
  border: 1px solid rgba(196,162,96,.42); box-shadow: 0 3px 12px rgba(0,0,0,.5);
  transform: translate(14px, 14px); }
#tip .t { font-size: 11.5px; font-weight: 600; color: var(--gold); }
#tip .t.foe { color: var(--warn); }
#tip .s { font-size: 10px; opacity: .72; line-height: 1.5; margin-top: 2px; }

/* Trouble markers floating over the buildings they belong to. */
#flags { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
#flags .f {
  position: absolute; transform: translate(-50%, -100%);
  padding: 2px 7px 3px; border-radius: 9px; white-space: nowrap;
  font-size: 10px; line-height: 1.35; font-weight: 600; letter-spacing: .02em;
  background: rgba(30,22,12,.94); border: 1px solid var(--warn); color: #ffc9ab;
  box-shadow: 0 2px 8px rgba(0,0,0,.55);
}
#flags .f::after {
  content: ''; position: absolute; left: 50%; bottom: -4px; width: 6px; height: 6px;
  transform: translateX(-50%) rotate(45deg);
  background: rgba(30,22,12,.94);
  border-right: 1px solid var(--warn); border-bottom: 1px solid var(--warn);
}

#ghost { position: absolute; padding: 4px 8px; font-size: 11px; border-radius: 3px;
  background: rgba(24,19,12,.93); border: 1px solid var(--edge);
  transform: translate(-50%, -160%); display: none; white-space: nowrap; }
#ghost.bad { color: var(--warn); border-color: rgba(226,121,79,.5); }

/* ---- Phone layout: canvas first, everything else on demand --------------
   A phone is too narrow to wear the desktop's four always-open panel columns
   at once; together they leave a letterbox of actual game. So on a phone the
   columns are emptied into bottom sheets that open ONE AT A TIME over a dimming
   scrim, and the only permanent chrome is a slim resource ticker at the top and
   the thumb bar at the bottom. Which device is a "phone" is decided in main.ts
   by the SMALLEST viewport edge, not the width, so a handset stays in this mode
   when it is turned on its side (a tablet's short edge is still wider than any
   phone's long one). */

/* The positioned columns are emptied by enablePhoneLayout(); hide the shells. */
html.phone #leftcol, html.phone #rightcol { display: none; }

/* Resources become a one-line ticker pinned to the top, swipeable when the
   goods outrun the width. Population and popularity are prepended in code. */
html.phone #topbar {
  top: 0; left: 0; right: 0;
  border-radius: 0; border-width: 0 0 1px 0;
  flex-wrap: nowrap; justify-content: flex-start; gap: 0;
  overflow-x: auto; overflow-y: hidden; -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  padding: calc(4px + env(safe-area-inset-top)) 8px 4px;
}
html.phone #topbar::-webkit-scrollbar { display: none; }
html.phone #topbar .res { flex: 0 0 auto; padding: 0 7px; gap: 4px; }
/* Population and popularity lead the ticker, marked off from the goods. */
html.phone #topbar .res.stat .n { color: var(--ink); }
html.phone #topbar .res.stat + .res { border-left-color: rgba(196,162,96,.4); }

/* The scrim dims the game behind an open sheet and closes it when tapped. */
#scrim { position: fixed; inset: 0; z-index: 38; background: rgba(0,0,0,.45);
  opacity: 0; pointer-events: none; transition: opacity .2s; }
#scrim.open { opacity: 1; pointer-events: auto; }

/* A sheet rises from the bottom, above the scrim but below the thumb bar so the
   bar stays live to switch sheets or the scrim to dismiss. */
html.phone .sheet {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 40;
  display: flex; flex-direction: column; max-height: 70vh;
  background: rgba(20,16,10,.985); border-top: 1px solid var(--edge);
  border-radius: 16px 16px 0 0; box-shadow: 0 -8px 30px rgba(0,0,0,.55);
  transform: translateY(106%); transition: transform .24s ease;
  pointer-events: auto;
}
html.phone .sheet.open { transform: translateY(0); }
html.phone .sheet .grab { flex: 0 0 auto; align-self: center; width: 42px; height: 4px;
  margin: 9px 0 5px; border-radius: 3px; background: rgba(196,162,96,.55); }
html.phone .sheet .sheet-body {
  overflow-y: auto; -webkit-overflow-scrolling: touch;
  padding: 2px 10px calc(74px + env(safe-area-inset-bottom));  /* clear the bar */
  display: flex; flex-direction: column; gap: 10px; align-items: stretch;
}

/* Panels drop their fixed widths and fill the sheet. */
html.phone .sheet #stats,
html.phone .sheet #controls,
html.phone .sheet #rightpanel,
html.phone .sheet #buildwrap,
html.phone .sheet #buildbar,
html.phone .sheet #buildmenu,
html.phone .sheet #market {
  position: static; width: auto; max-width: none; min-width: 0; margin: 0;
  flex: 0 0 auto; max-height: none;
}
html.phone .sheet #buildwrap { gap: 8px; }
html.phone .sheet #buildbar { grid-template-columns: repeat(3, 1fr); }
html.phone .sheet #buildmenu .items { grid-template-columns: repeat(3, 1fr); }
html.phone .sheet #buildmenu button canvas { width: 100%; height: 40px; }
/* The panel's own close button is redundant once the whole sheet closes. */
html.phone .sheet #rightpanel .head button { display: none; }
html.phone .sheet #rightpanel select { flex: 1; }
html.phone .sheet #minimap { padding: 4px; }
html.phone .sheet #minimap canvas { width: min(92vw, 56vh); }

/* The thumb bar floats above scrim and sheets so it can always switch them. */
html.phone #pad { z-index: 44; }
/* Nothing needs the touch layout's up-shifted UI once panels are sheets. The
   extra class outweighs the touch rule that lifts #ui by 64px, which is injected
   later (from touch.ts) and would otherwise win the specificity tie. */
html.phone.touch #ui { bottom: 0; }
`;

/** Where the edge-scrolling preference is kept, alongside the audio ones. */
const EDGE_SCROLL_KEY = 'fiefdom.edgescroll';

export class Hud {
  /**
   * Whether shoving the pointer at the edge of the screen pans the map.
   *
   * Read by the frame loop. Defaults to on -- it is what an RTS does -- and is
   * remembered per browser.
   */
  edgeScroll = (() => {
    try { return (localStorage.getItem(EDGE_SCROLL_KEY) ?? '1') === '1'; }
    catch { return true; }
  })();

  private root: HTMLElement;
  private topbar!: HTMLElement;
  private stats!: HTMLElement;
  private buildPanel!: HTMLElement;
  private buildBar!: HTMLElement;
  private flags!: HTMLElement;
  private tip!: HTMLElement;
  private mini!: HTMLElement;
  private miniCv!: HTMLCanvasElement;
  private miniCtx: CanvasRenderingContext2D | null = null;
  /** The ground, rasterised once. Rebuilt only when the ground itself changes. */
  private miniGround: HTMLCanvasElement | null = null;
  private miniW = 1;
  private miniH = 1;
  /** Where the player clicked, in tiles. Wired up by main.ts. */
  onMinimapPick: (x: number, z: number) => void = () => {};
  /** Clicking a notice that knows where it happened. */
  onNoticePick: (x: number, z: number) => void = () => {};
  /** Reused between frames, so a steady state allocates nothing. */
  private flagPool: HTMLElement[] = [];
  /** Which category is open, and which to reopen when B is pressed. */
  private openGroup: number | null = null;
  private lastGroup = 0;
  /** Wrecking tool armed. Read by the click handler in main.ts. */
  demolishing = false;
  /** Set by main.ts once the audio engine exists. */
  audio: Audio | null = null;
  private demolishBtn!: HTMLButtonElement;
  /** Fires when the tool is armed or disarmed, so the cursor can follow. */
  onDemolishChange: (on: boolean) => void = () => {};
  /** Fires when a phone sheet opens or closes, so the thumb bar can light up. */
  onDrawerChange: (name: 'build' | 'info' | 'map' | null) => void = () => {};
  /** Refreshes the sound buttons once main.ts has attached the engine. */
  syncSound: () => void = () => {};
  private controls!: HTMLElement;
  private marketPanel!: HTMLElement;
  private rightPanel!: HTMLElement;
  private viewSelect!: HTMLSelectElement;
  private views: Record<string, HTMLElement> = {};
  private view: ViewName = 'food';
  private leftCol!: HTMLElement;
  private rightCol!: HTMLElement;
  private notices!: HTMLElement;
  /**
   * The ids currently on screen, so the notices are rebuilt only when the set
   * of them changes. See Notice.id: rebuilding every frame means a press and a
   * release land on two different elements and the click never happens.
   */
  private noticeSig = '';
  private pausedBanner!: HTMLElement;
  /** Last `top` written to the banner, so a steady frame writes no style. */
  private pausedTop = 0;
  private ghost!: HTMLElement;
  /** The build bar + menu wrapper, so the phone layout can lift it into a sheet. */
  private buildWrap!: HTMLElement;
  /** Phone mode: columns become on-demand bottom sheets. Off on desktop/tablet. */
  private phone = false;
  /** History of each watched figure, sampled over game time, for the charts. */
  private history = new Map<string, number[]>();
  private histTimes: number[] = [];
  private lastSample = -1e9;
  private readonly HIST_MAX = 600;
  // The gap between samples, in game seconds. It STARTS at 4s but doubles every
  // time the buffer fills (see recordHistory), so the history always spans the
  // whole game -- a two-hour siege and a five-minute skirmish both fit end to
  // end -- at a resolution that coarsens gracefully instead of the chart only
  // ever showing the last stretch and forgetting how the game began.
  private sampleEvery = 4;
  /** True once any rival has ever been seen, so the gold chart adds his line. */
  private hasRival = false;
  private rivalName = 'Rival';
  /** Which bottom sheet is open on a phone, or null for none (canvas only). */
  private drawer: 'build' | 'info' | 'map' | null = null;
  private sheets: Record<string, HTMLElement> = {};
  private scrim!: HTMLElement;

  onSelect: (name: string | null) => void = () => {};
  /** Try to recruit. Returns 'ok', or the reason it could not. */
  onRecruit: (type: string) => string = () => tr('notice.noBarracks');
  /** Arm the rally-flag tool: the next map click sets where new troops gather. */
  onSetRally: () => void = () => {};
  /** Live soldier counts by type, for the barracks view. */
  armyCounts: () => Record<string, number> = () => ({});
  /** How many enemies are on the map, for the alarm in the stats panel. */
  enemyCount: () => number = () => 0;
  /** The leading living rival's treasury and name, or null if none is left. */
  rivalGold: () => { gold: number; name: string } | null = () => null;

  constructor(private state: GameState, private placement: Placement) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    this.root = document.createElement('div');
    this.root.id = 'ui';
    document.body.appendChild(this.root);

    this.buildTopbar();
    this.leftCol = this.el('div', this.root, '', 'leftcol');
    this.buildStats();
    this.buildBuildPanel();
    this.rightCol = this.el('div', this.root, '', 'rightcol');
    this.buildRightPanel();
    this.buildMinimap();
    this.buildControls();

    this.pausedBanner = this.el('div', this.root, '', 'paused');
    this.el('span', this.pausedBanner).textContent = tr('hud.paused');
    window.addEventListener(LOCALE_EVENT, () => this.refreshLocale());

    this.notices = document.createElement('div');
    this.notices.id = 'notices';
    this.root.appendChild(this.notices);
    // Delegated, so it survives the list being rewritten under it.
    this.notices.addEventListener('click', e => {
      const el = (e.target as HTMLElement).closest('[data-go]') as HTMLElement | null;
      if (!el) return;
      const [x, z] = el.dataset.go!.split(',').map(Number);
      this.onNoticePick(x, z);
    });

    this.tip = document.createElement('div');
    this.tip.id = 'tip';
    this.root.appendChild(this.tip);

    this.flags = document.createElement('div');
    this.flags.id = 'flags';
    this.root.appendChild(this.flags);

    this.ghost = document.createElement('div');
    this.ghost.id = 'ghost';
    this.root.appendChild(this.ghost);
  }

  /**
   * Let any `data-res` element inside `el` open that figure's history chart.
   *
   * Shared by the top bar and the stats panel, both of which rebuild their
   * innerHTML every frame -- so it delegates from the (persistent) container and
   * listens for 'pointerdown', NOT 'click'. A click only fires if press and
   * release land on the same element, but the chip pressed on is destroyed and
   * recreated by the next frame's rebuild before the finger lifts, so the click
   * retargets up to the container where closest() finds no data-res and nothing
   * opens. (It slips through in a throttled background tab, which rebuilds too
   * slowly to swap the chip out mid-press -- exactly why it hid during testing.)
   * pointerdown fires once, on the element under the cursor at that instant, so
   * there is no release to outrun.
   */
  private wireChartClicks(el: HTMLElement): void {
    el.addEventListener('pointerdown', e => {
      const chip = (e.target as HTMLElement).closest('[data-res]') as HTMLElement | null;
      if (chip?.dataset.res) this.showResourceChart(chip.dataset.res);
    });
  }

  private el(tag: string, parent: HTMLElement, cls = '', id = ''): HTMLElement {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (id) e.id = id;
    parent.appendChild(e);
    return e;
  }

  private buildTopbar(): void {
    this.topbar = this.el('div', this.root, 'panel', 'topbar');
    this.wireChartClicks(this.topbar);
  }

  /** The current value behind a bar chip, by its data-res key. */
  private valueOf(key: string): number {
    const s = this.state;
    if (key === 'gold') return Math.floor(s.gold);
    if (key === 'population') return s.population;
    if (key === 'popularity') return Math.round(s.popularity);
    return s.stock[key as Resource] ?? 0;
  }

  private histLabel(key: string): string {
    if (key === 'gold') return tr('hud.gold');
    if (key === 'population') return tr('hud.population');
    if (key === 'popularity') return tr('hud.popularityStat');
    return RESOURCE_LABELS[key as Resource] ?? key;
  }

  /**
   * Sample every watched figure once every few seconds of game time.
   *
   * A ring buffer capped at HIST_MAX, so the memory never grows and the chart
   * always shows the most recent stretch. Sampled from the same update the bar
   * itself runs on, so the graph and the number can never disagree.
   */
  private recordHistory(): void {
    const t = this.state.elapsed;
    if (t - this.lastSample < this.sampleEvery) return;
    this.lastSample = t;
    this.histTimes.push(t);
    // Two extra RATE series, so a food chart can show produced against eaten and
    // the deficit is a widening gap rather than a number to work out.
    const s = this.state;
    const foodMade = FOOD_RESOURCES.reduce((n, f) => n + s.ledger.producedPerMin(f), 0);
    const round1 = (v: number) => Math.round(v * 10) / 10;
    const sample: Record<string, number> = {
      foodMade: round1(foodMade),
      foodEat: round1(s.foodDemandPerMin),
    };
    // The four popularity bands, so its chart can show WHY it is moving -- which
    // dial or shortage is pulling, not just the number. Kept as rounded rates.
    const bands = s.popularityFactors();
    sample.popFood = round1(bands.food);
    sample.popRations = round1(bands.rations);
    sample.popTaxes = round1(bands.taxes);
    sample.popFear = round1(bands.fear);
    // The leading rival's treasury, for the gold comparison. Once any rival has
    // been seen the series is kept for the whole game (0 after they are all
    // beaten), so it stays aligned with the timeline for the chart.
    const rv = this.rivalGold();
    if (rv) { this.hasRival = true; this.rivalName = rv.name; }
    if (this.hasRival) sample.rivalGold = rv ? rv.gold : 0;
    for (const key of ['gold', 'population', 'popularity', ...ALL_RESOURCES]) {
      sample[key] = this.valueOf(key);
    }
    for (const [key, v] of Object.entries(sample)) {
      let arr = this.history.get(key);
      if (!arr) { arr = []; this.history.set(key, arr); }
      arr.push(v);
    }
    // Buffer full: halve the resolution rather than forget the oldest. Keeping
    // every other sample and doubling the interval means the span still reaches
    // back to turn one -- the chart is always the whole game, never a window
    // that slides off the start.
    if (this.histTimes.length > this.HIST_MAX) {
      const thin = (a: number[]) => a.filter((_, i) => i % 2 === 0);
      this.histTimes = thin(this.histTimes);
      for (const [k, arr] of this.history) this.history.set(k, thin(arr));
      this.sampleEvery *= 2;
    }
  }

  /**
   * What to plot when a bar chip is clicked.
   *
   * Three shapes. A food good opens the town's food BALANCE -- produced against
   * eaten, so a deficit shows as the lines crossing. A good with a processing
   * chain (grain, ale) overlays the whole chain, so a pile-up upstream of a flat
   * line downstream points straight at the bottleneck. Everything else is its
   * own single line. All series in one chart share the axis, so they are always
   * the same kind of thing -- rates with rates, stocks with stocks.
   */
  private chartSpec(key: string): {
    title: string; fill: 'area' | 'between' | 'none'; zero?: boolean;
    series: { key: string; label: string; color: string }[];
  } {
    const GOLD = '#f0c869', GREEN = '#8fbf6a', BLUE = '#6f9fd8', RED = '#e2794f';

    // Popularity: not the number, but the four forces moving it, each a line
    // around a zero rule. Above the line is lifting your standing, below is
    // dragging it down -- so the tax line diving under while food climbs is the
    // whole story of a town you are squeezing too hard, told at a glance.
    if (key === 'popularity') {
      return {
        title: tr('hud.chartPopularity'), fill: 'none', zero: true, series: [
          { key: 'popFood', label: tr('hud.foodAle'), color: GREEN },
          { key: 'popRations', label: tr('hud.rations'), color: BLUE },
          { key: 'popTaxes', label: tr('hud.taxesStat'), color: GOLD },
          { key: 'popFear', label: tr('hud.fear'), color: RED },
        ],
      };
    }

    // Gold, once a rival has been seen: your treasury against the richest lord's,
    // so you can see whether you are pulling ahead in the war of economies.
    if (key === 'gold' && this.hasRival) {
      return {
        title: tr('hud.chartGold', { name: this.rivalName }), fill: 'none', series: [
          { key: 'gold', label: tr('hud.you'), color: GOLD },
          { key: 'rivalGold', label: this.rivalName, color: RED },
        ],
      };
    }

    if ((FOOD_RESOURCES as readonly string[]).includes(key)) {
      return {
        title: tr('hud.foodBalance'), fill: 'between', series: [
          { key: 'foodMade', label: tr('hud.producedMin'), color: GREEN },
          { key: 'foodEat', label: tr('hud.eatenMin'), color: RED },
        ],
      };
    }
    const chains: Record<string, string[]> = {
      wheat: ['wheat', 'flour', 'bread'], flour: ['wheat', 'flour', 'bread'],
      hops: ['hops', 'ale'], ale: ['hops', 'ale'],
      // The weapons chains. Iron leads to both heavy kits, so all three open
      // the same chart -- ore climbing while swords stay flat is a blacksmith
      // short of a worker, and that is the picture worth having.
      iron: ['iron', 'swords', 'armour'],
      swords: ['iron', 'swords', 'armour'], armour: ['iron', 'swords', 'armour'],
      bows: ['wood', 'bows'], spears: ['wood', 'spears'],
    };
    const chain = chains[key];
    if (chain) {
      const cols = [GOLD, GREEN, BLUE];
      return {
        title: tr('hud.chartChain', { label: this.histLabel(key) }), fill: 'none',
        series: chain.map((k, i) => ({ key: k, label: this.histLabel(k), color: cols[i % cols.length] })),
      };
    }
    return { title: this.histLabel(key), fill: 'area',
      series: [{ key, label: this.histLabel(key), color: GOLD }] };
  }

  /** Change per minute of a series over its recent tail, for the header. */
  private ratePerMin(key: string): number {
    const arr = this.history.get(key) ?? [];
    const times = this.histTimes;
    const n = arr.length;
    if (n < 2) return 0;
    let j = n - 1;
    while (j > 0 && times[n - 1] - times[j] < 30) j--;   // ~last 30s
    const dt = (times[n - 1] - times[j]) / 60;
    return dt > 0 ? (arr[n - 1] - arr[j]) / dt : 0;
  }

  /** Pop up a history chart for one bar chip: balance, chain, or single line. */
  private showResourceChart(key: string): void {
    document.getElementById('chart')?.remove();
    const spec = this.chartSpec(key);
    const data = spec.series.map(sp => ({ ...sp, vals: this.history.get(sp.key) ?? [] }));
    const enough = this.histTimes.length >= 2 && data.every(s => s.vals.length >= 2);

    const root = document.createElement('div');
    root.id = 'chart';
    root.addEventListener('click', e => { if (e.target === root) root.remove(); });
    const box = document.createElement('div');
    box.className = 'cbox';
    root.appendChild(box);

    const legend = data.length > 1
      ? `<span class="clegs">${data.map(s =>
          `<span class="cleg"><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</span>`
      : '';

    let now: string;
    if (spec.fill === 'between') {
      const made = this.history.get('foodMade')?.slice(-1)[0] ?? 0;
      const eat = this.history.get('foodEat')?.slice(-1)[0] ?? 0;
      const net = Math.round((made - eat) * 10) / 10;
      now = `${tr('hud.chartNet')} <b class="${net >= 0 ? 'up' : 'dn'}">${net >= 0 ? '+' : ''}${net}/min</b>`;
    } else {
      const r = Math.round(this.ratePerMin(key));
      const rt = r === 0 ? '' : ` <b class="${r > 0 ? 'up' : 'dn'}">${r > 0 ? '+' : ''}${r}/min</b>`;
      now = `${tr('hud.chartNow')} <b>${this.valueOf(key)}</b>${rt}`;
    }

    box.innerHTML = `<div class="chead"><span class="ct">${spec.title}</span>${legend}`
      + `<span class="cnow">${now}</span>`
      + `<button class="cx" title="${tr('hud.close')}">✕</button></div>`;
    (box.querySelector('.cx') as HTMLButtonElement).onclick = () => root.remove();

    if (!enough) {
      const p = this.el('div', box, 'cempty');
      p.textContent = tr('hud.noHistory');
    } else {
      box.insertAdjacentHTML('beforeend', this.chartSvg(data, spec.fill, spec.zero));
    }
    document.body.appendChild(root);
  }

  /** A multi-series SVG line chart, every series sharing one min..max axis. */
  private chartSvg(series: { color: string; vals: number[] }[],
                   fill: 'area' | 'between' | 'none', zero = false): string {
    const W = 540, H = 250, PL = 50, PR = 14, PT = 14, PB = 30;
    const iw = W - PL - PR, ih = H - PT - PB;
    const times = this.histTimes;
    const n = times.length;
    const all = series.flatMap(s => s.vals);
    let lo = Math.min(...all), hi = Math.max(...all);
    // Rates read against zero so a deficit is a line dropping toward the floor;
    // a stock zooms to its OWN range, or a steady figure like an untouched
    // treasury sits pinned to the top edge and the chart looks blank.
    if (fill === 'between' || zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (hi === lo) { hi += 1; lo -= 1; }
    const pad = (hi - lo) * 0.1;                       // breathing room off the edges
    lo -= pad; hi += pad;
    const span = hi - lo;
    const t0 = times[0], tspan = (times[n - 1] - t0) || 1;
    const px = (i: number) => PL + ((times[i] - t0) / tspan) * iw;
    const py = (v: number) => PT + (1 - (v - lo) / span) * ih;
    const pts = (vals: number[]) => vals.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(' ');

    const ticks = [lo, lo + span / 2, hi];
    const grid = ticks.map(v =>
      `<line x1="${PL}" y1="${py(v).toFixed(1)}" x2="${PL + iw}" y2="${py(v).toFixed(1)}" class="cgrid"/>`
      + `<text x="${PL - 7}" y="${(py(v) + 3).toFixed(1)}" class="cyl">${Math.round(v)}</text>`).join('')
      // A firmer line at zero when the chart is about rates: it is the divide
      // between helping and hurting, so it should read as more than a gridline.
      + (zero && lo < 0 && hi > 0
        ? `<line x1="${PL}" y1="${py(0).toFixed(1)}" x2="${PL + iw}" y2="${py(0).toFixed(1)}" class="czero"/>`
        : '');

    let body = '';
    if (fill === 'between' && series.length >= 2) {
      const back = series[1].vals.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).reverse();
      body += `<polygon points="${pts(series[0].vals)} ${back.join(' ')}" class="cbetween"/>`;
    } else if (fill === 'area' && series.length) {
      body += `<polygon points="${PL},${(PT + ih).toFixed(1)} ${pts(series[0].vals)} `
        + `${(PL + iw).toFixed(1)},${(PT + ih).toFixed(1)}" class="carea"/>`;
    }
    for (const s of series) {
      body += `<polyline points="${pts(s.vals)}" fill="none" stroke="${s.color}" `
        + `stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    }

    const ago = (sec: number) => { const m = Math.floor(sec / 60); return m ? `${m}m` : `${Math.round(sec)}s`; };
    const xl = `<text x="${PL}" y="${H - 9}" class="cxl">${tr('hud.chartAgo', { t: ago(tspan) })}</text>`
      + `<text x="${PL + iw}" y="${H - 9}" class="cxl" text-anchor="end">${tr('hud.chartNow')}</text>`;

    return `<svg class="csvg" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="none">`
      + grid + body + xl + `</svg>`;
  }

  private buildStats(): void {
    this.stats = this.el('div', this.leftCol, 'panel', 'stats');
    // On desktop the top bar carries only goods; population and popularity live
    // here, so this panel needs the same click-for-history wiring.
    this.wireChartClicks(this.stats);
  }

  private buildBuildPanel(): void {
    const wrap = this.el('div', this.leftCol, '', 'buildwrap');
    this.buildWrap = wrap;
    this.buildPanel = this.el('div', wrap, 'panel hidden', 'buildmenu');
    this.buildBar = this.el('div', wrap, 'panel', 'buildbar');

    BUILD_MENU.forEach((group, gi) => {
      const items = this.el('div', this.buildPanel, 'items');
      items.dataset.group = String(gi);
      items.style.display = 'none';

      for (const name of group.items) {
        const def = BUILDINGS[name];
        const b = document.createElement('button');
        b.dataset.name = name;
        b.title = this.buildTitle(name);
        // Say which ones turn, on the button and in its tooltip. The key was
        // there for a month and read as broken, because the first building
        // most people tried it on was one of the fifty that do not turn.
        if (TURNABLE.has(name)) {
          b.insertAdjacentHTML('beforeend', '<span class="t" aria-hidden="true">\u21bb</span>');
        }
        const tally = document.createElement('span');
        tally.className = 'n';
        b.appendChild(tally);
        const icon = document.createElement('canvas');
        icon.dataset.name = name;
        b.appendChild(icon);
        b.insertAdjacentHTML('beforeend',
          `<span>${def.label}</span><span class="c">${this.costText(name)}</span>`);
        b.onclick = () => {
          if (this.demolishing) this.setDemolish(false);
          this.placement.select(name);
          this.onSelect(this.placement.selected);
          // On a phone the menu is a sheet over the map; once a building is in
          // hand, get it out of the way so the map is there to place it on.
          if (this.phone) this.openDrawer(null);
        };
        items.appendChild(b);
      }

      const cat = document.createElement('button');
      cat.dataset.group = String(gi);
      cat.innerHTML = `<i>${gi + 1}</i>${group.label}`;
      cat.onclick = () => this.openCategory(gi === this.openGroup ? null : gi);
      this.buildBar.appendChild(cat);
    });

    // Demolition sits on the build bar rather than in a category: it is a mode
    // you enter, not a thing you place, and it belongs next to the tools that
    // put buildings down rather than buried under one heading of them.
    const dem = document.createElement('button');
    dem.className = 'demolish';
    dem.innerHTML = `<i>X</i>${tr('hud.demolish')}`;
    dem.title = tr('hud.demolishTitle');
    dem.onclick = () => this.setDemolish(!this.demolishing);
    this.demolishBtn = dem;
    this.buildBar.appendChild(dem);
  }

  /** Arm or disarm the wrecking tool. Cancels anything in hand. */
  setDemolish(on: boolean): void {
    this.demolishing = on;
    if (on) {
      this.placement.cancel();
      this.onSelect(null);
    }
    this.demolishBtn.classList.toggle('on', on);
    document.body.style.cursor = on ? 'crosshair' : '';
    this.onDemolishChange(on);
    // Same as picking a building: with the tool armed, the phone sheet has done
    // its job and should uncover the map it acts on.
    if (on && this.phone) this.openDrawer(null);
  }

  /**
   * The minimap.
   *
   * Backed by a canvas rather than the sprite batch: it is a top-down picture
   * of ground types, which the isometric renderer has no way to produce and no
   * reason to. Fixed at the map's own resolution and scaled by CSS, so a
   * 200x200 world is a 200x200 image however large the box is drawn.
   */
  private buildMinimap(): void {
    this.mini = this.el('div', this.rightCol, 'panel', 'minimap');
    this.miniCv = document.createElement('canvas');
    this.mini.appendChild(this.miniCv);
    this.miniCtx = this.miniCv.getContext('2d');

    const pick = (e: PointerEvent) => {
      const r = this.miniCv.getBoundingClientRect();
      const mx = ((e.clientX - r.left) / r.width) * this.miniW;
      const my = ((e.clientY - r.top) / r.height) * this.miniH;
      const [x, z] = this.miniToWorld(mx, my);
      this.onMinimapPick(x, z);
    };
    this.miniCv.addEventListener('pointerdown', e => {
      e.stopPropagation();
      this.miniCv.setPointerCapture(e.pointerId);
      pick(e);
    });
    // Dragging scrubs the view across the map, which is how every minimap
    // worth using behaves; capture keeps it working past the edge of the box.
    this.miniCv.addEventListener('pointermove', e => {
      if (e.buttons & 1) pick(e);
    });
  }

  /** Current camera rotation in quarter turns, fractional now that the
   *  camera turns freely; needed by both the draw and the inverse. */
  private miniRot = 0;

  /**
   * How much the turned map is shrunk to stay inside its square. A square
   * turned 45 degrees is root two wider than itself; at the four resting
   * angles this is exactly 1 and the minimap is what it always was.
   */
  private miniScale(): number {
    const a = this.miniRot * Math.PI / 2;
    return 1 / (Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)));
  }

  private miniToWorld(mx: number, my: number): [number, number] {
    const a = -this.miniRot * Math.PI / 2;
    const k = 1 / this.miniScale();
    const u = (mx / this.miniW - 0.5) * k, v = (my / this.miniH - 0.5) * k;
    const ru = u * Math.cos(a) - v * Math.sin(a);
    const rv = u * Math.sin(a) + v * Math.cos(a);
    return [(ru + 0.5) * this.miniW, (rv + 0.5) * this.miniH];
  }

  private worldToMini(x: number, z: number): [number, number] {
    const a = this.miniRot * Math.PI / 2;
    const k = this.miniScale();
    const u = x / this.miniW - 0.5, v = z / this.miniH - 0.5;
    const ru = (u * Math.cos(a) - v * Math.sin(a)) * k;
    const rv = (u * Math.sin(a) + v * Math.cos(a)) * k;
    return [(ru + 0.5) * this.miniW, (rv + 0.5) * this.miniH];
  }

  /** Hand over the rasterised ground. Called once, and again if it changes. */
  setMinimapGround(w: number, h: number, rgba: Uint8ClampedArray): void {
    this.miniW = w; this.miniH = h;
    this.miniCv.width = w; this.miniCv.height = h;
    const src = document.createElement('canvas');
    src.width = w; src.height = h;
    const sctx = src.getContext('2d');
    if (!sctx) return;
    const img = sctx.createImageData(w, h);
    img.data.set(rgba);
    sctx.putImageData(img, 0, 0);
    this.miniGround = src;
  }

  /**
   * Draw one frame of it.
   *
   * The view outline comes in as four world points rather than being worked
   * out here, because only the caller owns the camera -- and taking the real
   * screen corners means the outline is right at any zoom or rotation instead
   * of being an approximation that drifts from what is on screen.
   */
  drawMinimap(rotation: number, view: [number, number][],
              dots: { x: number; z: number; c: string; big?: boolean }[]): void {
    const ctx = this.miniCtx;
    if (!ctx || !this.miniGround || this.mini.classList.contains('hidden')) return;
    this.miniRot = rotation;
    const w = this.miniW, h = this.miniH;

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(rotation * Math.PI / 2);
    const k = this.miniScale();
    ctx.scale(k, k);
    ctx.drawImage(this.miniGround, -w / 2, -h / 2);
    ctx.restore();

    for (const d of dots) {
      const [mx, my] = this.worldToMini(d.x, d.z);
      ctx.fillStyle = d.c;
      const r = d.big ? 3 : 1.6;
      ctx.fillRect(mx - r, my - r, r * 2, r * 2);
    }

    if (view.length === 4) {
      ctx.strokeStyle = 'rgba(255,255,255,.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      view.forEach(([x, z], i) => {
        const [mx, my] = this.worldToMini(x, z);
        if (i === 0) ctx.moveTo(mx, my); else ctx.lineTo(mx, my);
      });
      ctx.closePath();
      ctx.stroke();
    }
  }

  toggleMinimap(): void {
    this.mini.classList.toggle('hidden');
  }

  /**
   * Switch the HUD into phone mode: lift the panel columns into bottom sheets.
   *
   * Called once, from main.ts, only for a handset. The panels keep their own
   * ids (all their styling is by id, not by column ancestry) so moving them out
   * of the columns changes where they sit and nothing about how they look or
   * behave -- every reference the per-frame update holds is still the same node.
   * Three sheets: BUILD (the build bar and menu), INFO (the summary box, the
   * economy panel and the rations/taxes/sound controls, stacked and scrolled),
   * and MAP (the minimap). One opens at a time over a scrim.
   */
  enablePhoneLayout(): void {
    this.phone = true;
    document.documentElement.classList.add('phone');

    this.scrim = document.createElement('div');
    this.scrim.id = 'scrim';
    this.scrim.onclick = () => this.openDrawer(null);
    this.root.appendChild(this.scrim);

    const sheet = (id: string, panels: HTMLElement[]): HTMLElement => {
      const s = document.createElement('div');
      s.id = id;
      s.className = 'sheet';
      const grab = document.createElement('div');
      grab.className = 'grab';
      // The handle is a second, obvious way to close, next to the scrim tap.
      grab.onclick = () => this.openDrawer(null);
      s.appendChild(grab);
      const body = document.createElement('div');
      body.className = 'sheet-body';
      for (const p of panels) body.appendChild(p);   // moves them out of the columns
      s.appendChild(body);
      this.root.appendChild(s);
      return s;
    };

    // The economy panel starts life hidden behind a keypress; in a sheet it is
    // the whole point of opening it, so let it always show.
    this.rightPanel.classList.remove('hidden');
    this.sheets = {
      build: sheet('sheet-build', [this.buildWrap]),
      info: sheet('sheet-info', [this.stats, this.rightPanel, this.controls]),
      map: sheet('sheet-map', [this.mini]),
    };
  }

  /**
   * Open one bottom sheet, or close all (pass null, or the one already open).
   *
   * A no-op off a phone, so callers -- the thumb-bar buttons -- need no guard.
   */
  openDrawer(name: 'build' | 'info' | 'map' | null): void {
    if (!this.phone) return;
    this.drawer = this.drawer === name ? null : name;
    for (const [k, el] of Object.entries(this.sheets)) {
      el.classList.toggle('open', k === this.drawer);
    }
    this.scrim.classList.toggle('open', this.drawer !== null);
    // The minimap hides itself with a class the desktop uses; make sure opening
    // its sheet actually shows it.
    if (this.drawer === 'map') this.mini.classList.remove('hidden');
    this.onDrawerChange(this.drawer);
  }

  /** Which sheet is open, for the thumb bar to light its buttons. Null off a phone. */
  openDrawerName(): 'build' | 'info' | 'map' | null {
    return this.phone ? this.drawer : null;
  }

  /** Show one category, or none. Pass the index already open to close it. */
  openCategory(gi: number | null): void {
    this.openGroup = gi;
    if (gi !== null) this.lastGroup = gi;
    this.buildPanel.classList.toggle('hidden', gi === null);
    for (const el of Array.from(this.buildPanel.children)) {
      const d = el as HTMLElement;
      d.style.display = Number(d.dataset.group) === gi ? '' : 'none';
    }
    for (const b of Array.from(this.buildBar.querySelectorAll('button'))) {
      b.classList.toggle('open', Number((b as HTMLElement).dataset.group) === gi);
    }
  }

  /**
   * A digit key on a category: open it, or close it if it is already open.
   *
   * The same behaviour the category buttons have had all along -- clicking the
   * open one shuts it. The keys only ever opened, so 3 3 3 was three ways of
   * saying the same thing and there was no key that put the panel away.
   */
  toggleCategory(gi: number): void {
    this.openCategory(gi === this.openGroup ? null : gi);
  }

  /** B: reopen whatever was last open, or the first category on a cold start. */
  toggleBuild(): void {
    this.openCategory(this.openGroup === null ? this.lastGroup : null);
  }

  /**
   * Draw the real building sprites onto the menu icons.
   *
   * Called once the atlas is loaded, because the atlas IS the icon set -- the
   * alternative is a second set of hand-made icons that silently stops matching
   * the buildings the day a sprite is re-rendered.
   *
   * Scaling is contain-but-never-upscale, so a wall reads as smaller than a
   * barracks instead of every icon being stretched to the same size.
   */
  setIcons(atlas: {
    frames: Record<string, { x: number; y: number; w: number; h: number; page?: number }>;
    pages: HTMLCanvasElement[];
  }): void {
    if (!atlas.pages.length) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const el of Array.from(this.buildPanel.querySelectorAll('canvas'))) {
      const cv = el as HTMLCanvasElement;
      const name = cv.dataset.name!;
      // A painted store draws its square, whatever else shares its name; then
      // its own art if it has been rendered; then whatever stands in for it.
      // The same order the map draws in, from the same declarations.
      const def = BUILDINGS[name];
      const square = def ? storeSquare(def) : null;
      const f = (square ? atlas.frames[`${square}_0`] : undefined)
             ?? atlas.frames[`${name}_0`]
             ?? atlas.frames[`${SPRITE_STANDIN[name]}_0`];
      if (!f) { cv.style.display = 'none'; continue; }
      const W = cv.clientWidth || 46, H = cv.clientHeight || 34;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      const k = Math.min(W / f.w, H / f.h, 1);
      const w = f.w * k, h = f.h * k;
      ctx.drawImage(atlas.pages[f.page ?? 0], f.x, f.y, f.w, f.h, (W - w) / 2, (H - h) / 2, w, h);
    }
  }

  private buildControls(): void {
    this.controls = this.el('div', this.rightCol, 'panel', 'controls');

    // Speed leads the panel: it is the one setting a player reaches for in the
    // middle of something else, whereas rations and taxes are set and left.
    // In a match it is not a setting at all -- everyone runs at one speed, and
    // a row of buttons that quietly do nothing is worse than a row that says
    // why it cannot be used.
    this.el('div', this.controls, 'lbl').textContent =
      this.state.speedLocked ? tr('hud.speedLocked') : tr('hud.speed');
    const sp = this.el('div', this.controls, 'seg');
    SPEED_LEVELS.forEach((lvl, i) => {
      const b = document.createElement('button');
      b.dataset.speed = String(i);
      b.textContent = lvl.label;
      b.title = lvl.mult
        ? tr('hud.speedTitle', { label: lvl.label, mult: lvl.mult })
        : tr('hud.speedPauseTitle', { label: lvl.label });
      b.onclick = () => { this.state.setSpeed(i); };
      b.disabled = this.state.speedLocked;
      sp.appendChild(b);
    });

    this.el('div', this.controls, 'lbl').textContent = tr('hud.rations');
    const rs = this.el('div', this.controls, 'seg');
    for (const level of RATION_LEVELS) {
      const b = document.createElement('button');
      b.dataset.ration = level;
      b.textContent = tr(`hud.ration.${level}`);
      b.onclick = () => { this.state.rations = level as RationLevel; };
      rs.appendChild(b);
    }

    this.el('div', this.controls, 'lbl').textContent = tr('hud.taxes');
    const ts = this.el('div', this.controls, 'seg');
    TAX_ORDER.forEach(i => {
      const b = document.createElement('button');
      b.dataset.tax = String(i);
      b.textContent = tr((['tax.short.none','tax.short.low','tax.short.fair','tax.short.high','tax.short.bribe'] as const)[i]);
      b.onclick = () => { this.state.taxLevel = i; };
      ts.appendChild(b);
    });

    // Sound sits with the other standing settings rather than behind a menu:
    // it is a thing you reach for once and then leave alone, exactly like
    // rations and taxes.
    this.el('div', this.controls, 'lbl').textContent = tr('hud.sound');
    const snd = this.el('div', this.controls, 'seg');
    const VOLS: [string, number][] = [['hud.vol.off', 0], ['hud.vol.low', 0.35], ['hud.vol.full', 0.8]];
    const vBtns: HTMLButtonElement[] = [];
    VOLS.forEach(([label, v]) => {
      const b = document.createElement('button');
      b.textContent = tr(label);
      b.dataset.volKey = label;
      b.onclick = () => {
        this.audio?.setVolume(v);
        // A sample of what was just chosen. Setting a volume and hearing
        // nothing is indistinguishable from the control not working.
        if (v > 0) this.audio?.play('notice');
        syncSound();
      };
      vBtns.push(b); snd.appendChild(b);
    });

    const spk = this.el('div', this.controls, 'seg');
    const spkBtn = document.createElement('button');
    spkBtn.onclick = () => {
      this.audio?.setSpeech(!this.audio.speech);
      syncSound();
      if (this.audio?.speech) this.audio.say(tr('hud.spokenEnabled'));
    };
    spk.appendChild(spkBtn);

    const syncSound = () => {
      const a = this.audio;
      // Nearest preset, not an exact match. A stored volume from an older
      // build lit no button at all, which reads as the control being broken.
      let nearest = 0;
      if (a) {
        VOLS.forEach(([, v], i) => {
          if (Math.abs(a.volume - v) < Math.abs(a.volume - VOLS[nearest][1])) nearest = i;
        });
      }
      vBtns.forEach((b, i) => b.classList.toggle('on', !!a && i === nearest));
      spkBtn.textContent = a?.speech ? tr('hud.spokenOn') : tr('hud.spokenOff');
      spkBtn.classList.toggle('on', !!a?.speech);
    };
    this.syncSound = syncSound;

    // View settings sit with the other standing ones for the same reason sound
    // does: set once, then left alone.
    const wantsFullscreen = fullscreenAvailable();
    // Edge scrolling needs a pointer that hovers, so it is hidden on a
    // touch-only device where it could never do anything. Deliberately the
    // game's own isTouchUi rather than a bare `(pointer: fine)` test: a
    // touchscreen laptop reports BOTH kinds, and asking only about fine
    // pointers hides the toggle from people who have a mouse -- including,
    // as it turned out, anything running headless.
    const hasHover = !isTouchUi();
    if (wantsFullscreen || hasHover) {
      this.el('div', this.controls, 'lbl').textContent = tr('hud.view');
    }

    if (wantsFullscreen) {
      // Offered only where the browser will actually do it -- on iOS it is a
      // <video>-only feature, and a button that cannot work is worse than no
      // button.
      const fs = this.el('div', this.controls, 'seg');
      const fsBtn = document.createElement('button');
      const syncFs = (on: boolean) => {
        fsBtn.textContent = on ? tr('hud.leaveFullscreen') : tr('hud.fullscreen');
        fsBtn.classList.toggle('on', on);
      };
      fsBtn.onclick = () => { void toggleFullscreen().then(syncFs); };
      fs.appendChild(fsBtn);
      syncFs(isFullscreen());
      // Also follow F11 and Escape, which change it behind the game's back.
      onFullscreenChange(syncFs);
    }

    if (hasHover) {
      // A toggle rather than just the behaviour, because edge scrolling is the
      // one camera control people actively dislike: on a second monitor,
      // reaching for the other screen drags the map along the way. Remembered
      // per browser, like the volume.
      const es = this.el('div', this.controls, 'seg');
      const esBtn = document.createElement('button');
      const syncEs = () => {
        esBtn.textContent = this.edgeScroll
          ? tr('hud.edgeOn') : tr('hud.edgeOff');
        esBtn.classList.toggle('on', this.edgeScroll);
      };
      esBtn.onclick = () => {
        this.edgeScroll = !this.edgeScroll;
        try { localStorage.setItem(EDGE_SCROLL_KEY, this.edgeScroll ? '1' : '0'); }
        catch { /* a browser refusing storage still gets the setting, just not kept */ }
        syncEs();
      };
      es.appendChild(esBtn);
      syncEs();
    }

    // Replit integration: graphics quality (engine/quality.ts). Auto lowers
    // the 3D view's resolution only when the frame rate needs it; Low also
    // uses a smaller, hard-edged shadow map; High never changes anything.
    {
      const gq = this.el('div', this.controls, 'seg');
      const gqBtn = document.createElement('button');
      let mode = readGraphicsMode();
      const syncGq = () => {
        const gqNames = { auto: 'hud.graphicsAuto', high: 'hud.graphicsHigh', low: 'hud.graphicsLow' } as const;
        gqBtn.textContent = tr('hud.graphics', { mode: tr(gqNames[mode]) });
        gqBtn.title = mode === 'auto' ? tr('hud.gqAuto')
          : mode === 'high' ? tr('hud.gqHigh') : tr('hud.gqLow');
      };
      gqBtn.onclick = () => {
        mode = GRAPHICS_MODES[(GRAPHICS_MODES.indexOf(mode) + 1) % GRAPHICS_MODES.length];
        window.dispatchEvent(new CustomEvent(GRAPHICS_EVENT, { detail: mode }));
        syncGq();
      };
      gq.appendChild(gqBtn);
      syncGq();
    }

    // Soldier controls belong here, not only in the Barracks view. Box select
    // sat undiscovered behind a hint in a panel the player had no reason to
    // have open. It starts open for the same reason, and folds away with the
    // header once the keys are in the player's fingers.
    const hd = this.el('div', this.controls, 'lbl hintbar');
    const hint = this.el('div', this.controls, 'hint');
    hd.innerHTML = `<span>${tr('hud.controls')}</span><span class="tw">${tr('hud.hide')}</span>`;
    hd.onclick = () => {
      const off = hint.classList.toggle('hidden');
      hd.querySelector('.tw')!.textContent = off ? tr('hud.show') : tr('hud.hide');
    };
    hint.dataset.role = 'keys-hint';
    hint.innerHTML = tr('hud.keysHint');
  }

  /**
   * Recruitment. Buy soldiers outright -- there is no weapons chain.
   *
   * Built once with live handlers, like the market, rather than re-rendered
   * from scratch each frame: a button rebuilt under the cursor eats the click.
   */
  private buildBarracks(): void {
    const panel = this.views['barracks'];
    this.el('h4', panel).textContent = tr('hud.recruitment');

    // The rally flag: where a freshly made soldier or engine walks to, instead
    // of milling about at the barracks door. Set here because this is where you
    // make them; a click on the map plants the flag, a click on the barracks
    // itself takes it down.
    const rally = document.createElement('button');
    rally.className = 'tog';
    rally.style.width = '100%';
    rally.textContent = tr('hud.setRally');
    rally.onclick = () => this.onSetRally();
    panel.appendChild(rally);
    const rallyHint = this.el('div', panel, 'hint');
    rallyHint.style.marginBottom = '8px';
    rallyHint.textContent = tr('hud.rallyHint');

    // One heading per recruiting BUILDING, taken from SOLDIER_ORDER's own
    // grouping rather than written out here. This used to be a single
    // hand-placed "Siege" header and a hand-written "build a siege camp"
    // warning beside it, which was exactly wide enough for the two buildings
    // that existed and says nothing at all about a third. The order of the
    // headings is the order of the list; keep like with like in SOLDIER_ORDER
    // and the panel groups itself.
    let heading = '';
    for (const name of SOLDIER_ORDER) {
      const t = SOLDIER_TYPES[name];
      if (t.from !== heading) {
        heading = t.from;
        const label = BUILDINGS[t.from]?.label ?? t.from;
        this.el('h4', panel).textContent = label;
        const w2 = this.el('div', panel, 'warn');
        w2.dataset.need = t.from;
        w2.textContent = tr('hud.buildFirst', { building: label });
      }
      const row = this.el('div', panel, 'r');
      row.dataset.soldier = name;

      const label = document.createElement('span');
      label.className = 'nm';
      label.textContent = t.label;
      label.title = t.description;
      row.appendChild(label);

      const price = document.createElement('span');
      price.className = 'c';
      // Kit reads as what it is -- "1 bow", not "1 bows" -- because this line
      // is the whole explanation of why a recruit is refused.
      const goods = Object.entries(t.cost)
        .map(([r, n]) => `${n} ${one(r as Resource, n ?? 0)}`).join(' + ');
      price.textContent = `${t.gold}g${goods ? ' + ' + goods : ''}`;
      price.title = t.siege
        ? tr('hud.goldMats')
        : tr('hud.goldKit');
      row.appendChild(price);

      const count = document.createElement('span');
      count.className = 'v';
      count.dataset.count = name;
      row.appendChild(count);

      const b = document.createElement('button');
      b.className = 'tog';
      b.textContent = tr('hud.recruit');
      b.dataset.recruit = name;
      b.onclick = () => {
        const r = this.onRecruit(name);
        if (r !== 'ok') this.state.notify(r, 'warn');
      };
      row.appendChild(b);
    }

    const foot = this.el('div', panel, 'row');
    foot.innerHTML = `<span>${tr('hud.soldiers')}</span><b data-role="armytotal">0</b>`;
    const hint = this.el('div', panel, 'hint');
    hint.dataset.role = 'troops-hint';
    hint.innerHTML = tr('hud.troopsHint');
  }

  private buildMarket(): void {
    this.marketPanel = this.views['market'];
    this.marketPanel.id = 'market';
    this.marketPanel.classList.add('view');
    this.el('h4', this.marketPanel).textContent = tr('hud.market');
    const warn = this.el('div', this.marketPanel, 'warn');
    warn.dataset.role = 'nomarket';
    warn.textContent = tr('hud.buildMarket');

    const head = this.el('div', this.marketPanel, 'head');
    const marketHeads: (string | null)[] = ['hud.good', 'hud.buy', 'hud.below', 'hud.sell', 'hud.above', null, null];
    for (const key of marketHeads) {
      const c = document.createElement('span');
      if (key) { c.dataset.i18n = key; c.textContent = tr(key); }
      head.appendChild(c);
    }

    for (const r of ALL_RESOURCES) {
      const price = PRICES[r];
      if (!price) continue;
      const row = this.el('div', this.marketPanel, 'r');

      const label = document.createElement('span');
      label.className = 'nm';
      label.dataset.res = r;
      row.appendChild(label);

      // Buy and sell are independent, as in Stronghold: buy below one level,
      // sell above another, and leave a band between where nothing happens.
      const mkToggle = (kind: 'buy' | 'sell') => {
        const b = document.createElement('button');
        b.className = `tog ${kind}`;
        b.textContent = kind === 'buy' ? tr('hud.buy') : tr('hud.sell');
        b.dataset.tog = r;
        b.dataset.kind = kind;
        b.title = kind === 'buy'
          ? tr('hud.autoBuy', { resource: RESOURCE_LABELS[r] })
          : tr('hud.autoSell', { resource: RESOURCE_LABELS[r] });
        b.onclick = () => {
          const t = this.state.trade[r];
          if (kind === 'buy') t.buyOn = !t.buyOn; else t.sellOn = !t.sellOn;
          if ((t.buyOn || t.sellOn) && !this.state.hasMarket) {
            this.state.notify(tr('hud.buildMarketShort'), 'warn');
          }
        };
        return b;
      };

      const mkLevel = (kind: 'buy' | 'sell') => {
        const wrap = document.createElement('div');
        wrap.className = 'lvl';
        const dec = document.createElement('button');
        dec.textContent = '\u2212';
        dec.onclick = () => {
          const t = this.state.trade[r];
          const cur = kind === 'buy' ? t.buyLevel : t.sellLevel;
          this.state.setTradeLevel(r, kind, cur - (cur > 50 ? 25 : 5));
        };
        const val = document.createElement('b');
        val.dataset.lvl = r;
        val.dataset.kind = kind;
        const inc = document.createElement('button');
        inc.textContent = '+';
        inc.onclick = () => {
          const t = this.state.trade[r];
          const cur = kind === 'buy' ? t.buyLevel : t.sellLevel;
          this.state.setTradeLevel(r, kind, cur + (cur >= 50 ? 25 : 5));
        };
        wrap.append(dec, val, inc);
        return wrap;
      };

      row.appendChild(mkToggle('buy'));
      row.appendChild(mkLevel('buy'));
      row.appendChild(mkToggle('sell'));
      row.appendChild(mkLevel('sell'));

      const buy = document.createElement('button');
      buy.textContent = `\u25b2${price[0]}`;
      buy.dataset.buyNow = String(price[0]);
      buy.title = tr('hud.buyNow', { n: price[0] });
      buy.onclick = () => {
        if (!this.state.hasMarket) { this.state.notify(tr('hud.buildMarketShort'), 'warn'); return; }
        if (this.state.gold < price[0]) { this.state.notify(tr('hud.notEnoughGold'), 'warn'); return; }
        this.state.gold -= price[0];
        this.state.stock[r as Resource] += 1;
      };
      row.appendChild(buy);

      const sell = document.createElement('button');
      sell.textContent = `\u25bc${price[1]}`;
      sell.dataset.sellNow = String(price[1]);
      sell.title = tr('hud.sellNow', { n: price[1] });
      sell.onclick = () => {
        if (!this.state.hasMarket) { this.state.notify(tr('hud.buildMarketShort'), 'warn'); return; }
        if (this.state.stock[r as Resource] < 1) {
          this.state.notify(tr('hud.nothingToSell', { resource: RESOURCE_LABELS[r] }), 'warn'); return;
        }
        this.state.stock[r as Resource] -= 1;
        this.state.gold += price[1];
      };
      row.appendChild(sell);
    }

    const totals = this.el('div', this.marketPanel, 'totals');
    totals.dataset.role = 'totals';
  }

  /**
   * One panel, one view at a time, chosen from a dropdown.
   *
   * Views are built once and shown or hidden, never re-created: the market's
   * buttons carry real click handlers, so re-rendering it as innerHTML each
   * frame would throw them away.
   */
  private buildRightPanel(): void {
    this.rightPanel = this.el('div', this.rightCol, 'panel', 'rightpanel');

    const head = this.el('div', this.rightPanel, 'head');
    const sel = document.createElement('select');
    for (const value of VIEW_IDS) {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = tr(VIEW_KEYS[value]);
      sel.appendChild(o);
    }
    sel.onchange = () => {
      this.setView(sel.value as ViewName);
      // Hand the keyboard back. Left focused, the dropdown keeps eating the
      // arrow keys and the camera cannot be driven until you click the map.
      sel.blur();
    };
    head.appendChild(sel);
    this.viewSelect = sel;

    const hide = document.createElement('button');
    hide.textContent = '\u2715';
    hide.dataset.role = 'hide-panel';
    hide.title = tr('hud.hidePanel');
    hide.onclick = () => this.rightPanel.classList.add('hidden');
    head.appendChild(hide);

    for (const value of VIEW_IDS) {
      this.views[value] = this.el('div', this.rightPanel, 'view', `view-${value}`);
    }
    this.buildMarket();          // fills the market view with live controls
    this.buildBarracks();
    this.setView('food');
  }

  private setView(v: ViewName): void {
    this.view = v;
    this.viewSelect.value = v;
    for (const [name, el] of Object.entries(this.views)) {
      el.classList.toggle('on', name === v);
    }
    this.rightPanel.classList.toggle('wide', v === 'market');
    this.rightPanel.classList.remove('hidden');
  }

  /** T hides or shows the panel entirely. */
  toggleStats(): void {
    this.rightPanel.classList.toggle('hidden');
  }

  /** Step to the next view, for a keyboard shortcut. */
  cycleView(): void {
    const i = VIEW_IDS.indexOf(this.view);
    this.setView(VIEW_IDS[(i + 1) % VIEW_IDS.length]);
  }

  /** M jumps straight to the market, or hides the panel if already there. */
  toggleMarket(): void {
    if (this.view === 'market' && !this.rightPanel.classList.contains('hidden')) {
      this.rightPanel.classList.add('hidden');
    } else {
      this.setView('market');
    }
  }

  showGhost(screenX: number, screenY: number, text: string, ok: boolean): void {
    this.ghost.style.display = 'block';
    this.ghost.style.left = `${screenX}px`;
    this.ghost.style.top = `${screenY}px`;
    this.ghost.textContent = text;
    this.ghost.classList.toggle('bad', !ok);
  }

  /**
   * Place the trouble markers for this frame.
   *
   * Takes screen coordinates already worked out by the caller, exactly as the
   * placement ghost does -- the HUD has no camera and should not grow one.
   *
   * Elements are pooled rather than rebuilt. This runs every frame, and
   * recreating a handful of nodes sixty times a second to say the same thing
   * is churn the browser has to clean up for no benefit.
   */
  setFlags(items: { x: number; y: number; text: string }[]): void {
    while (this.flagPool.length < items.length) {
      const el = document.createElement('div');
      el.className = 'f';
      this.flags.appendChild(el);
      this.flagPool.push(el);
    }
    this.flagPool.forEach((el, i) => {
      const it = items[i];
      if (!it) { el.style.display = 'none'; return; }
      el.style.display = '';
      el.style.left = `${Math.round(it.x)}px`;
      el.style.top = `${Math.round(it.y)}px`;
      if (el.textContent !== it.text) el.textContent = it.text;
    });
  }

  /**
   * Name what the cursor is over.
   *
   * Kept separate from the placement ghost even though both follow the mouse:
   * the ghost answers "may this go here", this answers "what is that", and
   * they are never wanted at the same moment. Folding them together would mean
   * a mode flag inside a thing whose whole job is to be glanced at.
   */
  showTip(screenX: number, screenY: number, title: string, sub: string, foe = false): void {
    // Flip to the other side of the cursor near the right or bottom edge,
    // rather than letting the box run off the screen.
    const flipX = screenX > window.innerWidth - 280;
    const flipY = screenY > window.innerHeight - 90;
    this.tip.style.display = 'block';
    this.tip.style.left = `${screenX}px`;
    this.tip.style.top = `${screenY}px`;
    this.tip.style.transform =
      `translate(${flipX ? 'calc(-100% - 14px)' : '14px'}, ${flipY ? 'calc(-100% - 14px)' : '14px'})`;
    const html = `<div class="t${foe ? ' foe' : ''}">${title}</div>`
               + (sub ? `<div class="s">${sub}</div>` : '');
    if (this.tip.innerHTML !== html) this.tip.innerHTML = html;
  }

  hideTip(): void {
    if (this.tip.style.display !== 'none') this.tip.style.display = 'none';
  }

  hideGhost(): void {
    this.ghost.style.display = 'none';
  }

  update(): void {
    const s = this.state;

    // Says it in the middle of the screen, not just as a lit button in a panel
    // that the phone layout keeps behind a sheet.
    this.pausedBanner.classList.toggle('on', s.paused);
    if (s.paused) {
      // Anchored to the MEASURED bottom of the resource bar. A constant offset
      // sat on top of the bar at exactly the widths where it wraps to a second
      // line -- 1400px and 1200px, found by measuring the two rectangles, the
      // same way the panel clashes were. Only written when it moves.
      const top = Math.round(this.topbar.getBoundingClientRect().bottom) + 8;
      if (top !== this.pausedTop) {
        this.pausedTop = top;
        this.pausedBanner.style.top = `${top}px`;
      }
    }

    // resource bar. The order is RESOURCE_BAR's, in defs.ts, where a startup
    // check can see a resource that has been left out of it -- which is what
    // once let fish be produced, stored and eaten while invisible here.
    const shown: (Resource | 'gold')[] = ['gold', ...RESOURCE_BAR];
    // On a phone the summary box is a sheet, so the two numbers you watch
    // constantly -- how many people, how well liked -- lead the ticker where the
    // eye can keep them without opening anything.
    const lead = this.phone
      ? `<div class="res stat" title="${tr('hud.clickHistory', { label: tr('hud.population') })}" data-res="population">` +
          `<span class="n">${s.population}</span><span class="k">${tr('hud.popShort')}</span></div>` +
        `<div class="res stat" title="${tr('hud.clickHistory', { label: tr('hud.popularityStat') })}" data-res="popularity">` +
          `<span class="n">${Math.round(s.popularity)}</span><span class="k">${tr('hud.likedShort')}</span></div>`
      : '';
    this.topbar.innerHTML = lead + shown.map(r => {
      const n = r === 'gold' ? Math.floor(s.gold) : s.stock[r as Resource];
      const label = r === 'gold' ? tr('hud.gold') : RESOURCE_LABELS[r as Resource];
      return `<div class="res" title="${tr('hud.clickHistory', { label })}" data-res="${r}">` +
             `<span class="n">${n}</span><span class="k">${label}</span></div>`;
    }).join('');

    this.recordHistory();

    // stats
    const pop = s.population;
    const pct = Math.round(s.popularity);
    const colour = pct >= 60 ? 'var(--good)' : pct >= 45 ? 'var(--gold)' : 'var(--warn)';
    // Warn on the yard BEFORE it is full: once it is, production is already
    // spilling, and the fix -- painting more squares -- takes a moment.
    const fill = (used: number, cap: number) => {
      const f = cap ? used / cap : 1;
      return f >= 0.95 ? 'var(--warn)' : f >= 0.8 ? 'var(--gold)' : 'var(--ink)';
    };
    const foes = this.enemyCount();
    const troops = Object.values(this.armyCounts()).reduce((n, v) => n + v, 0);
    const yardColour = fill(s.stockpileUsed, s.stockpileCapacity);
    const granaryColour = fill(s.totalFood, s.granaryCapacity);
    const armouryColour = fill(s.armouryUsed, s.armouryCapacity);
    this.stats.innerHTML =
      `<div class="row hist" data-res="population" title="${tr('hud.clickHistory', { label: tr('hud.population') })}">` +
        `<span>${tr('hud.population')}</span><b>${pop} / ${s.housing}</b></div>` +
      `<div class="row"><span>${tr('hud.unemployed')}</span><b>${s.idle}</b></div>` +
      // Soldiers left the population roll when they took up arms, so without
      // this line recruiting reads as people simply vanishing.
      (troops ? `<div class="row"><span>${tr('hud.soldiersStat')}</span><b>${troops}</b></div>` : '') +
      `<div class="row"><span>${tr('hud.foodStores')}</span><b style="color:${granaryColour}">` +
        `${s.totalFood} / ${s.granaryCapacity}</b></div>` +
      `<div class="row"><span>${tr('hud.stockpileStat')}</span><b style="color:${yardColour}">` +
        `${s.stockpileUsed} / ${s.stockpileCapacity}</b></div>` +
      // Only once there is an armoury. Before that the line would read 0 / 0
      // and say nothing except that a building exists you have not met yet.
      (s.armouryCapacity
        ? `<div class="row"><span>${tr('hud.armouryStat')}</span><b style="color:${armouryColour}">` +
          `${s.armouryUsed} / ${s.armouryCapacity}</b></div>`
        : '') +
      // The storehouses' shelf, shared by every kind: what the three stores
      // above could not hold. Only once there is one, like the armoury.
      (s.shelfCapacity
        ? `<div class="row" title="${tr('hud.depotShelf')}">` +
          `<span>${tr('hud.storehouses')}</span><b style="color:${fill(s.shelfUsed, s.shelfCapacity)}">` +
          `${s.shelfUsed} / ${s.shelfCapacity}</b></div>`
        : '') +
      `<div class="row hist" data-res="popularity" title="${tr('hud.clickHistory', { label: tr('hud.popularityStat') })}">` +
        `<span>${tr('hud.popularityStat')}</span><b>${pct}</b></div>` +
      `<div class="bar"><i style="width:${pct}%;background:${colour}"></i></div>` +
      // Only shown when it matters. A permanent "Enemies 0" row trains the eye
      // to skip the line that one day says something else.
      (foes ? `<div class="row"><span style="color:var(--warn)">${tr('hud.enemies')}</span>` +
              `<b style="color:var(--warn)">${foes}</b></div>` : '');

    // build buttons: affordability, selection and how many you already have
    const built: Record<string, number> = {};
    for (const b of s.buildings) built[b.name] = (built[b.name] ?? 0) + 1;
    for (const b of Array.from(this.buildPanel.querySelectorAll('button'))) {
      const name = (b as HTMLElement).dataset.name!;
      const def = BUILDINGS[name];
      b.classList.toggle('on', this.placement.selected === name);
      b.classList.toggle('poor', !s.canAfford(def.cost));
      const tally = b.querySelector('.n') as HTMLElement | null;
      if (tally) {
        const n = built[name] ?? 0;
        // Blank at zero rather than "0". A grid of zeroes is noise, and the
        // number is only interesting once there is one to count.
        tally.textContent = n ? String(n) : '';
        tally.style.display = n ? '' : 'none';
        // Replit integration: say what the number is. Playtesters read the
        // badge on Stockpile and Granary as an error count; it is how many you
        // have, and a painted store counts every square laid, so a modest
        // stockpile already shows a big number.
        const label = def.label.toLowerCase();
        const what = storeSquare(def)
          ? tn('hud.badgeSquares', n, { label })
          : tn('hud.badgeHave', n, { label });
        if (n && tally.title !== what) tally.title = what;
      }
    }
    for (const b of Array.from(this.controls.querySelectorAll('button'))) {
      const el = b as HTMLElement;
      if (el.dataset.ration) b.classList.toggle('on', s.rations === el.dataset.ration);
      if (el.dataset.tax) b.classList.toggle('on', s.taxLevel === Number(el.dataset.tax));
      if (el.dataset.speed) b.classList.toggle('on', s.speed === Number(el.dataset.speed));
    }

    // market: stock, standing-order state and the running trade tally
    for (const el of Array.from(this.marketPanel.querySelectorAll('[data-res]'))) {
      const r = (el as HTMLElement).dataset.res as Resource;
      el.textContent = `${RESOURCE_LABELS[r]} (${s.stock[r]})`;
    }
    for (const el of Array.from(this.marketPanel.querySelectorAll('[data-lvl]'))) {
      const e = el as HTMLElement;
      const r = e.dataset.lvl as Resource;
      const kind = e.dataset.kind as 'buy' | 'sell';
      const t = s.trade[r];
      const on = kind === 'buy' ? t.buyOn : t.sellOn;
      e.textContent = String(kind === 'buy' ? t.buyLevel : t.sellLevel);
      e.classList.toggle('off', !on);
    }
    for (const b of Array.from(this.marketPanel.querySelectorAll('[data-tog]'))) {
      const e = b as HTMLElement;
      const t = s.trade[e.dataset.tog as Resource];
      b.classList.toggle('on', e.dataset.kind === 'buy' ? t.buyOn : t.sellOn);
    }
    const noMarket = this.marketPanel.querySelector('[data-role="nomarket"]') as HTMLElement;
    if (noMarket) noMarket.style.display = s.hasMarket ? 'none' : 'block';
    const totals = this.marketPanel.querySelector('[data-role="totals"]') as HTMLElement;
    if (totals) {
      totals.innerHTML =
        `<span>${tr('hud.tradeEarned')}</span><b class="g">${Math.round(s.tradeIncome)}</b>` +
        `<span>${tr('hud.spent')}</span><b class="w">${Math.round(s.tradeSpend)}</b>`;
    }

    // --- right panel: only the visible view is rendered ----------------
    const led = s.ledger;
    const fmt = (n: number) => (n >= 9.95 ? n.toFixed(0) : n.toFixed(1));

    if (this.view === 'food' && !this.rightPanel.classList.contains('hidden')) {
      const foodMade = FOOD_RESOURCES.reduce((n, f) => n + led.producedPerMin(f), 0);
      const foodNeed = s.foodDemandPerMin;
      const foodNet = foodMade - foodNeed;
      const left = s.foodMinutesLeft;
      const netCls = foodNet > 0.05 ? 'g' : foodNet < -0.05 ? 'w' : 'n';

      const aleMade = led.producedPerMin('ale');
      const aleNeed = s.aleDemandPerMin;
      const cover = Math.round(s.aleCoverage * 100);
      const coverCls = cover >= 90 ? 'g' : cover >= 40 ? 'n' : 'w';
      const aleBlock = s.innCapacity === 0
        ? `<div class="fr"><span>${tr('hud.ale')}</span><b class="dim">${tr('hud.noInn')}</b></div>`
        : `<div class="fr"><span>${tr('hud.drinking')}</span><b class="${coverCls}">${cover}%</b></div>` +
          `<div class="fr"><span>${tr('hud.madeDrunk')}</span>` +
          `<b>${fmt(aleMade)} / ${fmt(aleNeed)}</b></div>` +
          `<div class="fr"><span>${tr('hud.atInns')}</span>` +
          `<b class="${s.aleInInns > 0 ? 'g' : 'w'}">${s.aleInInns}</b></div>`;

      this.views.food.innerHTML =
        `<h4>${tr('hud.foodBalance')}</h4>` +
        `<div class="food">` +
          `<div class="fr"><span>${tr('hud.produced')}</span><b class="g">${fmt(foodMade)} ${tr('hud.perMin')}</b></div>` +
          `<div class="fr"><span>${tr('hud.eaten')}</span><b class="w">${fmt(foodNeed)} ${tr('hud.perMin')}</b></div>` +
          `<div class="fr"><span>${tr('hud.balance')}</span><b class="${netCls}">` +
            `${foodNet > 0 ? '+' : ''}${fmt(foodNet)} ${tr('hud.perMin')}</b></div>` +
          (left !== null
            ? `<div class="fr"><span>${tr('hud.storesLast')}</span><b class="w">${fmt(left)} ${tr('hud.min')}</b></div>`
            : `<div class="fr"><span>${tr('hud.stores')}</span><b class="g">${tr('hud.holding')}</b></div>`) +
        `</div>` +
        `<h4>${tr('hud.ale')}</h4><div>${aleBlock}</div>`;
    }

    if (this.view === 'popularity' && !this.rightPanel.classList.contains('hidden')) {
      const factors = s.popularityBreakdown();
      const sign = (v: number) =>
        (v > 0 ? '+' : '') + (Math.abs(v) < 10 ? v.toFixed(1).replace('.0', '') : Math.round(v));
      const rows = factors.map(f => {
        const zero = Math.abs(f.value) < 0.05;
        const colour = f.value > 0.05 ? 'g' : f.value < -0.05 ? 'w' : '';
        return `<div class="pf${zero ? ' zero' : ''}"><span>${f.label}</span>` +
               `<b class="${colour}">${sign(f.value)}</b></div>`;
      }).join('');
      const now = Math.round(s.popularity);
      const rate = s.popularityRate;
      // The net rate is the number that decides everything, so it is the one
      // spelled out: not "heading for 51" but "+6 a minute, so this is going
      // to 100". A player balancing taxes against ale is reading this line.
      const drift = Math.abs(rate) < 0.05 ? tr('hud.steady')
        : rate > 0 ? (now >= 100 ? tr('hud.atBest') : tr('hud.rising'))
        : (now <= 0 ? tr('hud.rockBottom') : tr('hud.falling'));
      const mins = Math.abs(rate) < 0.05 ? null
        : rate > 0 ? (100 - s.popularity) / rate : s.popularity / -rate;
      const eta = mins === null || mins > 90 ? ''
        : ` — ${mins < 1 ? tr('hud.underMinute') : tr('hud.aboutMin', { n: Math.round(mins) })}`;
      this.views.popularity.innerHTML =
        `<h4>${tr('hud.popularityHead', { now, drift })}</h4>${rows}` +
        `<div class="pf total"><span>${tr('hud.netPerMin')}</span>` +
        `<b class="${rate > 0.05 ? 'g' : rate < -0.05 ? 'w' : ''}">${sign(rate)}</b></div>` +
        (eta ? `<div class="hint">${rate > 0 ? tr('hud.reaching100') : tr('hud.reaching0')}${eta}</div>` : '');
    }

    if (this.view === 'production' && !this.rightPanel.classList.contains('hidden')) {
      let rows = '';
      for (const r of ALL_RESOURCES) {
        const made = led.producedPerMin(r);
        const used = led.consumedPerMin(r);
        if (made < 0.05 && used < 0.05 && s.stock[r] === 0) continue;
        const net = made - used;
        const cls = net > 0.05 ? 'g' : net < -0.05 ? 'w' : '';
        rows += `<tr><td class="name">${RESOURCE_LABELS[r]}</td>` +
                `<td class="r">${fmt(made)}</td>` +
                `<td class="r dim">${fmt(used)}</td>` +
                `<td class="r ${cls}">${net > 0 ? '+' : ''}${fmt(net)}</td></tr>`;
      }
      if (!rows) rows = `<tr><td class="dim" colspan="4">${tr('hud.nothingProduced')}</td></tr>`;
      this.views.production.innerHTML =
        `<h4>${tr('hud.perMinute')}</h4><table>${rows}</table>` +
        (led.warm ? '' : `<div class="hint">${tr('hud.measuring')}</div>`);
    }

    if (this.view === 'barracks' && !this.rightPanel.classList.contains('hidden')) {
      const panel = this.views.barracks;
      for (const el of Array.from(panel.querySelectorAll('[data-need]'))) {
        const need = (el as HTMLElement).dataset.need!;
        (el as HTMLElement).style.display =
          s.buildings.some(b => b.name === need) ? 'none' : '';
      }
      const counts = this.armyCounts();
      let total = 0;
      for (const el of Array.from(panel.querySelectorAll('[data-count]'))) {
        const name = (el as HTMLElement).dataset.count!;
        const n = counts[name] ?? 0;
        total += n;
        el.textContent = n ? `${n}` : '';
      }
      for (const el of Array.from(panel.querySelectorAll('[data-recruit]'))) {
        const b = el as HTMLButtonElement;
        const t = SOLDIER_TYPES[b.dataset.recruit!];
        // Grey out for the reason it cannot be bought, and say which.
        const src = s.buildings.some(b => b.name === t.from);
        const why = !src ? tr('hud.buildFirst', { building: BUILDINGS[t.from]?.label ?? t.from })
          : s.idle < 1 ? tr('hud.noIdlePeasant')
          : s.gold < t.gold ? tr('hud.notEnoughGold')
          : !s.canAfford(t.cost) ? tr('hud.notEnoughMaterials')
          : '';
        b.classList.toggle('poor', why !== '');
        b.title = why || t.description;
      }
      const tot = panel.querySelector('[data-role="armytotal"]');
      if (tot) tot.textContent = String(total);
    }

    // notices
    // Replit integration: real-time lifetime (see NOTICE_LIFE_MS), and at most
    // MAX_NOTICES on screen -- the newest -- so a burst does not wall off the
    // middle of the view.
    const now = performance.now();
    const MAX_NOTICES = 4;
    const live = s.notices
      .filter(n => now - n.shownAt < NOTICE_LIFE_MS[n.kind])
      .slice(-MAX_NOTICES);
    const sig = live.map(n => `${n.id}x${n.count}`).join(',');
    if (sig !== this.noticeSig) {
      this.noticeSig = sig;
      this.notices.innerHTML = live.map(n => {
        const go = n.where
          ? ` data-go="${n.where.x},${n.where.z}" title="${tr('hud.clickToLook')}"` : '';
        const times = n.count > 1 ? ` ×${n.count}` : '';
        return `<div class="${n.kind}${n.where ? ' go' : ''}"${go}>${n.text}${times}</div>`;
      }).join('');
    }

    void RATIONS;
  }

  /** Relabel chrome that was built once, after the player changes language. */
  /** A build button's tooltip: name, cost in the current language, description. */
  private costText(name: string): string {
    return Object.entries(BUILDINGS[name].cost)
      .map(([r, n]) => `${n} ${RESOURCE_LABELS[r as keyof typeof RESOURCE_LABELS].toLowerCase()}`)
      .join(', ') || tr('hud.costFree');
  }

  private buildTitle(name: string): string {
    const def = BUILDINGS[name];
    const cost = this.costText(name);
    let title = `${def.label} \u2014 ${cost}\n${def.description}`;
    if (TURNABLE.has(name)) title += `\n${tr('hud.turnsHint')}`;
    return title;
  }

  refreshLocale(): void {
    for (const b of Array.from(this.buildPanel.querySelectorAll<HTMLButtonElement>('button[data-name]'))) {
      if (b.dataset.name && BUILDINGS[b.dataset.name]) b.title = this.buildTitle(b.dataset.name);
    }
    const paused = this.pausedBanner.querySelector('span');
    if (paused) paused.textContent = tr('hud.paused');
    for (const b of Array.from(this.controls.querySelectorAll<HTMLButtonElement>('[data-speed]'))) {
      const lvl = SPEED_LEVELS[Number(b.dataset.speed)];
      if (lvl) b.textContent = lvl.label;
    }
    for (const b of Array.from(this.controls.querySelectorAll<HTMLButtonElement>('[data-ration]'))) {
      b.textContent = tr(`hud.ration.${b.dataset.ration}`);
    }
    const taxKeys = ['tax.short.none', 'tax.short.low', 'tax.short.fair', 'tax.short.high'] as const;
    for (const b of Array.from(this.controls.querySelectorAll<HTMLButtonElement>('[data-tax]'))) {
      b.textContent = tr(taxKeys[Number(b.dataset.tax)]);
    }
    for (const b of Array.from(this.controls.querySelectorAll<HTMLButtonElement>('[data-vol-key]'))) {
      if (b.dataset.volKey) b.textContent = tr(b.dataset.volKey);
    }
    this.syncSound?.();
    for (const btn of Array.from(this.buildBar.querySelectorAll<HTMLButtonElement>('button[data-group]'))) {
      const gi = Number(btn.dataset.group);
      const group = BUILD_MENU[gi];
      if (group) btn.innerHTML = `<i>${gi + 1}</i>${group.label}`;
    }
    for (const icon of Array.from(this.buildBar.querySelectorAll<HTMLElement>('[data-name]'))) {
      const def = BUILDINGS[icon.dataset.name ?? ''];
      const span = icon.parentElement?.querySelector('span');
      if (def && span) span.textContent = def.label;
      const c = icon.parentElement?.querySelector('span.c');
      if (def && c) c.textContent = this.costText(icon.dataset.name ?? '');
    }
    if (this.demolishBtn) {
      this.demolishBtn.innerHTML = `<i>X</i>${tr('hud.demolish')}`;
      this.demolishBtn.title = tr('hud.demolishTitle');
    }
    const recHead = this.views.barracks.querySelector('h4');
    if (recHead) recHead.textContent = tr('hud.recruitment');
    const rally = this.views.barracks.querySelector('button.tog');
    if (rally && !rally.getAttribute('data-recruit')) rally.textContent = tr('hud.setRally');
    for (const b of Array.from(this.views.barracks.querySelectorAll<HTMLButtonElement>('[data-recruit]'))) {
      b.textContent = tr('hud.recruit');
    }
    const mHead = this.marketPanel?.querySelector('h4');
    if (mHead) mHead.textContent = tr('hud.market');
    const noM = this.marketPanel?.querySelector<HTMLElement>('[data-role="nomarket"]');
    if (noM) noM.textContent = tr('hud.buildMarket');
    if (this.viewSelect) {
      for (const o of Array.from(this.viewSelect.options)) {
        const key = VIEW_KEYS[o.value as ViewName];
        if (key) o.textContent = tr(key);
      }
    }
    const hide = this.rightPanel?.querySelector<HTMLElement>('[data-role="hide-panel"]');
    if (hide) hide.title = tr('hud.hidePanel');
    const keysHint = this.controls?.querySelector<HTMLElement>('[data-role="keys-hint"]');
    if (keysHint) keysHint.innerHTML = tr('hud.keysHint');
    const troopsHint = this.views?.barracks?.querySelector<HTMLElement>('[data-role="troops-hint"]');
    if (troopsHint) troopsHint.innerHTML = tr('hud.troopsHint');
    const hintbar = this.controls?.querySelector('.hintbar');
    if (hintbar) {
      const hidden = this.controls?.querySelector('[data-role="keys-hint"]')?.classList.contains('hidden');
      hintbar.innerHTML = `<span>${tr('hud.controls')}</span><span class="tw">${hidden ? tr('hud.show') : tr('hud.hide')}</span>`;
    }
    for (const el of Array.from(this.marketPanel?.querySelectorAll<HTMLElement>('[data-i18n]') ?? [])) {
      if (el.dataset.i18n) el.textContent = tr(el.dataset.i18n);
    }
    for (const b of Array.from(this.marketPanel?.querySelectorAll<HTMLButtonElement>('[data-buy-now]') ?? [])) {
      b.title = tr('hud.buyNow', { n: b.dataset.buyNow ?? '' });
    }
    for (const b of Array.from(this.marketPanel?.querySelectorAll<HTMLButtonElement>('[data-sell-now]') ?? [])) {
      b.title = tr('hud.sellNow', { n: b.dataset.sellNow ?? '' });
    }
    for (const b of Array.from(this.marketPanel?.querySelectorAll<HTMLButtonElement>('[data-tog][data-kind]') ?? [])) {
      const r = b.dataset.tog as Resource;
      const kind = b.dataset.kind;
      if (!r || !RESOURCE_LABELS[r]) continue;
      b.title = kind === 'buy'
        ? tr('hud.autoBuy', { resource: RESOURCE_LABELS[r] })
        : tr('hud.autoSell', { resource: RESOURCE_LABELS[r] });
    }
  }
}
