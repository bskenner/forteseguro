/**
 * Replit integration: a progress bar with a percentage for the loading veil.
 *
 * The veil used to show only a line of text ("loading models 40/146…"), which
 * on a slow first load sat for minutes with no sense of how far along it was.
 * This draws, inside the existing #loading element, the heading the boot code
 * already put there, a bar, a percentage, and a detail line. Each loader
 * reports its own 0..1 fraction; the bar shows their weighted sum, weighted by
 * roughly how much each one has to download.
 */
import { t } from '../i18n';
export interface LoadingBar {
  /** Report one stage's progress (0..1) and optionally what it is doing. */
  stage(name: string, fraction: number, detail?: string): void;
  /** Set the detail line without moving the bar. */
  detail(text: string): void;
  /** Fill the bar (used for the final "warming up the graphics" step). */
  complete(detail?: string): void;
}

export function createLoadingBar(el: HTMLElement, weights: Record<string, number>): LoadingBar {
  const heading = el.textContent?.trim() || t('load.loading');
  el.textContent = '';
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:8px;justify-items:center;width:min(420px,80vw)';
  const title = document.createElement('div');
  title.textContent = heading;
  const track = document.createElement('div');
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  track.style.cssText = 'width:100%;height:10px;border:1px solid rgba(200,170,110,.45);'
    + 'border-radius:5px;overflow:hidden;background:rgba(200,170,110,.08)';
  const fill = document.createElement('div');
  fill.style.cssText = 'height:100%;width:0;background:#c8a456;transition:width .2s';
  track.appendChild(fill);
  const pct = document.createElement('div');
  pct.style.cssText = 'font-size:13px;color:#f0c869';
  const line = document.createElement('div');
  line.style.cssText = 'font-size:12px;opacity:.75;min-height:1.5em';
  box.append(title, track, pct, line);
  el.appendChild(box);

  const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  const done: Record<string, number> = {};
  let shown = -1;
  const paint = (forced?: number) => {
    let sum = 0;
    for (const [name, w] of Object.entries(weights)) sum += w * (done[name] ?? 0);
    // Never move backwards (a stage can report a smaller detail fraction
    // after a bigger one when it switches phase), never claim 100% early.
    const value = forced ?? Math.min(99, Math.floor((sum / total) * 100));
    if (value <= shown) return;
    shown = value;
    fill.style.width = `${value}%`;
    pct.textContent = `${value}%`;
    track.setAttribute('aria-valuenow', String(value));
  };
  paint();
  return {
    stage(name, fraction, detail) {
      if (!(name in weights)) return;
      done[name] = Math.max(done[name] ?? 0, Math.min(1, Math.max(0, fraction)));
      if (detail !== undefined) line.textContent = detail;
      paint();
    },
    detail(text) { line.textContent = text; },
    complete(detail) {
      if (detail !== undefined) line.textContent = detail;
      paint(100);
    },
  };
}
