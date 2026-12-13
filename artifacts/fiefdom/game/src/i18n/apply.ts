/**
 * Copy the current language's labels onto the live data tables so existing
 * `def.label` / `RESOURCE_LABELS` call sites pick up translations without a
 * rewrite of every tooltip. English originals live in the `en` dictionary
 * (and still in the source of defs.ts, which is the documentation).
 */
import { setApplyHook, t, tn } from './locale';
import {
  BUILDINGS, SOLDIER_TYPES, RESOURCE_LABELS, STORE_LABELS, BUILD_MENU,
  SPEED_LEVELS, TAX_LEVELS, RATIONS, setGoodName,
  type Resource, type Store,
} from '../game/defs';
import { MAPS, ratings as mapRatings } from '../game/maps';
import { DIFFICULTY } from '../game/lord';
import { KEEP_COLOURS } from '../game/custom';
import { BANNERS } from '../game/banners';

const BUILDING_NAMES = Object.keys(BUILDINGS);
const SOLDIER_NAMES = Object.keys(SOLDIER_TYPES);
const RESOURCE_NAMES = Object.keys(RESOURCE_LABELS) as Resource[];
const STORE_NAMES = Object.keys(STORE_LABELS) as Store[];

// Keep the English label of a map rating so we can re-translate after a switch.
const RATING_KEYS: Record<string, string> = {
  Farmland: 'farmland',
  Stone: 'stone',
  Timber: 'timber',
  Marsh: 'marsh',
  Water: 'water',
  Relief: 'relief',
};

export function applyLocaleToData(): void {
  for (const name of BUILDING_NAMES) {
    const def = BUILDINGS[name];
    def.label = t(`bldg.${name}.label`);
    def.description = t(`bldg.${name}.desc`);
  }
  for (const name of SOLDIER_NAMES) {
    const def = SOLDIER_TYPES[name];
    def.label = t(`unit.${name}.label`);
    def.description = t(`unit.${name}.desc`);
  }
  for (const r of RESOURCE_NAMES) {
    RESOURCE_LABELS[r] = t(`res.${r}.label`);
  }
  for (const s of STORE_NAMES) {
    STORE_LABELS[s] = t(`store.${s}`);
  }
  BUILD_MENU.forEach((group, i) => {
    group.label = t(`menu.group.${GROUP_IDS[i]}`);
  });
  (SPEED_LEVELS as unknown as { label: string; mult: number }[])[0].label = t('speed.pause');
  (SPEED_LEVELS as unknown as { label: string; mult: number }[])[1].label = t('speed.slow');
  (SPEED_LEVELS as unknown as { label: string; mult: number }[])[2].label = t('speed.normal');
  (SPEED_LEVELS as unknown as { label: string; mult: number }[])[3].label = t('speed.fast');

  (TAX_LEVELS as unknown as { label: string }[])[0].label = t('tax.none');
  (TAX_LEVELS as unknown as { label: string }[])[1].label = t('tax.low');
  (TAX_LEVELS as unknown as { label: string }[])[2].label = t('tax.fair');
  (TAX_LEVELS as unknown as { label: string }[])[3].label = t('tax.high');
  (TAX_LEVELS as unknown as { label: string }[])[4].label = t('tax.bribe');

  RATIONS.none.label = t('rations.none');
  RATIONS.half.label = t('rations.half');
  RATIONS.normal.label = t('rations.normal');
  RATIONS.extra.label = t('rations.extra');
  RATIONS.double.label = t('rations.double');

  DIFFICULTY.easy.label = t('ai.diff.easy');
  DIFFICULTY.normal.label = t('ai.diff.normal');
  DIFFICULTY.heavy.label = t('ai.diff.heavy');

  const KEEP_NAME_KEYS = ['colour.you', 'colour.redLord', 'colour.blueLord', 'colour.violetLord'] as const;
  KEEP_COLOURS.forEach((c, i) => { if (KEEP_NAME_KEYS[i]) c.name = t(KEEP_NAME_KEYS[i]); });

  const BANNER_KEYS = ['banner.red', 'banner.blue', 'banner.violet', 'banner.green', 'banner.white', 'banner.black', 'banner.teal'] as const;
  BANNERS.forEach((b, i) => { if (BANNER_KEYS[i]) b.name = t(BANNER_KEYS[i]); });

  for (const m of MAPS) {
    // Custom / player-painted maps keep the name the player typed.
    if (m.custom) continue;
    m.name = t(`map.${m.id}.name`);
    m.blurb = t(`map.${m.id}.blurb`);
  }

  setGoodName((r, n) => tn(`res.${r}`, n));
}

/**
 * BUILD_MENU has two groups with category 'castle' (Castle / Stores) and
 * several under 'town'. Snapshot the English source label once, at module
 * load, so a later apply still knows which key to use.
 */
const GROUP_KEYS: Record<string, string> = {
  Castle: 'castle',
  Stores: 'stores',
  Town: 'town',
  Faith: 'faith',
  Fear: 'fear',
  Industry: 'industry',
  Farms: 'farms',
  'Food & Ale': 'food',
  Weapons: 'weapons',
};

const GROUP_IDS = BUILD_MENU.map((g, i) => GROUP_KEYS[g.label] ?? `${g.category}-${i}`);

// Re-translate a ratings() result (labels are produced from English literals
// each call, so the caller should wrap them).
export function translateRatingLabel(englishOrCurrent: string): string {
  const key = RATING_KEYS[englishOrCurrent] ?? englishOrCurrent;
  return t(`map.rating.${key}`);
}

export { mapRatings };

setApplyHook(applyLocaleToData);
