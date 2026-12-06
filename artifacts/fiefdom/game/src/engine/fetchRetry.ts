/**
 * Replit integration: asset downloads that cannot hang the loading screen.
 *
 * A plain `fetch` has no timeout. On a flaky long-distance link a request can
 * stall with its connection still open, and the loading veil then sits at
 * "loading models 146/146…" forever with nothing to tell the player. Every
 * asset the game cannot start without now goes through here:
 *
 *  - each attempt is aborted if no bytes arrive for `idleMs` (a big download
 *    that is still moving is never cut off, only one that has stopped);
 *  - network errors, timeouts and server errors (5xx, 408, 429) are retried
 *    with backoff, a couple of times;
 *  - after that it throws an AssetLoadError naming the URL, which the boot
 *    code turns into a message with a Retry button.
 *
 * A 404 is not retried: it is an answer, not a hiccup. Callers for whom a
 * missing file is normal (an optional animation, a model this build does not
 * ship) use `fetchOptionalBytes`, which returns null for it.
 */

import { t } from '../i18n';

export class AssetLoadError extends Error {
  readonly url: string;
  constructor(url: string, why: string) {
    super(t('assets.couldNotDownload', { url, why }));
    this.name = 'AssetLoadError';
    this.url = url;
  }
}

export interface FetchOptions {
  /** Bytes so far and the expected total (0 if the server did not say). */
  onProgress?: (received: number, total: number) => void;
  /** Abort an attempt after this long with no bytes arriving. */
  idleMs?: number;
  /** Wait before each retry; its length is the number of retries. */
  delays?: number[];
}

/** Two retries: about 0.6 s and 2 s after the first and second failures. */
export const RETRY_DELAYS = [600, 2000];
export const IDLE_TIMEOUT_MS = 30_000;

class NotRetryable extends Error {}
class Missing extends Error {}

const retryableStatus = (s: number) => s >= 500 || s === 408 || s === 429;

async function attempt(url: string, opts: FetchOptions, allow404: boolean): Promise<ArrayBuffer> {
  const ctl = new AbortController();
  const idle = opts.idleMs ?? IDLE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timedOut = true; ctl.abort(); }, idle);
  };
  arm();
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (res.status === 404 && allow404) throw new Missing();
    if (!res.ok) {
      const err = `HTTP ${res.status}`;
      if (retryableStatus(res.status)) throw new Error(err);
      throw new NotRetryable(err);
    }
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body) {
      const buf = await res.arrayBuffer();
      opts.onProgress?.(buf.byteLength, total);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      arm();
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      opts.onProgress?.(received, total);
    }
    const out = new Uint8Array(received);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.byteLength; }
    return out.buffer;
  } catch (e) {
    if (timedOut) throw new Error(t('assets.noData', { s: Math.round(idle / 1000) }));
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function withRetries(url: string, opts: FetchOptions, allow404: boolean): Promise<ArrayBuffer | null> {
  const delays = opts.delays ?? RETRY_DELAYS;
  for (let n = 0; ; n++) {
    try {
      return await attempt(url, opts, allow404);
    } catch (e) {
      if (e instanceof Missing) return null;
      const why = e instanceof Error ? e.message : String(e);
      if (e instanceof NotRetryable) throw new AssetLoadError(url, why);
      if (n >= delays.length) {
        throw new AssetLoadError(url, t('assets.tried', { why, n: n + 1 }));
      }
      console.warn(`[assets] ${url}: ${why}; retrying (${n + 1}/${delays.length})`);
      await new Promise(r => setTimeout(r, delays[n]));
    }
  }
}

/** The whole body, or an AssetLoadError after the retries. */
export async function fetchBytes(url: string, opts: FetchOptions = {}): Promise<ArrayBuffer> {
  const buf = await withRetries(url, opts, false);
  return buf!;
}

/** As fetchBytes, but a 404 answers null instead of failing. */
export function fetchOptionalBytes(url: string, opts: FetchOptions = {}): Promise<ArrayBuffer | null> {
  return withRetries(url, opts, true);
}

/** A JSON asset. A body that does not parse is reported against its URL too. */
export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const buf = await fetchBytes(url, opts);
  try {
    return JSON.parse(new TextDecoder().decode(buf)) as T;
  } catch {
    throw new AssetLoadError(url, t('assets.badJson'));
  }
}
