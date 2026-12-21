import {atLeast, type Calendar, DAY_MS, MINUTE_MS, parseClock, resample, type SessionBars, type Timeframe, TIMEFRAME_SECONDS, WEEKDAYS, ymdToMs} from '@latticine/core';
import type {Source} from '../frame/frame.ts';
import {benjaminiHochberg, maxTAdjusted} from '../stats/multiple.ts';
import {sortedQuantile} from '../stats/numerics.ts';
import {twoSidedP} from '../stats/pvalue.ts';
import {Rng, shuffle} from '../stats/rng.ts';
import {type Steps, whole} from '../steps.ts';

/**
 * Seasonality: a grid of local time of day against the weekday of the trading day, with each
 * bar's return, range and volume averaged per cell, per row and per column, and every figure
 * judged by simulation and corrected for the number of figures in its grid. See
 * docs/seasonality.md.
 */

export const SEASON_TIMEFRAMES: readonly Timeframe[] = ['M15', 'M30', 'H1', 'H4'];
/** A figure from fewer bars than this is shown but not tested, and is not in the family. */
export const MINIMUM_BARS = 10;
/** The most simulated figures held at once (figures times simulations), about 120 MB. */
export const SEASON_LIMIT = 15_000_000;
const BP = 10_000;

export type MeasureKey = 'return' | 'range' | 'volume';

export interface SeasonOptions {
  timeframe: Timeframe;
  /** First and last trading day to include, yyyymmdd. */
  from?: number;
  to?: number;
  /** Default 9,999. */
  simulations?: number;
  /** Default 1. */
  seed?: number;
}

export interface SeasonRow {
  /** Local minute of the day the row's bars open at. */
  minute: number;
  label: string;
  /** The calendar pauses for the whole of this row's period. */
  pause: boolean;
}

export interface SeasonColumn {
  /** Weekday of the trading day, 0 Sunday to 6 Saturday. */
  weekday: number;
  label: string;
}

export interface Figure {
  /** A cell, a row margin (that time on every day) or a column margin (that weekday at every time). */
  kind: 'cell' | 'row' | 'column';
  /** Index into `rows`, or null for a column margin. */
  row: number | null;
  /** Index into `columns`, or null for a row margin. */
  column: number | null;
  /** Bars in the figure. */
  n: number;
  /** Mean of the bars' values, or null with no bars. */
  value: number | null;
  /** `value` minus the mean over every bar. */
  difference: number | null;
  /** The 2.5% and 97.5% points of the simulated differences, when tested. */
  band: [number, number] | null;
  /** Two-sided simulation p-value, then Benjamini-Hochberg and family-wise (max-T) adjusted values; null when not tested. */
  p: number | null;
  bh: number | null;
  fwer: number | null;
}

export interface MeasureResult {
  key: MeasureKey;
  label: string;
  unit: string;
  /** The null the figures were judged against. */
  test: 'sign flips' | 'day blocks';
  /** Mean over every bar. */
  overall: number;
  /** Figures with at least MINIMUM_BARS bars: the family the corrections allow for. */
  tested: number;
  figures: Figure[];
}

export interface SeasonalityResult {
  symbol: string;
  calendar: {id: string; name: string; timezone: string; dayStart: string};
  timeframe: Timeframe;
  /** First and last trading day in the sample. */
  from: number;
  to: number;
  bars: number;
  simulations: number;
  seed: number;
  minimumBars: number;
  rows: SeasonRow[];
  columns: SeasonColumn[];
  measures: MeasureResult[];
  notes: string[];
}

export interface Layout {
  rows: SeasonRow[];
  columns: SeasonColumn[];
  /** Each bar's row and column index. */
  row: Int32Array;
  column: Int32Array;
}

const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const weekdayOf = (ymd: number) => new Date(ymdToMs(ymd)).getUTCDay();

/**
 * Where each bar sits in the grid. Rows are local times of day, starting at the calendar's day
 * start so a trading day reads top to bottom; columns are the weekdays of the trading days
 * present, Monday first. A bar's row comes from its opening instant in the calendar's own time
 * zone, so it follows daylight saving.
 */
export function seasonLayout(bars: SessionBars, calendar: Calendar, timeframe: Timeframe): Layout {
  const spanMinutes = TIMEFRAME_SECONDS[timeframe] / 60;
  if (!Number.isInteger(spanMinutes) || (24 * 60) % spanMinutes !== 0) throw new Error(`${timeframe} bars do not divide a day`);
  const span = spanMinutes * MINUTE_MS;
  const start = parseClock(calendar.spec.dayStart) % (24 * 60);
  const breaks = (calendar.spec.breaks ?? []).map(b => ({from: parseClock(b.from) % (24 * 60), to: parseClock(b.to) % (24 * 60)}));
  const inBreak = (m: number) => breaks.some(b => (b.from <= b.to ? m >= b.from && m < b.to : m >= b.from || m < b.to));

  const rows: SeasonRow[] = [];
  for (let s = 0; s < (24 * 60) / spanMinutes; s++) {
    const minute = (start + s * spanMinutes) % (24 * 60);
    let pause = breaks.length > 0;
    for (let k = 0; k < spanMinutes && pause; k++) pause = inBreak((minute + k) % (24 * 60));
    rows.push({minute, label: clock(minute), pause});
  }

  const n = bars.t.length;
  const row = new Int32Array(n);
  const weekday = new Int32Array(n);
  const present = new Set<number>();
  for (let i = 0; i < n; i++) {
    const shifted = calendar.local(bars.t[i]! * 1000) + calendar.shiftMs;
    row[i] = Math.floor((((shifted % DAY_MS) + DAY_MS) % DAY_MS) / span);
    weekday[i] = weekdayOf(bars.d[i]!);
    present.add(weekday[i]!);
  }
  const order = [...present].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const columns = order.map(w => ({weekday: w, label: WEEKDAYS[w]!.charAt(0).toUpperCase() + WEEKDAYS[w]!.slice(1)}));
  const column = new Int32Array(n);
  for (let i = 0; i < n; i++) column[i] = order.indexOf(weekday[i]!);
  return {rows, columns, row, column};
}

/** Close-to-close log return in bp; the first bar has none. The first bar after a pause or a weekend carries the gap. */
export function barReturns(bars: SessionBars): Float64Array {
  const out = new Float64Array(bars.c.length).fill(NaN);
  for (let i = 1; i < bars.c.length; i++) out[i] = Math.log(bars.c[i]! / bars.c[i - 1]!) * BP;
  return out;
}

/** High-to-low log range in bp. */
export function barRanges(bars: SessionBars): Float64Array {
  return Float64Array.from(bars.h, (h, i) => Math.log(h / bars.l[i]!) * BP);
}

/**
 * Each bar's volume over the mean bar volume of its trading day and the two trading days either
 * side (fewer at the ends of the sample). The window holds every weekday, so the shape within the
 * week survives while slow changes, such as a change of units at the source, drop out. NaN where
 * the window has no volume.
 */
export function relativeVolume(bars: SessionBars): Float64Array {
  const n = bars.v.length;
  const dayOf = new Int32Array(n);
  const sums: number[] = [];
  const counts: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0 || bars.d[i] !== bars.d[i - 1]) {
      sums.push(0);
      counts.push(0);
    }
    dayOf[i] = sums.length - 1;
    sums[sums.length - 1]! += bars.v[i]!;
    counts[counts.length - 1]!++;
  }
  const mean = sums.map((_, j) => {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, j - 2); k <= Math.min(sums.length - 1, j + 2); k++) {
      s += sums[k]!;
      c += counts[k]!;
    }
    return s / c;
  });
  return Float64Array.from(bars.v, (v, i) => {
    const m = mean[dayOf[i]!]!;
    return m > 0 && Number.isFinite(m) ? v / m : NaN;
  });
}

/** One measure's bars, in time order, with their places in the grid. */
interface Measured {
  x: Float64Array;
  /** Group indices: cell r * C + c, row margin R * C + r, column margin R * C + R + c. */
  rowOf: Int32Array;
  colOf: Int32Array;
  /** Trading-day index of each bar. */
  dayOf: Int32Array;
  days: number;
}

function measured(values: Float64Array, layout: Layout, bars: SessionBars): Measured {
  const keep: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i]!)) keep.push(i);
  const dayOf = new Int32Array(keep.length);
  let days = 0;
  keep.forEach((i, k) => {
    if (k > 0 && bars.d[i] !== bars.d[keep[k - 1]!]) days++;
    dayOf[k] = days;
  });
  return {
    x: Float64Array.from(keep, i => values[i]!),
    rowOf: Int32Array.from(keep, i => layout.row[i]!),
    colOf: Int32Array.from(keep, i => layout.column[i]!),
    dayOf,
    days: keep.length ? days + 1 : 0,
  };
}

/**
 * Simulated differences for every tested group (`tested[t]` is a group index), one array per
 * group. Returns: each bar's demeaned return keeps its place and gets a random sign. Range and
 * volume: each trading day's values rotate by a random offset within the day, and whole days
 * swap weekday labels.
 */
function* simulate(m: Measured, R: number, C: number, tested: number[], test: MeasureResult['test'], simulations: number, seed: number, overall: number): Steps<Float64Array[]> {
  const G = R * C + R + C;
  const N = m.x.length;
  const nulls = tested.map(() => new Float64Array(simulations));
  const sums = new Float64Array(G);
  const counts = new Float64Array(G);

  if (test === 'sign flips') {
    const y = Float64Array.from(m.x, v => v - overall);
    for (let i = 0; i < N; i++) {
      counts[m.rowOf[i]! * C + m.colOf[i]!]!++;
      counts[R * C + m.rowOf[i]!]!++;
      counts[R * C + R + m.colOf[i]!]!++;
    }
    for (let b = 0; b < simulations; b++) {
      const rng = Rng.forStep(seed, 2 * b);
      sums.fill(0);
      let total = 0;
      let word = 0;
      for (let i = 0; i < N; i++) {
        if ((i & 31) === 0) word = Math.floor(rng.nextF64() * 4294967296);
        const v = (word >>> (i & 31)) & 1 ? y[i]! : -y[i]!;
        const r = m.rowOf[i]!;
        const c = m.colOf[i]!;
        sums[r * C + c]! += v;
        sums[R * C + r]! += v;
        sums[R * C + R + c]! += v;
        total += v;
      }
      const mean = total / N;
      tested.forEach((g, t) => (nulls[t]![b] = sums[g]! / counts[g]! - mean));
      yield;
    }
    return nulls;
  }

  // Day blocks: where each day starts in the bar list, and its weekday column.
  const dayStart = new Int32Array(m.days + 1);
  const dayColumn = new Int32Array(m.days);
  for (let i = N - 1; i >= 0; i--) {
    dayStart[m.dayOf[i]!] = i;
    dayColumn[m.dayOf[i]!] = m.colOf[i]!;
  }
  dayStart[m.days] = N;
  const labels = new Int32Array(m.days);
  for (let b = 0; b < simulations; b++) {
    const rng = Rng.forStep(seed, 2 * b + 1);
    sums.fill(0);
    counts.fill(0);
    labels.set(dayColumn);
    shuffle(rng, labels);
    for (let j = 0; j < m.days; j++) {
      const first = dayStart[j]!;
      const length = dayStart[j + 1]! - first;
      const offset = rng.below(length);
      const c = labels[j]!;
      for (let p = 0; p < length; p++) {
        const v = m.x[first + p]!;
        const r = m.rowOf[first + ((p + offset) % length)]!;
        sums[r * C + c]! += v;
        counts[r * C + c]!++;
        sums[R * C + r]! += v;
        counts[R * C + r]!++;
        sums[R * C + R + c]! += v;
        counts[R * C + R + c]!++;
      }
    }
    tested.forEach((g, t) => (nulls[t]![b] = counts[g]! > 0 ? sums[g]! / counts[g]! - overall : NaN));
    yield;
  }
  return nulls;
}

function* judge(key: MeasureKey, values: Float64Array, layout: Layout, bars: SessionBars, simulations: number, seed: number): Steps<MeasureResult> {
  const meta = {
    return: {label: 'Return', unit: 'bp', test: 'sign flips'},
    range: {label: 'Range', unit: 'bp', test: 'day blocks'},
    volume: {label: 'Volume', unit: '× average', test: 'day blocks'},
  } as const;
  const m = measured(values, layout, bars);
  const R = layout.rows.length;
  const C = layout.columns.length;
  const G = R * C + R + C;
  const sums = new Float64Array(G);
  const counts = new Float64Array(G);
  let total = 0;
  for (let i = 0; i < m.x.length; i++) {
    const v = m.x[i]!;
    const r = m.rowOf[i]!;
    const c = m.colOf[i]!;
    for (const g of [r * C + c, R * C + r, R * C + R + c]) {
      sums[g]! += v;
      counts[g]!++;
    }
    total += v;
  }
  const overall = total / m.x.length;
  const difference = (g: number) => sums[g]! / counts[g]! - overall;
  const tested: number[] = [];
  for (let g = 0; g < G; g++) if (counts[g]! >= MINIMUM_BARS) tested.push(g);

  const nulls = yield* simulate(m, R, C, tested, meta[key].test, simulations, seed, overall);
  const finite = nulls.map(x => (x.every(Number.isFinite) ? x : x.filter(Number.isFinite)));
  const observed = tested.map(difference);
  const p = observed.map((d, t) => twoSidedP(d, finite[t]!));
  const bh = benjaminiHochberg(p);
  const fwer = maxTAdjusted(observed, nulls);
  const at = new Map(tested.map((g, t) => [g, t]));
  const bands = finite.map((x): [number, number] => {
    const sorted = Float64Array.from(x).sort();
    return [sortedQuantile(sorted, 0.025), sortedQuantile(sorted, 0.975)];
  });

  const figure = (g: number, kind: Figure['kind'], row: number | null, column: number | null): Figure => {
    const t = at.get(g);
    const n = counts[g]!;
    return {
      kind,
      row,
      column,
      n,
      value: n ? sums[g]! / n : null,
      difference: n ? difference(g) : null,
      band: t === undefined ? null : bands[t]!,
      p: t === undefined ? null : p[t]!,
      bh: t === undefined ? null : bh[t]!,
      fwer: t === undefined ? null : fwer[t]!,
    };
  };
  const figures: Figure[] = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) figures.push(figure(r * C + c, 'cell', r, c));
  for (let r = 0; r < R; r++) figures.push(figure(R * C + r, 'row', r, null));
  for (let c = 0; c < C; c++) figures.push(figure(R * C + R + c, 'column', null, c));
  return {key, ...meta[key], overall, tested: tested.length, figures};
}

function checkOptions(options: SeasonOptions, source: Source): {simulations: number; seed: number} {
  if (!SEASON_TIMEFRAMES.includes(options.timeframe)) throw new Error(`seasonality works on ${SEASON_TIMEFRAMES.join(', ')} bars, not ${options.timeframe}`);
  if (!atLeast(options.timeframe, source.timeframe)) throw new Error(`${source.symbol} holds ${source.timeframe} bars, so it cannot be gridded at ${options.timeframe}`);
  const simulations = options.simulations ?? 9_999;
  if (!Number.isInteger(simulations) || simulations < 999 || simulations > 99_999) throw new Error('simulations must be a whole number from 999 to 99,999');
  const seed = options.seed ?? 1;
  if (!Number.isSafeInteger(seed)) throw new Error('the seed must be a whole number');
  for (const day of [options.from, options.to]) {
    if (day !== undefined && !(Number.isInteger(day) && day >= 19_000_101 && day <= 29_991_231)) throw new Error(`not a date (yyyymmdd): ${day}`);
  }
  if (options.from !== undefined && options.to !== undefined && options.from > options.to) throw new Error('the first day is after the last');
  return {simulations, seed};
}

export function seasonality(source: Source, options: SeasonOptions): SeasonalityResult {
  return whole(seasonalitySteps(source, options));
}

/**
 * The grid as steps, with a pause after each simulation of each measure. Everything that can
 * refuse it comes with the first step.
 */
export function* seasonalitySteps(source: Source, options: SeasonOptions): Steps<SeasonalityResult> {
  const {simulations, seed} = checkOptions(options, source);
  const calendar = source.calendar;
  const all = resample(source.bars, calendar, options.timeframe, source.timeframe).bars;
  const returns = barReturns(all);
  const keep: number[] = [];
  for (let i = 0; i < all.t.length; i++) {
    if ((options.from === undefined || all.d[i]! >= options.from) && (options.to === undefined || all.d[i]! <= options.to)) keep.push(i);
  }
  if (keep.length < 2) throw new Error(`no ${options.timeframe} bars of ${source.symbol} in that range`);
  const pick = (x: number[]) => keep.map(i => x[i]!);
  const bars: SessionBars = {t: pick(all.t), o: pick(all.o), h: pick(all.h), l: pick(all.l), c: pick(all.c), v: pick(all.v), d: pick(all.d)};
  const layout = seasonLayout(bars, calendar, options.timeframe);

  const figures = layout.rows.length * layout.columns.length + layout.rows.length + layout.columns.length;
  if (figures * simulations > SEASON_LIMIT) {
    throw new Error(`${figures} figures by ${simulations} simulations is too much to hold at once; use at most ${Math.floor(SEASON_LIMIT / figures)} simulations at ${options.timeframe}`);
  }

  const notes: string[] = [];
  const measures: MeasureResult[] = [
    yield* judge('return', Float64Array.from(keep, i => returns[i]!), layout, bars, simulations, seed),
    yield* judge('range', barRanges(bars), layout, bars, simulations, seed),
  ];
  const volume = relativeVolume(bars);
  if (volume.some(Number.isFinite)) measures.push(yield* judge('volume', volume, layout, bars, simulations, seed));
  else notes.push(`${source.symbol} has no volume, so there is no volume grid.`);

  return {
    symbol: source.symbol,
    calendar: {id: calendar.id, name: calendar.spec.name, timezone: calendar.timezone, dayStart: calendar.spec.dayStart},
    timeframe: options.timeframe,
    from: bars.d[0]!,
    to: bars.d.at(-1)!,
    bars: bars.t.length,
    simulations,
    seed,
    minimumBars: MINIMUM_BARS,
    rows: layout.rows,
    columns: layout.columns,
    measures,
    notes,
  };
}
