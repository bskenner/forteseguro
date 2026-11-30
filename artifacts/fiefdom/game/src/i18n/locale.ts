/**
 * Language layer for player-facing text.
 *
 * English strings are the historical ones (the game's original wording).
 * The default language in the browser is Brazilian Portuguese.
 * Node tests default to English so existing assertions keep working.
 *
 * Storage: `fiefdom.locale` in localStorage always, and via the save `store`
 * so a signed-in account keeps the choice as well.
 */

export type Locale = 'pt-BR' | 'en';

export const LOCALE_KEY = 'fiefdom.locale';
export const LOCALE_EVENT = 'fiefdom-locale';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type Params = Record<string, string | number>;

type Table = Record<string, string>;

let tables: Record<Locale, Table> = { 'pt-BR': {}, en: {} };
let locale: Locale = defaultLocale();
let store: StorageLike | undefined;
const bindings: { el: HTMLElement; render: () => void }[] = [];

function defaultLocale(): Locale {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  if (env) {
    const forced = env.FIEFDOM_LOCALE;
    if (forced === 'en' || forced === 'pt-BR') return forced;
    if (env.NODE_TEST_CONTEXT) return 'en';
  }
  return 'pt-BR';
}

export function registerTables(pt: Table, en: Table): void {
  tables = { 'pt-BR': pt, en };
}

export function parseLocale(raw: string | null | undefined): Locale | null {
  if (raw === 'en' || raw === 'pt-BR') return raw;
  if (raw === 'pt' || raw === 'pt-br' || raw === 'pt_BR') return 'pt-BR';
  if (raw === 'en-US' || raw === 'en-GB') return 'en';
  return null;
}

function readStored(from?: StorageLike): Locale | null {
  const acc = parseLocale(from?.getItem(LOCALE_KEY));
  if (acc) return acc;
  try {
    return parseLocale(localStorage.getItem(LOCALE_KEY));
  } catch {
    return null;
  }
}

function persist(next: Locale, into?: StorageLike): void {
  try { localStorage.setItem(LOCALE_KEY, next); } catch { /* private mode */ }
  try { into?.setItem(LOCALE_KEY, next); } catch { /* store is best-effort */ }
}

export function getLocale(): Locale {
  return locale;
}

export function t(key: string, params?: Params): string {
  const s = tables[locale][key] ?? tables.en[key];
  if (s == null) return key;
  return params ? interpolate(s, params) : s;
}

export function tn(key: string, n: number, params?: Params): string {
  const form = n === 1 ? 'one' : 'other';
  return t(`${key}.${form}`, { n, ...params });
}

export function hasKey(key: string): boolean {
  return key in tables.en || key in tables['pt-BR'];
}

/** Translate a network note/err that carries a key, or fall back to raw text. */
export function noteText(msg: { msg?: string; k?: string; p?: Params }): string {
  if (msg.k) return t(String(msg.k), msg.p);
  return String(msg.msg ?? '');
}

function interpolate(s: string, params: Params): string {
  return s.replace(/\{(\w+)\}/g, (all, k: string) =>
    params[k] == null ? all : String(params[k]));
}

export function tableKeys(which: Locale): string[] {
  return Object.keys(tables[which]).sort();
}

/**
 * Keep a node's text (or HTML) in sync when the language changes.
 * `render` should assign textContent / innerHTML itself.
 */
export function bindI18n(el: HTMLElement, render: () => void): void {
  render();
  bindings.push({ el, render });
}

export function refreshI18nBindings(): void {
  for (let i = bindings.length - 1; i >= 0; i--) {
    const b = bindings[i];
    if (!b.el.isConnected) {
      bindings.splice(i, 1);
      continue;
    }
    b.render();
  }
}

export function setStorage(next?: StorageLike): void {
  store = next;
}

/**
 * Pick the language, persist it, relabel data tables, and tell the UI.
 * Safe to call before or after `initLocale`.
 */
export function setLocale(next: Locale, into: StorageLike | undefined = store): void {
  const loc = parseLocale(next) ?? locale;
  const changed = loc !== locale;
  locale = loc;
  persist(loc, into);
  applyHook();
  if (typeof document !== 'undefined') {
    document.documentElement.lang = loc === 'pt-BR' ? 'pt-BR' : 'en';
    const title = t('menu.documentTitle');
    if (title !== 'menu.documentTitle') document.title = title;
  }
  if (changed && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCALE_EVENT, { detail: loc }));
  }
  refreshI18nBindings();
}

let applyHook: () => void = () => { /* filled in by apply.ts */ };

export function setApplyHook(fn: () => void): void {
  applyHook = fn;
}

/**
 * Read the stored choice (account store wins when it has one, else
 * localStorage, else the default) and apply it.
 */
export function initLocale(from?: StorageLike): Locale {
  store = from;
  const picked = readStored(from) ?? defaultLocale();
  locale = picked;
  persist(picked, from);
  applyHook();
  if (typeof document !== 'undefined') {
    document.documentElement.lang = picked === 'pt-BR' ? 'pt-BR' : 'en';
    const title = t('menu.documentTitle');
    if (title !== 'menu.documentTitle') document.title = title;
  }
  return picked;
}

/** Map a sign-in / register error (keyed from the server, or a known English fallback) to the current language. */
const AUTH_FALLBACK: Record<string, string> = {
  'A username is 3 to 16 letters, digits, - or _.': 'auth.usernameRules',
  'That does not look like an email address.': 'auth.badEmail',
  'That name is taken.': 'auth.nameTaken',
  'There is already an account for that address.': 'auth.emailTaken',
  'That name or email is already registered.': 'auth.alreadyRegistered',
  'Wrong name or password.': 'auth.wrongPassword',
  'No such account.': 'auth.noAccount',
  'That is not your current password.': 'auth.notCurrentPassword',
  'Could not reach the server.': 'auth.unreachable',
  'The server gave an answer we could not read.': 'auth.badResponse',
  'That did not work.': 'auth.failed',
  'Not signed in.': 'auth.notSignedIn',
};

export function authText(err: { error?: string; k?: string; p?: Params }): string {
  if (err.k) return t(err.k, err.p);
  const msg = err.error ?? '';
  const pw = msg.match(/^A password needs at least (\d+) characters\.$/);
  if (pw) return t('auth.passwordMin', { n: pw[1] });
  const wait = msg.match(/^Too many attempts\. Try again in (\d+) min\.$/);
  if (wait) return t('auth.tooMany', { n: wait[1] });
  const key = AUTH_FALLBACK[msg];
  return key ? t(key) : (msg || t('auth.failed'));
}
