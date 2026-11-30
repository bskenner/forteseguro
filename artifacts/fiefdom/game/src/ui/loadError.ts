/**
 * Replit integration: what the loading veil shows when the game cannot start.
 *
 * It used to be one line, "error: <message>", and nothing to press. A failed
 * download is usually the connection, so this says that, names the file that
 * could not be fetched, and offers a Retry that reloads the page -- which, in
 * a multiplayer match, rejoins the seat the server is holding.
 */
import { AssetLoadError } from '../engine/fetchRetry';

export function showLoadError(err: unknown): void {
  const loading = document.getElementById('loading');
  if (!loading) return;
  const e = err instanceof Error ? err : new Error(String(err));
  loading.classList.remove('done');
  loading.textContent = '';

  const box = document.createElement('div');
  box.id = 'load-error';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'display:grid;gap:10px;justify-items:center;text-align:center;'
    + 'width:min(560px,90vw);pointer-events:auto';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:15px;color:#f0c869';
  const detail = document.createElement('div');
  detail.style.cssText = 'font-size:12px;opacity:.8;line-height:1.6';
  const url = document.createElement('code');
  url.style.cssText = 'font-size:11px;opacity:.7;word-break:break-all';

  if (e instanceof AssetLoadError) {
    title.textContent = 'A game file could not be downloaded.';
    detail.textContent = 'This is usually a slow or interrupted connection. It was tried '
      + 'several times. Check your connection and press Retry.';
    try { url.textContent = new URL(e.url, location.href).href; } catch { url.textContent = e.url; }
  } else {
    title.textContent = 'The game could not start.';
    detail.textContent = e.message;
  }

  const retry = document.createElement('button');
  retry.id = 'load-retry';
  retry.textContent = 'RETRY';
  retry.style.cssText = 'margin-top:6px;padding:8px 22px;font:inherit;font-size:13px;cursor:pointer;'
    + 'color:#10100e;background:#c8a456;border:0;border-radius:3px';
  retry.onclick = () => location.reload();

  box.append(title, detail);
  if (url.textContent) box.append(url);
  box.append(retry);
  loading.appendChild(box);
}
