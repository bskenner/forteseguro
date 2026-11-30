import { en } from './en';
import { pt } from './pt';
import { registerTables, t as translate } from './locale';

// Side-effect: hook applyLocaleToData into setLocale / initLocale.
import './apply';

registerTables(pt, en);

export {
  t, tn, getLocale, setLocale, initLocale, setStorage, parseLocale,
  bindI18n, refreshI18nBindings, hasKey, tableKeys, noteText, authText,
  LOCALE_KEY, LOCALE_EVENT,
  type Locale, type Params, type StorageLike,
} from './locale';
export { applyLocaleToData, translateRatingLabel } from './apply';
export { languageControl } from './control';
export { en } from './en';
export { pt } from './pt';

// Handy alias used at a few call sites.
export const tr = translate;
