import type {Timeframe} from '@latticine/core';
import {evaluate, type ExprContext} from '../expr/evaluate.ts';
import {ExprError} from '../expr/parse.ts';
import {buildFrame, type Frame, type Source, withPrices} from '../frame/frame.ts';
import {arRebuild, arResiduals, type ARFit, fitAR} from '../stats/ar.ts';
import {benjaminiHochberg, bonferroni} from '../stats/multiple.ts';
import {quantile} from '../stats/numerics.ts';
import {twoSidedP} from '../stats/pvalue.ts';
import {Rng} from '../stats/rng.ts';
import {type Steps, whole} from '../steps.ts';
import {barShapes, type BarShapes, minimumOffset, offsetFor, rebuildBars, shiftedMean, shockSign} from './nulls.ts';

/**
 * The event study: when a condition holds, what happens over the next bars?
 *
 * Each bar where the condition is true is an event. Its forward return at horizon h is
 * ln(close[i + h] / close[i]), from the close of the event bar, the first moment the condition
 * is known. The events' mean forward return is compared with the mean over every bar in the
 * sample, which is what a filter on for the same share of bars at random times gives on
 * average. Significance comes from simulation (see nulls.ts), because overlapping events are
 * not independent. Each instrument is reported on its own, then pooled.
 *
 * What it reports is a measurement of the data. It is not advice to trade.
 */

export interface EventStudyOptions {
  /** A true-or-false expression, such as `RSI(14) < 30`. */
  condition: string;
  timeframe: Timeframe;
  /** Bars ahead, one to six of them, each from 1 to 500. 1, 5 and 20 unless given. */
  horizons?: number[];
  /** Simulated draws behind each p-value, 19 to 20,000. 999 unless given. */
  simulations?: number;
  seed?: number;
  /** The clock the condition's indicators are timed by, in milliseconds; the machine's when left out. */
  now?: () => number;
}

export interface Summary {
  count: number;
  /** Basis points of log return. */
  mean: number;
  median: number;
  /** The share above zero. */
  up: number;
}

export interface EventRow {
  /** The instrument's symbol, or `pooled`. */
  instrument: string;
  horizon: number;
  events: Summary;
  /** Every bar in the sample: the random filter. */
  all: Summary;
  /** events.mean - all.mean, basis points. */
  difference: number;
  /** 2.5% and 97.5% of the simulated differences under the test used. */
  band: [number, number];
  /** Two-sided, from shifting the events. */
  pShift: number;
  /** Two-sided, from rebuilt series, when the condition reads the instrument's own prices. */
  pRebuilt?: number;
  /** The p-value the corrections use: pRebuilt when there is one, otherwise pShift. */
  p: number;
  bonferroni: number;
  bh: number;
}

export interface InstrumentResult {
  symbol: string;
  bars: number;
  /** Bars in the sample: the condition known, and a full window at the longest horizon. */
  sample: number;
  events: number;
  share: number;
  /** The bars the condition reads back before it can be true: its own warm-up. */
  warmup: number;
  minimumOffset: number;
  /** The autoregression the rebuilt series came from, when used. */
  ar?: {order: number; coefficients: number[]};
  /** Frame bar indices of the events. */
  eventBars: number[];
  /** Forward returns in 40 bins over the 0.5% to 99.5% range of all bars; the end bins take the rest. */
  histograms: {horizon: number; edges: number[]; events: number[]; all: number[]}[];
}

export interface EventStudyResult {
  condition: string;
  timeframe: Timeframe;
  horizons: number[];
  simulations: number;
  seed: number;
  /** Which simulation the main p-values come from. */
  test: 'shift' | 'rebuilt';
  instruments: InstrumentResult[];
  /** Each instrument's rows by horizon, then the pooled rows when there are two or more instruments. */
  rows: EventRow[];
}

/** The most bar evaluations the rebuilt series may take, summed over instruments. */
export const REBUILD_LIMIT = 20_000_000;

/**
 * The most steps the functions of a condition may take over a whole study. On rebuilt series the
 * condition is worked out again for every simulation, so what one expression may take
 * (`WORK_LIMIT`) is far too much to take a thousand times. This is about ten seconds, as long
 * again as the dearest study takes without such functions.
 */
export const CONDITION_LIMIT = 10_000_000_000;

/**
 * The most seconds the indicators of a condition may take over a whole study. They have no count
 * of steps, so on rebuilt series they go by the clock: how long they took on the prices as they
 * are, times the simulations.
 */
export const CONDITION_SECONDS = 60;

const BP = 10_000;
const BINS = 40;

/** The sample: bars where the condition is known and a full window at the longest horizon follows. */
export interface Sample {
  /** Frame bar index of each sample bar. */
  index: Int32Array;
  /** Positions in the sample (not bar indices) of the events. */
  events: Int32Array;
  /** The first bar where the condition is known. */
  warmup: number;
}

export function sampleOf(condition: Float64Array, longestHorizon: number): Sample {
  const index: number[] = [];
  const events: number[] = [];
  let warmup = -1;
  for (let i = 0; i + longestHorizon < condition.length; i++) {
    const c = condition[i]!;
    if (Number.isNaN(c)) continue;
    if (warmup < 0) warmup = i;
    if (c !== 0) events.push(index.length);
    index.push(i);
  }
  return {index: Int32Array.from(index), events: Int32Array.from(events), warmup: Math.max(warmup, 0)};
}

/** Forward log returns in basis points: ln(close[i + h] / close[i]) for each sample bar i. */
export function forwardReturns(closes: ArrayLike<number>, index: Int32Array, horizon: number): Float64Array {
  const out = new Float64Array(index.length);
  for (let j = 0; j < index.length; j++) out[j] = Math.log(closes[index[j]! + horizon]! / closes[index[j]!]!) * BP;
  return out;
}

function summary(values: ArrayLike<number>): Summary {
  const n = values.length;
  let s = 0;
  let up = 0;
  for (let i = 0; i < n; i++) {
    s += values[i]!;
    if (values[i]! > 0) up++;
  }
  return {count: n, mean: n ? s / n : NaN, median: quantile(values, 0.5), up: n ? up / n : NaN};
}

function gather(values: Float64Array, at: Int32Array): Float64Array {
  return Float64Array.from(at, j => values[j]!);
}

function mean(values: Float64Array): number {
  let s = 0;
  for (let i = 0; i < values.length; i++) s += values[i]!;
  return s / values.length;
}

function histogram(all: Float64Array, events: Float64Array, horizon: number): InstrumentResult['histograms'][number] {
  const lo = quantile(all, 0.005);
  const hi = quantile(all, 0.995);
  const bins = hi > lo ? BINS : 1;
  const width = (hi - lo) / bins || 1;
  const edges = Array.from({length: bins + 1}, (_, k) => lo + k * width);
  const count = (values: Float64Array) => {
    const out = new Array<number>(bins).fill(0);
    for (const v of values) out[Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / width)))]!++;
    return out;
  };
  return {horizon, edges, events: count(events), all: count(all)};
}

interface Measured {
  /** Per horizon: the events' forward returns and every sample bar's. */
  events: Float64Array[];
  all: Float64Array[];
  allMean: number[];
  difference: number[];
  count: number;
}

function measure(closes: ArrayLike<number>, sample: Sample, horizons: number[]): Measured {
  const events: Float64Array[] = [];
  const all: Float64Array[] = [];
  const allMean: number[] = [];
  const difference: number[] = [];
  for (const h of horizons) {
    const f = forwardReturns(closes, sample.index, h);
    const e = gather(f, sample.events);
    all.push(f);
    events.push(e);
    allMean.push(mean(f));
    difference.push(e.length ? mean(e) - allMean.at(-1)! : NaN);
  }
  return {events, all, allMean, difference, count: sample.events.length};
}

/** One instrument's condition on its frame: true, false or unknown on each bar. */
function conditionOn(text: string, ctx: ExprContext): {values: Float64Array; readsOwnPrices: boolean; warmup: number; work: number; indicatorMs: number} {
  const result = evaluate(text, ctx);
  const first = result.outputs[0]!;
  // A study measures what follows a bar. A condition that already reads the next bar would find its own input.
  const ahead = result.looksAhead.find(a => first.looksAhead?.includes(a.name));
  if (ahead) throw new ExprError(`${ahead.name} reads the next bar, so a condition cannot use it: an event study measures what follows a bar`, ahead.at);
  if (first.kind !== 'bool') throw new ExprError(`the condition must be true or false, such as RSI(14) < 30; this gives ${first.kind === 'number' ? 'numbers' : `a ${first.kind}`}`, 0);
  return {values: first.values, readsOwnPrices: result.readsOwnPrices, warmup: result.warmup, work: result.work, indicatorMs: result.indicatorMs};
}

interface Prepared {
  source: Source;
  frame: Frame;
  ctx: ExprContext;
  sample: Sample;
  /** The bars the condition reads back: the later of its first known value and its parts' warm-up. */
  warmup: number;
  floor: number;
  measured: Measured;
  readsOwnPrices: boolean;
  /** The steps the condition's functions take each time it is worked out on this instrument. */
  work: number;
  /** The milliseconds the condition's indicators ran for on this instrument's prices as they are. */
  indicatorMs: number;
  rebuild?: {fit: ARFit; residuals: Float64Array; shapes: BarShapes};
}

function checkOptions(options: EventStudyOptions): {horizons: number[]; simulations: number; seed: number} {
  const horizons = [...new Set(options.horizons ?? [1, 5, 20])].sort((a, b) => a - b);
  if (horizons.length < 1 || horizons.length > 6) throw new Error('give one to six horizons');
  for (const h of horizons) if (!Number.isInteger(h) || h < 1 || h > 500) throw new Error(`a horizon must be a whole number of bars from 1 to 500, not ${h}`);
  const simulations = options.simulations ?? 999;
  if (!Number.isInteger(simulations) || simulations < 19 || simulations > 20_000) throw new Error('simulations must be a whole number from 19 to 20,000');
  const seed = options.seed ?? 1;
  if (!Number.isSafeInteger(seed)) throw new Error('the seed must be a whole number');
  return {horizons, simulations, seed};
}

/**
 * Runs the study on each source at the timeframe. `others` holds instruments the condition may
 * name (`XAUUSD.close`); the study's own sources are available to each other too.
 */
export function eventStudy(sources: Source[], options: EventStudyOptions, others: Map<string, Source> = new Map()): EventStudyResult {
  return whole(eventStudySteps(sources, options, others));
}

/**
 * The study as steps, with a pause after each simulation. Everything that can refuse it comes
 * with the first step, before any simulation.
 */
export function* eventStudySteps(sources: Source[], options: EventStudyOptions, others: Map<string, Source> = new Map()): Steps<EventStudyResult> {
  const {horizons, simulations, seed} = checkOptions(options);
  if (sources.length === 0) throw new Error('choose at least one instrument');
  const symbols = sources.map(s => s.symbol);
  if (new Set(symbols).size !== symbols.length) throw new Error('each instrument can be in the study once');
  const longest = horizons.at(-1)!;

  const prepared: Prepared[] = sources.map(source => {
    const frame = buildFrame(source, {timeframe: options.timeframe});
    const instruments = new Map([...others, ...sources.map(s => [s.symbol, s] as const)].filter(([symbol]) => symbol !== source.symbol));
    const ctx: ExprContext = {frame, source, instruments, ...(options.now ? {now: options.now} : {})};
    let condition: ReturnType<typeof conditionOn>;
    try {
      condition = conditionOn(options.condition, ctx);
    } catch (e) {
      // With several instruments, say which one the condition failed on: XAUUSD.close works on
      // every instrument but XAUUSD itself.
      if (e instanceof ExprError && sources.length > 1) throw new ExprError(`on ${source.symbol}: ${e.message}`, e.at);
      throw e;
    }
    const sample = sampleOf(condition.values, longest);
    if (sample.index.length === 0) throw new Error(`the condition is never known on ${source.symbol} at ${options.timeframe}`);
    const warmup = Math.max(sample.warmup, condition.warmup);
    const floor = minimumOffset(longest, warmup);
    offsetFor(0, sample.index.length, floor); // throws when the sample is too short
    return {source, frame, ctx, sample, warmup, floor, measured: measure(frame.bars.c, sample, horizons), readsOwnPrices: condition.readsOwnPrices, work: condition.work, indicatorMs: condition.indicatorMs};
  });

  const test = prepared.some(p => p.readsOwnPrices) ? 'rebuilt' : 'shift';
  if (test === 'rebuilt') {
    const work = prepared.reduce((s, p) => s + p.frame.bars.t.length, 0) * simulations;
    if (work > REBUILD_LIMIT) {
      throw new Error(`rebuilding ${simulations} series of ${work / simulations} bars is too much work at once; use at most ${Math.floor(REBUILD_LIMIT / (work / simulations))} simulations`);
    }
    // The condition is worked out again on every rebuilt series, so its own work is taken that many times.
    const each = prepared.reduce((s, p) => s + p.work, 0);
    if (each * simulations > CONDITION_LIMIT) {
      const most = Math.floor(CONDITION_LIMIT / each);
      const advice = most >= 19 ? `use at most ${most} simulations, or a shorter period` : 'use a shorter period, a longer timeframe or fewer dates';
      throw new Error(`the condition's functions take about ${Math.ceil(each / 1e6).toLocaleString('en')} million steps each time it is worked out, too much for ${simulations} simulations; ${advice}`);
    }
    // Its indicators go by the clock. Before refusing they are timed once more, the first time through a program being its slowest.
    const allowed = CONDITION_SECONDS * 1000;
    let took = prepared.reduce((s, p) => s + p.indicatorMs, 0);
    if (took * simulations > allowed) took = Math.min(took, prepared.reduce((s, p) => s + conditionOn(options.condition, p.ctx).indicatorMs, 0));
    if (took * simulations > allowed) {
      const most = Math.floor(allowed / took);
      const advice = most >= 19 ? `use at most ${most} simulations, or a shorter period` : 'use a shorter period, a longer timeframe or fewer dates';
      throw new Error(`the condition's indicators take about ${(took / 1000).toFixed(2)} s each time it is worked out, too long for ${simulations} simulations; ${advice}`);
    }
    for (const p of prepared) {
      const shapes = barShapes(p.frame.bars);
      const returns = shapes.returns.subarray(1);
      const fit = fitAR(returns);
      p.rebuild = {fit, residuals: arResiduals(returns, fit), shapes};
    }
  }

  // Simulated differences: [instrument][horizon][draw], and the pooled ones by [horizon][draw].
  const pooledWeights = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
  const shift = prepared.map(() => horizons.map(() => new Float64Array(simulations)));
  const rebuilt = prepared.map(() => horizons.map(() => new Float64Array(simulations)));
  const pooledShift = horizons.map(() => new Float64Array(simulations));
  const pooledRebuilt = horizons.map(() => new Float64Array(simulations));

  for (let b = 0; b < simulations; b++) {
    // One draw per simulation, shared by every instrument.
    const rng = Rng.forStep(seed, b);
    const u = rng.nextF64();
    const key = Number(rng.nextU64() & 0xffffffffn);

    const shiftSums = horizons.map(() => 0);
    prepared.forEach((p, k) => {
      const offset = offsetFor(u, p.sample.index.length, p.floor);
      horizons.forEach((_, h) => {
        const d = p.measured.count ? shiftedMean(p.measured.all[h]!, p.sample.events, offset) - p.measured.allMean[h]! : NaN;
        shift[k]![h]![b] = d;
        shiftSums[h] += p.measured.count * (Number.isNaN(d) ? 0 : d);
      });
    });
    const shiftWeight = pooledWeights(prepared.map(p => p.measured.count));
    horizons.forEach((_, h) => (pooledShift[h]![b] = shiftWeight ? shiftSums[h]! / shiftWeight : NaN));

    if (test === 'rebuilt') {
      const sums = horizons.map(() => 0);
      let weight = 0;
      prepared.forEach((p, k) => {
        const r = p.rebuild!;
        const bars = p.frame.bars;
        const returns = new Float64Array(bars.t.length);
        returns.set(arRebuild(r.residuals, r.fit, t => shockSign(key, bars.t[t + 1]!)), 1);
        const rebuiltBars = rebuildBars(bars, r.shapes, returns);
        const frame = withPrices(p.frame, rebuiltBars);
        const ctx: ExprContext = {frame, source: {...p.source, bars: rebuiltBars, timeframe: p.frame.timeframe}, instruments: p.ctx.instruments};
        const sample = sampleOf(conditionOn(options.condition, ctx).values, longest);
        const m = measure(rebuiltBars.c, sample, horizons);
        horizons.forEach((_, h) => {
          rebuilt[k]![h]![b] = m.difference[h]!;
          if (m.count) sums[h] += m.count * m.difference[h]!;
        });
        weight += m.count;
      });
      horizons.forEach((_, h) => (pooledRebuilt[h]![b] = weight ? sums[h]! / weight : NaN));
    }
    yield;
  }

  const finite = (x: Float64Array) => x.filter(Number.isFinite);
  const band = (x: Float64Array): [number, number] => [quantile(x, 0.025), quantile(x, 0.975)];
  const row = (instrument: string, h: number, events: Summary, all: Summary, difference: number, shiftNull: Float64Array, rebuiltNull: Float64Array | null): EventRow => {
    const s = finite(shiftNull);
    const r = rebuiltNull && finite(rebuiltNull);
    const pShift = Number.isFinite(difference) && s.length ? twoSidedP(difference, s) : NaN;
    const pRebuilt = r ? (Number.isFinite(difference) && r.length ? twoSidedP(difference, r) : NaN) : undefined;
    const p = pRebuilt ?? pShift;
    return {instrument, horizon: h, events, all, difference, band: band(r ?? s), pShift, ...(pRebuilt === undefined ? {} : {pRebuilt}), p, bonferroni: NaN, bh: NaN};
  };

  const rows: EventRow[] = [];
  prepared.forEach((p, k) => {
    horizons.forEach((h, i) => {
      rows.push(row(p.source.symbol, h, summary(p.measured.events[i]!), summary(p.measured.all[i]!), p.measured.difference[i]!, shift[k]![i]!, test === 'rebuilt' ? rebuilt[k]![i]! : null));
    });
  });
  if (prepared.length > 1) {
    horizons.forEach((h, i) => {
      const counts = prepared.map(p => p.measured.count);
      const total = counts.reduce((a, b) => a + b, 0);
      const weighted = (f: (p: Prepared) => number) => (total ? prepared.reduce((s, p) => s + (p.measured.count ? p.measured.count * f(p) : 0), 0) / total : NaN);
      const concat = (f: (p: Prepared) => Float64Array) => Float64Array.from(prepared.flatMap(p => Array.from(f(p))));
      const events = summary(concat(p => p.measured.events[i]!));
      // The random filter's mean for the pooled events: each instrument's all-bar mean, weighted by its events.
      const all = {...summary(concat(p => p.measured.all[i]!)), mean: weighted(p => p.measured.allMean[i]!)};
      const difference = weighted(p => p.measured.difference[i]!);
      rows.push(row('pooled', h, events, all, difference, pooledShift[i]!, test === 'rebuilt' ? pooledRebuilt[i]! : null));
    });
  }

  const usable = rows.map((r, i) => [r.p, i] as const).filter(([p]) => Number.isFinite(p));
  const bonf = bonferroni(usable.map(([p]) => p));
  const bh = benjaminiHochberg(usable.map(([p]) => p));
  usable.forEach(([, i], k) => {
    rows[i]!.bonferroni = bonf[k]!;
    rows[i]!.bh = bh[k]!;
  });

  return {
    condition: options.condition,
    timeframe: options.timeframe,
    horizons,
    simulations,
    seed,
    test,
    instruments: prepared.map(p => ({
      symbol: p.source.symbol,
      bars: p.frame.bars.t.length,
      sample: p.sample.index.length,
      events: p.measured.count,
      share: p.measured.count / p.sample.index.length,
      warmup: p.warmup,
      minimumOffset: p.floor,
      ...(p.rebuild ? {ar: {order: p.rebuild.fit.order, coefficients: p.rebuild.fit.coefficients}} : {}),
      eventBars: Array.from(p.sample.events, j => p.sample.index[j]!),
      histograms: horizons.map((h, i) => histogram(p.measured.all[i]!, p.measured.events[i]!, h)),
    })),
    rows,
  };
}
