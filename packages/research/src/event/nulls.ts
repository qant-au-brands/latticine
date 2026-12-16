import type {SessionBars} from '@latticine/core';

/**
 * The two simulations behind an event study's p-values.
 *
 * The shift: the event marks moved round the sample by a random offset, wrapping at the ends.
 * The share of bars and the way events cluster stay as they are; only their timing against
 * the returns changes.
 *
 * The rebuilt series: the instrument's bars rebuilt from its own autocorrelation, each shock in
 * its own place with a random sign, and the condition run again on them. Used when the
 * condition reads the instrument's own prices.
 */

/**
 * The smallest distance an event may be moved: the longest horizon plus the condition's
 * warm-up, plus one. A moved event's forward window then never holds the bars that made the
 * original event, and the original's window never holds the bars the moved one reads.
 */
export function minimumOffset(longestHorizon: number, warmup: number): number {
  return longestHorizon + warmup + 1;
}

/** The offset for a draw `u` in [0, 1): a whole number from `floor` to `size - floor`, both included. */
export function offsetFor(u: number, size: number, floor: number): number {
  const span = size - 2 * floor + 1;
  if (span < 1) throw new Error(`a sample of ${size} bars is too short to move events at least ${floor} bars`);
  return floor + Math.floor(u * span);
}

/** The mean of `values` at the event positions moved `offset` places round the sample. */
export function shiftedMean(values: Float64Array, events: Int32Array, offset: number): number {
  const n = values.length;
  let s = 0;
  for (let k = 0; k < events.length; k++) s += values[(events[k]! + offset) % n]!;
  return s / events.length;
}

function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * The sign of a bar's shock in one rebuild, from that rebuild's key and the bar's opening time
 * (UTC seconds). Bars at the same time on two instruments get the same sign, so instruments
 * that move together still do in the rebuilt series.
 */
export function shockSign(key: number, time: number): 1 | -1 {
  return fmix32(Math.imul(Math.floor(time / 60), 0x9e3779b1) ^ fmix32(key >>> 0)) >>> 31 ? 1 : -1;
}

/** Each bar's shape, as log distances, and the close-to-close log returns (none for bar 0). */
export interface BarShapes {
  /** From the last close to this bar's open. */
  gap: Float64Array;
  /** From the higher of open and close up to the high. */
  upper: Float64Array;
  /** From the lower of open and close down to the low. */
  lower: Float64Array;
  /** ln(close / last close); 0 for bar 0. */
  returns: Float64Array;
}

export function barShapes(bars: SessionBars): BarShapes {
  const n = bars.t.length;
  const shapes = {gap: new Float64Array(n), upper: new Float64Array(n), lower: new Float64Array(n), returns: new Float64Array(n)};
  for (let i = 0; i < n; i++) {
    const o = bars.o[i]!;
    const c = bars.c[i]!;
    shapes.upper[i] = Math.log(bars.h[i]! / Math.max(o, c));
    shapes.lower[i] = Math.log(Math.min(o, c) / bars.l[i]!);
    if (i > 0) {
      shapes.gap[i] = Math.log(o / bars.c[i - 1]!);
      shapes.returns[i] = Math.log(c / bars.c[i - 1]!);
    }
  }
  return shapes;
}

/**
 * Bars rebuilt from close-to-close log returns (`returns[i]` for bar i; bar 0 is kept as it
 * is). Each bar keeps its own opening gap and wicks, volume, time and trading day, so its high
 * and low stay on the right side of its open and close.
 */
export function rebuildBars(bars: SessionBars, shapes: BarShapes, returns: ArrayLike<number>): SessionBars {
  const n = bars.t.length;
  const out: SessionBars = {t: bars.t, d: bars.d, v: bars.v, o: new Array(n), h: new Array(n), l: new Array(n), c: new Array(n)};
  out.o[0] = bars.o[0]!;
  out.h[0] = bars.h[0]!;
  out.l[0] = bars.l[0]!;
  out.c[0] = bars.c[0]!;
  for (let i = 1; i < n; i++) {
    const last = out.c[i - 1]!;
    const o = last * Math.exp(shapes.gap[i]!);
    const c = last * Math.exp(returns[i]!);
    out.o[i] = o;
    out.c[i] = c;
    out.h[i] = Math.max(o, c) * Math.exp(shapes.upper[i]!);
    out.l[i] = Math.min(o, c) * Math.exp(-shapes.lower[i]!);
  }
  return out;
}
