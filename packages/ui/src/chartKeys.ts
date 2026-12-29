/** The bars a chart shows, as places along its bar axis: bar i is at i. */
export interface View {
  min: number;
  max: number;
}

/** The fewest bars a view shows. */
const MIN_SPAN = 10;
/** The room after the last bar that a chart opens with, and End goes back to. */
export const LATEST_MARGIN = 3;
/** One press of + or -: the same step as one notch of the wheel. */
export const ZOOM_STEP = 1.15;

/** The widest a view of `n` places goes: all of them and a margin. */
const maxSpan = (n: number) => n + 20;

/**
 * Holds a view to the bars: no narrower than ten bars, no wider than all of them and a margin,
 * and with no more than half of itself off either end. `n` is the places of the bar axis: the
 * bars, and the empty places after the last of them where a line is drawn ahead.
 */
export function clampView(min: number, max: number, n: number): View {
  const span = Math.min(Math.max(max - min, MIN_SPAN), maxSpan(n));
  const lo = Math.min(Math.max(min, -0.5 - span * 0.5), n - 0.5 - span * 0.5);
  return {min: lo, max: lo + span};
}

/** The view a chart opens with, and comes back to: the latest `bars` of its `places`, and the margin after the last. */
export function latestView(places: number, bars: number): View {
  return {min: Math.max(-0.5, places - bars - 0.5), max: places - 0.5 + LATEST_MARGIN};
}

/**
 * The view to keep when the lines of a chart change and its `n` bars do not, the room after
 * the last bar going from `was` places to `now`. A view that reached the last bar moves with
 * the room, so that a line newly drawn ahead of the bars is in view and room that is gone is
 * not; a view further back stays where it is.
 */
export function keptView(view: View, n: number, was: number, now: number): View {
  const by = view.max >= n - 0.5 ? now - was : 0;
  return {min: view.min + by, max: view.max + by};
}

/** What a chart has in front of it when a key is pressed. */
export interface ChartState extends View {
  /** How many bars there are. */
  n: number;
  /** The empty places after the last bar, where a line is drawn ahead of the bars. None when left out. */
  ahead?: number;
  /** The bar that is picked, when one is. */
  picked: number | null;
  /** Whether a bar can be picked: Path is on. */
  canPick: boolean;
}

/** What a key does to a chart: another view, or another picked bar (none, when it is let go). */
export type ChartKey = {view: View} | {pick: number | null};

/** A key press, as much of it as matters here. */
export interface KeyPress {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

/**
 * The keys of a chart in focus. Left and Right pan a tenth of the view, + and - zoom about its
 * middle, Home and End go to the first and the latest bars. With Path on, Enter picks the bar
 * in the middle of the view; Left and Right then move the picked bar in place of the view, and
 * Escape lets it go. Any other key is not the chart's, and neither is one pressed with Alt, Ctrl
 * or the command key, which with + and - is the browser's own zoom. The view goes as far as the
 * room after the last bar; only a bar is picked.
 */
export function chartKey(press: KeyPress, state: ChartState): ChartKey | null {
  const {min, max, n} = state;
  if (n === 0 || press.altKey || press.ctrlKey || press.metaKey) return null;
  const picked = state.canPick ? state.picked : null;
  const places = n + (state.ahead ?? 0);
  const span = max - min;
  const pan = (way: number) => {
    const step = Math.max(1, span / 10) * way;
    return {view: clampView(min + step, max + step, places)};
  };
  const zoom = (factor: number) => {
    // The width is held to its limits first, so that a view as far in or out as it goes stays put.
    const wide = Math.min(Math.max(span * factor, MIN_SPAN), maxSpan(places));
    const middle = (min + max) / 2;
    return {view: clampView(middle - wide / 2, middle + wide / 2, places)};
  };
  switch (press.key) {
    case 'ArrowRight':
      return picked === null ? pan(1) : {pick: Math.min(picked + 1, n - 1)};
    case 'ArrowLeft':
      return picked === null ? pan(-1) : {pick: Math.max(picked - 1, 0)};
    case '+':
    case '=':
      return zoom(1 / ZOOM_STEP);
    case '-':
    case '_':
      return zoom(ZOOM_STEP);
    case 'Home':
      return {view: clampView(-0.5, -0.5 + span, places)};
    case 'End':
      return {view: clampView(places - 0.5 + LATEST_MARGIN - span, places - 0.5 + LATEST_MARGIN, places)};
    case 'Enter':
      return state.canPick && picked === null ? {pick: Math.min(Math.max(Math.round((min + max) / 2), 0), n - 1)} : null;
    case 'Escape':
      return picked === null ? null : {pick: null};
    default:
      return null;
  }
}
