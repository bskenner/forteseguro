import type * as THREE from 'three';

/**
 * Replit integration: graphics quality, chosen by the player or by the
 * measured frame rate.
 *
 * - `high` is the game as it always drew: the screen's own pixel density (up
 *   to 2x) and soft 2048px shadows.
 * - `low` draws at 1x and uses a 1024px hard-edged shadow map: for machines
 *   that cannot hold a playable rate otherwise. The player picks it.
 * - `auto` (the default) starts out as `high` and then watches the real frame
 *   rate: when it stays under ~28 fps the canvas is drawn at a lower
 *   resolution, a step at a time, and raised again once there is headroom.
 *   Shadows and everything else are left alone -- the HUD is HTML and stays
 *   sharp; only the 3D view softens, and only on a machine that needs it.
 *
 * On a 2x laptop screen with an integrated GPU, the first step alone (2x to
 * 1.5x) is ~44% fewer pixels to shade.
 */
export type GraphicsMode = 'auto' | 'high' | 'low';
export const GRAPHICS_MODES: GraphicsMode[] = ['auto', 'high', 'low'];
const KEY = 'fiefdom.graphics';

export function readGraphicsMode(): GraphicsMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'high' || v === 'low' ? v : 'auto';
  } catch { return 'auto'; }
}

export function saveGraphicsMode(mode: GraphicsMode): void {
  try { localStorage.setItem(KEY, mode); } catch { /* not kept, still applied */ }
}

/** Fired on window by the settings button; main.ts applies it. */
export const GRAPHICS_EVENT = 'fiefdom-graphics';

/** Seconds of frames judged at a time. */
const WINDOW_S = 2;
const SLOW_FPS = 28;
const FAST_FPS = 52;

export class GraphicsQuality {
  mode: GraphicsMode;
  /** The pixel ratios auto may use, best first. */
  private levels: number[];
  private level = 0;
  private winStart = -1;
  private frames = 0;
  private goodWindows = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    /** Switch the shadow map between full (true) and reduced (false). */
    private setShadowsFull: (full: boolean) => void,
    mode = readGraphicsMode(),
  ) {
    const top = Math.min(window.devicePixelRatio || 1, 2);
    this.levels = [...new Set([top, 1.5, 1.25, 1, 0.85, 0.7].filter(r => r <= top))];
    this.mode = mode;
    this.apply();
  }

  /** The pixel ratio in force, as a share of the screen's, for display. */
  get scale(): number {
    return this.renderer.getPixelRatio() / Math.min(window.devicePixelRatio || 1, 2);
  }

  setMode(mode: GraphicsMode): void {
    this.mode = mode;
    saveGraphicsMode(mode);
    this.level = 0;
    this.apply();
  }

  private apply(): void {
    const ratio = this.mode === 'low' ? Math.min(1, this.levels[0])
      : this.mode === 'high' ? this.levels[0]
      : this.levels[this.level];
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.setShadowsFull(this.mode !== 'low');
    this.winStart = -1;
  }

  /**
   * Call once per displayed frame with performance.now(). Frames more than
   * a second apart (a hidden tab, a stall while loading) restart the window
   * rather than count against the machine.
   */
  frame(now: number, lastFrameMs: number): void {
    if (this.mode !== 'auto') return;
    if (this.winStart < 0 || lastFrameMs > 1000) { this.winStart = now; this.frames = 0; return; }
    this.frames++;
    const span = (now - this.winStart) / 1000;
    if (span < WINDOW_S) return;
    const fps = this.frames / span;
    this.winStart = now; this.frames = 0;
    if (fps < SLOW_FPS && this.level < this.levels.length - 1) {
      this.level++;
      this.goodWindows = 0;
      this.apply();
    } else if (fps > FAST_FPS && this.level > 0) {
      // Climb back only after several comfortable windows in a row, so a
      // machine on the edge does not flip back and forth.
      if (++this.goodWindows >= 3) { this.level--; this.goodWindows = 0; this.apply(); }
    } else {
      this.goodWindows = 0;
    }
  }
}
