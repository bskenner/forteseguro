/**
 * Replit integration: "waiting for the other players to finish loading…".
 *
 * Shown on the loading veil once this client is ready, until the server's
 * `go` (see net/match.ts and docker/lobby.mjs). A player on a slow line can
 * take minutes over the first download, so there is a way out: after a while
 * a button lets the one who is waiting start on their own, and in any case
 * the client gives up waiting a little after the server would have.
 */
import type { MatchRuntime } from '../net/match';
import type { LoadingBar } from './loadingBar';
import { t } from '../i18n';

/** When the "start without waiting" button appears. */
export const SKIP_AFTER_MS = 30_000;
/** The server stops waiting at 300 s; this is only the backstop for a lost `go`. */
export const GIVE_UP_AFTER_MS = 320_000;

export function waitForMatchStart(mp: MatchRuntime, bar: LoadingBar): Promise<void> {
  // An older server has no synchronised start: begin now, as before.
  if (!mp.announceLoaded() || mp.started) return Promise.resolve();
  const loading = document.getElementById('loading');

  return new Promise<void>(resolve => {
    const describe = () => {
      const names = mp.waitingFor;
      bar.complete(names.length
        ? t('startGate.waitingNamed', { names: names.join(', ') })
        : t('startGate.waiting'));
    };
    describe();

    const skip = document.createElement('button');
    skip.id = 'start-skip';
    skip.textContent = t('startGate.skip');
    skip.hidden = true;
    skip.style.cssText = 'margin-top:14px;padding:6px 16px;font:inherit;font-size:12px;cursor:pointer;'
      + 'color:#e8dcc0;background:transparent;border:1px solid rgba(200,170,110,.5);'
      + 'border-radius:3px;pointer-events:auto';
    loading?.appendChild(skip);

    const timers = [
      window.setInterval(describe, 500),
      window.setTimeout(() => { skip.hidden = false; }, SKIP_AFTER_MS),
      window.setTimeout(() => finish(), GIVE_UP_AFTER_MS),
    ];
    let off = () => {};
    const finish = () => {
      for (const t of timers) { clearInterval(t); clearTimeout(t); }
      off();
      skip.remove();
      resolve();
    };
    off = mp.onStart(() => finish());
    skip.onclick = () => finish();
  });
}
