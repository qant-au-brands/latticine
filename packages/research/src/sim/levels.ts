/**
 * The path inside a bar, from shorter bars of the same instrument.
 *
 * A bar's open, high, low and close do not say whether the high or the low came first. Shorter
 * bars do, down to their own length: an M5 bar is five M1 bars, an M1 bar sixty S1 bars. Each
 * level of shorter bars is used where it covers a bar, which means its bars inside the bar's
 * period reach the bar's own high and low (within half a tick, or exactly when the tick is not
 * known). A gap in them is allowed as long as the extremes are there. Each shorter bar is
 * itself read through the next level down where that level covers it, and only the shortest
 * bars of all leave the order of their high and low to a rule.
 *
 * Ticks fit the same scheme later: a tick is a bar whose open, high, low and close are equal,
 * so it covers exactly and never needs a rule.
 */

import {type Bars, type Calendar, shutThroughout, type Timeframe, TIMEFRAME_SECONDS} from '@latticine/core';
import {nearestHighFirst, shortestHighFirst} from './path.ts';

/** One level of shorter bars of the same instrument. */
export interface PathLevel {
  timeframe: Timeframe;
  /** In time order. */
  bars: Bars;
  /** Where they came from, for the explanation: a file name. */
  source: string;
}

/** The levels shorter than `timeframe`, coarsest first, as the settling tries them. */
export function finerLevels(levels: PathLevel[], timeframe: Timeframe): PathLevel[] {
  return levels.filter(l => TIMEFRAME_SECONDS[l.timeframe] < TIMEFRAME_SECONDS[timeframe]).sort((a, b) => TIMEFRAME_SECONDS[b.timeframe] - TIMEFRAME_SECONDS[a.timeframe]);
}

/** The first index whose value is at least `x`. */
export function lowerBound(values: number[], x: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Bars [lo, hi) of `levels[level]` stand for a longer bar. */
export interface Cover {
  level: number;
  lo: number;
  hi: number;
}

/** Half a tick, or 0 (exact) when the tick is not known. A hair is added for floating point. */
export const toleranceFor = (tickSize: number | undefined) => (tickSize && tickSize > 0 ? tickSize / 2 + 1e-12 : 1e-12);

/**
 * The coarsest level, from `levels[start]` on (coarsest first), whose bars opening in
 * [open, close) reach `high` and `low` within `tolerance`, or null when none does.
 */
export function coverOf(levels: PathLevel[], start: number, open: number, close: number, high: number, low: number, tolerance: number): Cover | null {
  for (let level = start; level < levels.length; level++) {
    const bars = levels[level]!.bars;
    const lo = lowerBound(bars.t, open);
    const hi = lowerBound(bars.t, close);
    if (lo >= hi) continue;
    let h = -Infinity;
    let l = Infinity;
    for (let j = lo; j < hi; j++) {
      if (bars.h[j]! > h) h = bars.h[j]!;
      if (bars.l[j]! < l) l = bars.l[j]!;
    }
    if (Math.abs(h - high) <= tolerance && Math.abs(l - low) <= tolerance) return {level, lo, hi};
  }
  return null;
}

/** How the view orders the high and low of a bar with no shorter bars to go by. */
export const VIEW_RULES = ['shortest', 'nearest', 'highFirst', 'lowFirst'] as const;
export type ViewRule = (typeof VIEW_RULES)[number];

export function viewRuleHighFirst(rule: ViewRule, o: number, h: number, l: number, c: number): boolean {
  switch (rule) {
    case 'shortest':
      return shortestHighFirst(o, h, l, c);
    case 'nearest':
      return nearestHighFirst(o, h, l, c);
    case 'highFirst':
      return true;
    case 'lowFirst':
      return false;
  }
}

/**
 * How a bar's path was built: `data` when shorter bars cover it and every shorter bar inside
 * is covered in turn wherever a level below has bars inside the bar; `mixed` when shorter bars
 * cover it but some inside had nothing below to cover them, so the rule ordered them at a
 * coarser level than the rest; `rule` when no shorter bars cover it at all. A level with no
 * bars anywhere inside the bar (seconds kept for last month only, say) does not count, so a bar
 * read evenly down to its minutes is `data`.
 */
export type PathClass = 'data' | 'mixed' | 'rule';

export interface PathWaypoint {
  /** UTC seconds. Exact for a bar's open and close; spaced evenly inside a bar the rule ordered. */
  t: number;
  price: number;
  kind: 'open' | 'high' | 'low' | 'close';
  /** Whether this point's place in the order comes from the data or from the rule. */
  from: 'data' | 'rule';
  /** The time is not known, only spaced evenly inside its bar. */
  estimated: boolean;
  /** The timeframe of the bar this point belongs to. */
  timeframe: Timeframe;
}

export interface LevelUse {
  timeframe: Timeframe;
  source: string;
  /** Bars of this level in the path. */
  bars: number;
  /** Of those, how many the next level down covered (0 at the shortest level). */
  covered: number;
  /** Periods with the market open and no bar of this level, inside the bars it stands for. */
  missing: number;
}

export interface BarPath {
  class: PathClass;
  waypoints: PathWaypoint[];
  /** The levels used, coarsest first. */
  levels: LevelUse[];
  /** The length of the shortest bars the path reaches. */
  finest: Timeframe;
  /** The shortest bars (or the bar itself) whose high and low the rule ordered. */
  ruled: number;
  /** Whether the bar's high came before its low, and whether the data or the rule says so. */
  highFirst: boolean;
  highFirstFrom: 'data' | 'rule';
}

export interface BarInput {
  /** UTC seconds of the open, and of the close (the next bar's open). */
  t: number;
  close: number;
  o: number;
  h: number;
  l: number;
  c: number;
  timeframe: Timeframe;
}

/** The levels with at least one bar opening in [open, close). */
export function levelsWithin(levels: PathLevel[], open: number, close: number): PathLevel[] {
  return levels.filter(l => lowerBound(l.bars.t, open) < lowerBound(l.bars.t, close));
}

interface Leaf {
  /** Index of its open in the waypoints. */
  at: number;
  h: number;
  l: number;
  ordered: 'data' | 'rule';
}

/**
 * The path through one bar, for the view: every shorter bar that covers it, read down to the
 * shortest bars available, with the rule ordering the high and low inside each shortest bar.
 * `levels` are the instrument's shorter bars (any order); `calendar` is used only to count the
 * missing bars.
 */
export function barPath(bar: BarInput, allLevels: PathLevel[], rule: ViewRule, tolerance: number, calendar?: Calendar): BarPath {
  const levels = levelsWithin(finerLevels(allLevels, bar.timeframe), bar.t, bar.close);
  const waypoints: PathWaypoint[] = [];
  const leaves: Leaf[] = [];
  const uses = levels.map(l => ({timeframe: l.timeframe, source: l.source, bars: 0, covered: 0, missing: 0}));
  let fellBack = false;

  const leaf = (t: number, close: number, o: number, h: number, l: number, c: number, timeframe: Timeframe) => {
    const known = o === h || o === l; // the open is an extreme, so the other comes after it
    const highFirst = known ? o === h : viewRuleHighFirst(rule, o, h, l, c);
    const ordered = known ? 'data' : 'rule';
    const third = (close - t) / 3;
    leaves.push({at: waypoints.length, h, l, ordered});
    waypoints.push({t, price: o, kind: 'open', from: 'data', estimated: false, timeframe});
    const [first, second] = highFirst ? (['high', 'low'] as const) : (['low', 'high'] as const);
    waypoints.push({t: t + third, price: first === 'high' ? h : l, kind: first, from: ordered, estimated: true, timeframe});
    waypoints.push({t: t + 2 * third, price: second === 'high' ? h : l, kind: second, from: ordered, estimated: true, timeframe});
    waypoints.push({t: close, price: c, kind: 'close', from: 'data', estimated: false, timeframe});
  };

  const expand = (t: number, close: number, o: number, h: number, l: number, c: number, timeframe: Timeframe, start: number, top: boolean): boolean => {
    const cover = coverOf(levels, start, t, close, h, l, tolerance);
    if (!cover) {
      if (!top && start < levels.length) fellBack = true;
      leaf(t, close, o, h, l, c, timeframe);
      return false;
    }
    const level = levels[cover.level]!;
    const use = uses[cover.level]!;
    const span = TIMEFRAME_SECONDS[level.timeframe];
    if (calendar) {
      let open = 0;
      for (let s = t; s < close; s += span) if (!shutThroughout(calendar, s * 1000, span)) open++;
      const present = level.bars.t.slice(cover.lo, cover.hi).filter(s => !shutThroughout(calendar, s * 1000, span)).length;
      use.missing += Math.max(0, open - present);
    }
    for (let j = cover.lo; j < cover.hi; j++) {
      use.bars++;
      const b = level.bars;
      const next = Math.min(b.t[j]! + span, close);
      if (expand(b.t[j]!, next, b.o[j]!, b.h[j]!, b.l[j]!, b.c[j]!, level.timeframe, cover.level + 1, false)) use.covered++;
    }
    return true;
  };

  const covered = expand(bar.t, bar.close, bar.o, bar.h, bar.l, bar.c, bar.timeframe, 0, true);

  // The shortest bars where the path first reaches its highest and its lowest price.
  let hi = 0;
  let lo = 0;
  leaves.forEach((x, k) => {
    if (x.h > leaves[hi]!.h) hi = k;
    if (x.l < leaves[lo]!.l) lo = k;
  });
  let highFirst: boolean;
  let highFirstFrom: 'data' | 'rule';
  if (hi !== lo) {
    highFirst = hi < lo;
    highFirstFrom = 'data';
  } else {
    highFirst = waypoints[leaves[hi]!.at + 1]!.kind === 'high';
    highFirstFrom = leaves[hi]!.ordered;
  }
  const used = uses.filter(u => u.bars > 0);
  return {
    class: !covered ? 'rule' : fellBack ? 'mixed' : 'data',
    waypoints,
    levels: used,
    finest: used.at(-1)?.timeframe ?? bar.timeframe,
    ruled: leaves.filter(x => x.ordered === 'rule').length,
    highFirst,
    highFirstFrom,
  };
}

/**
 * The class of each bar's path (see PathClass), for shading a chart. `closes[i]` is the close
 * of bar i in UTC seconds.
 */
export function pathClasses(bars: Bars, closes: ArrayLike<number>, timeframe: Timeframe, allLevels: PathLevel[], tolerance: number): PathClass[] {
  const finer = finerLevels(allLevels, timeframe);
  let levels = finer;
  const classes: PathClass[] = [];
  /** 0 covered all the way down, 1 fell back somewhere, -1 not covered. */
  const walk = (t: number, close: number, h: number, l: number, start: number): number => {
    const cover = coverOf(levels, start, t, close, h, l, tolerance);
    if (!cover) return -1;
    if (cover.level === levels.length - 1) return 0;
    const level = levels[cover.level]!;
    const span = TIMEFRAME_SECONDS[level.timeframe];
    for (let j = cover.lo; j < cover.hi; j++) {
      if (walk(level.bars.t[j]!, Math.min(level.bars.t[j]! + span, close), level.bars.h[j]!, level.bars.l[j]!, cover.level + 1) !== 0) return 1;
    }
    return 0;
  };
  for (let i = 0; i < bars.t.length; i++) {
    levels = levelsWithin(finer, bars.t[i]!, closes[i]!);
    const r = walk(bars.t[i]!, closes[i]!, bars.h[i]!, bars.l[i]!, 0);
    classes.push(r === -1 ? 'rule' : r === 0 ? 'data' : 'mixed');
  }
  return classes;
}
