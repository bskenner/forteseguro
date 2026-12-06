/**
 * Pure input decisions for right-click and Escape.
 *
 * Kept out of main.ts so the "what should this click do?" table can be tested
 * without booting a canvas. The bindings (pan, place, order) live with the
 * handlers; only the choice among them is here.
 */

/** Same slop as the existing left-drag pan, in CSS pixels of |dx|+|dy|. */
export const DRAG_SLOP = 3;

export type ToolState = {
  placingRally: boolean;
  placingPatrol: boolean;
  placingBuilding: boolean;
  demolishing: boolean;
  troopsSelected: boolean;
  /** A selected building or leftover army selection with no order to issue. */
  hasSelection: boolean;
};

export type RightClickState = ToolState & {
  /** True once the pointer moved past DRAG_SLOP while the right button was down. */
  dragged: boolean;
};

export type RightClickAction =
  | 'ignore'
  | 'cancel-rally'
  | 'cancel-patrol'
  | 'cancel-placement'
  | 'cancel-demolish'
  | 'order'
  | 'deselect'
  | 'noop';

export type EscapeAction =
  | 'cancel-rally'
  | 'cancel-patrol'
  | 'cancel-placement'
  | 'cancel-demolish'
  | 'deselect'
  | 'pause';

/**
 * What a right button release should do.
 *
 * A drag is a camera pan (handled by the pointer handler) and must not also
 * cancel a tool or issue an order. A click without a drag backs out of the
 * tool in hand. With troops selected and no tool in hand, the click is an
 * RTS move / garrison / patrol order -- that is the existing, documented role
 * of the right button, and deselecting would steal it. Troops are dropped
 * with Esc or a left-click on empty ground.
 */
export function decideRightClick(s: RightClickState): RightClickAction {
  if (s.dragged) return 'ignore';
  if (s.placingRally) return 'cancel-rally';
  if (s.placingPatrol) return 'cancel-patrol';
  if (s.placingBuilding) return 'cancel-placement';
  if (s.demolishing) return 'cancel-demolish';
  if (s.troopsSelected) return 'order';
  if (s.hasSelection) return 'deselect';
  return 'noop';
}

/**
 * Esc backs out of the current tool, then clears a leftover selection, and
 * only then opens the pause menu.
 */
export function decideEscape(s: ToolState): EscapeAction {
  if (s.placingRally) return 'cancel-rally';
  if (s.placingPatrol) return 'cancel-patrol';
  if (s.placingBuilding) return 'cancel-placement';
  if (s.demolishing) return 'cancel-demolish';
  if (s.troopsSelected || s.hasSelection) return 'deselect';
  return 'pause';
}
