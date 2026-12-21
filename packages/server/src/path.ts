import {type Bars, type Calendar, resample, type Timeframe, TIMEFRAME_SECONDS, TIMEFRAMES} from '@latticine/core';
import {barClose, barCloses, barPath, type BarPath, lowerBound, type PathClass, pathClasses, type PathLevel, toleranceFor, VIEW_RULES, type ViewRule} from '@latticine/research';
import type {DataStore, DatasetInfo, Range, ReadInfo} from './data.ts';
import type {Markets} from './markets.ts';

export interface BarPathRequest {
  dataset: string;
  /** Defaults to the file's own exchange. */
  calendar?: string;
  timeframe: Timeframe;
  /** The bar's open, UTC seconds, as the chart labels it. */
  t: number;
  /** How the rule orders a shortest bar's high and low; shortest unless given. */
  rule?: ViewRule;
}

export interface BarPathResult {
  dataset: string;
  symbol: string;
  calendar: string;
  timezone: string;
  timeframe: Timeframe;
  rule: ViewRule;
  bar: {t: number; close: number; o: number; h: number; l: number; c: number};
  /** From the instrument, when one is set up for the symbol. */
  tickSize: number | null;
  digits: number | null;
  /** The shorter bars of each level inside the bar, for drawing, coarsest first. */
  levels: {timeframe: Timeframe; source: string; bars: Bars}[];
  path: BarPath;
}

export interface CoverageRequest {
  dataset: string;
  calendar?: string;
  timeframe: Timeframe;
  from?: number;
  to?: number;
}

export interface CoverageResult {
  timeframe: Timeframe;
  /** One letter a bar, in the order of the chart's bars: d data, m mixed, r rule. */
  classes: string;
  counts: Record<PathClass, number>;
  /**
   * The levels there were to read, coarsest first. `cut` when a file of the level holds more
   * bars across the chart than one read gives: only its latest were read, so the earlier bars
   * of the chart are classed without that level.
   */
  levels: {timeframe: Timeframe; source: string; cut: boolean}[];
  /** What the chart's own read covers: the same as the chart's. */
  read: ReadInfo;
}

/** A level of shorter bars as it was read: `cut` when a file of it holds more bars in the span than one read gives, so its earliest are missing. */
export interface ReadLevel extends PathLevel {
  cut: boolean;
}

const CODE: Record<PathClass, string> = {data: 'd', mixed: 'm', rule: 'r'};

function slice(bars: Bars, from: number, to: number): Bars {
  const lo = lowerBound(bars.t, from);
  const hi = lowerBound(bars.t, to);
  // All of them: the same lists, which are read and never changed.
  if (lo === 0 && hi === bars.t.length) return bars;
  return {t: bars.t.slice(lo, hi), o: bars.o.slice(lo, hi), h: bars.h.slice(lo, hi), l: bars.l.slice(lo, hi), c: bars.c.slice(lo, hi), v: bars.v.slice(lo, hi)};
}

/** Two runs of bars in time order as one; where both have a bar at the same time, the first's is kept. */
function merge(a: Bars, b: Bars): Bars {
  const out: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  const take = (x: Bars, k: number) => {
    out.t.push(x.t[k]!);
    out.o.push(x.o[k]!);
    out.h.push(x.h[k]!);
    out.l.push(x.l[k]!);
    out.c.push(x.c[k]!);
    out.v.push(x.v[k]!);
  };
  let i = 0;
  let j = 0;
  while (i < a.t.length || j < b.t.length) {
    if (j >= b.t.length || (i < a.t.length && a.t[i]! <= b.t[j]!)) {
      if (j < b.t.length && a.t[i] === b.t[j]) j++;
      take(a, i++);
    } else take(b, j++);
  }
  return out;
}

/**
 * The shorter bars of a file's instrument over [from, to) (UTC seconds), a level per timeframe
 * shorter than `timeframe`: the file's own bars when they are shorter (an M5 chart of an M1
 * file), and the bars of every other file of the same symbol with shorter bars (an S1 file).
 * Files of one timeframe are merged by time, the chart's own file first. Large files are read
 * for the range only. `own` is the chart's own read of its file, when there is one: its bars
 * are used for that file, so the chart and its levels are of the same bars and share one read.
 */
export async function pathLevels(store: DataStore, dataset: DatasetInfo, timeframe: Timeframe, from: number, to: number, own?: Bars): Promise<ReadLevel[]> {
  const files = store
    .datasets()
    .filter(d => d.symbol.toUpperCase() === dataset.symbol.toUpperCase() && TIMEFRAME_SECONDS[d.baseTimeframe] < TIMEFRAME_SECONDS[timeframe])
    .filter(d => d.first === null || d.last === null || (d.first < to && d.last >= from))
    .sort((a, b) => (a.id === dataset.id ? -1 : b.id === dataset.id ? 1 : a.id.localeCompare(b.id)));
  const byTimeframe = new Map<Timeframe, ReadLevel>();
  for (const file of files) {
    let bars: Bars;
    let cut = false;
    if (own && file.id === dataset.id) bars = slice(own, from, to);
    else {
      const range: Range = file.large ? {from, to: to - 1} : {};
      const got = await store.bars(file.id, range);
      bars = slice(got.bars, from, to);
      // A cut read is missing its earliest bars, which matters when they would have been in the span.
      cut = got.read.cut && (got.read.first ?? Infinity) > from;
    }
    if (bars.t.length === 0) continue;
    const level = byTimeframe.get(file.baseTimeframe);
    byTimeframe.set(
      file.baseTimeframe,
      level ? {...level, bars: merge(level.bars, bars), source: `${level.source}, ${file.file}`, cut: level.cut || cut} : {timeframe: file.baseTimeframe, bars, source: file.file, cut},
    );
  }
  return [...byTimeframe.values()].sort((a, b) => TIMEFRAME_SECONDS[b.timeframe] - TIMEFRAME_SECONDS[a.timeframe]);
}

function instrumentOf(markets: Markets, symbol: string) {
  return markets.instruments().find(e => e.spec.symbol.toUpperCase() === symbol.toUpperCase())?.spec ?? null;
}

function checked(store: DataStore, request: {dataset: string; calendar?: string; timeframe: Timeframe}): {dataset: DatasetInfo; calendar: Calendar} | {error: string} {
  const dataset = store.dataset(request.dataset);
  if (!dataset) return {error: store.absent(request.dataset)};
  const calendar = store.calendar(request.calendar ?? dataset.defaultCalendar);
  if (!calendar) return {error: `no calendar ${request.calendar}`};
  if (!TIMEFRAMES.includes(request.timeframe)) return {error: `unknown timeframe ${request.timeframe}`};
  if (TIMEFRAME_SECONDS[request.timeframe] < TIMEFRAME_SECONDS[dataset.baseTimeframe]) return {error: `${dataset.file} holds ${dataset.baseTimeframe} bars, so it cannot be shown as ${request.timeframe}`};
  return {dataset, calendar};
}

/** The path inside one bar of a chart, read through every level of shorter bars there is. */
export async function runBarPath(store: DataStore, markets: Markets, request: BarPathRequest): Promise<BarPathResult | {error: string}> {
  const found = checked(store, request);
  if ('error' in found) return found;
  const {dataset, calendar} = found;
  const rule = request.rule ?? 'shortest';
  if (!VIEW_RULES.includes(rule)) return {error: `rule must be one of ${VIEW_RULES.join(', ')}`};
  if (!Number.isFinite(request.t)) return {error: 't must be the bar\'s open, in UTC seconds'};

  // The bar itself, rebuilt from the file as the chart builds it.
  const span = TIMEFRAME_SECONDS[request.timeframe];
  const source = await store.bars(dataset.id, dataset.large ? {from: request.t, to: request.t + 2 * span} : {});
  const bars = resample(source.bars, calendar, request.timeframe, dataset.baseTimeframe).bars;
  const i = lowerBound(bars.t, request.t);
  if (bars.t[i] !== request.t) return {error: `no ${request.timeframe} bar opens at ${new Date(request.t * 1000).toISOString()}`};
  const bar = {t: bars.t[i]!, close: barClose(calendar, bars.t[i]!, request.timeframe), o: bars.o[i]!, h: bars.h[i]!, l: bars.l[i]!, c: bars.c[i]!};

  const instrument = instrumentOf(markets, dataset.symbol);
  const levels = await pathLevels(store, dataset, request.timeframe, bar.t, bar.close);
  const path = barPath({...bar, timeframe: request.timeframe}, levels, rule, toleranceFor(instrument?.tickSize), calendar);
  return {
    dataset: dataset.id,
    symbol: dataset.symbol,
    calendar: calendar.id,
    timezone: calendar.timezone,
    timeframe: request.timeframe,
    rule,
    bar,
    tickSize: instrument?.tickSize ?? null,
    digits: instrument?.digits ?? null,
    levels: levels.map(l => ({timeframe: l.timeframe, source: l.source, bars: l.bars})),
    path,
  };
}

/** The class of every bar's path on a chart, for shading it. Reads the same bars the chart does. */
export async function runCoverage(store: DataStore, markets: Markets, request: CoverageRequest): Promise<CoverageResult | {error: string}> {
  const found = checked(store, request);
  if ('error' in found) return found;
  const {dataset, calendar} = found;
  const range = store.rangeFor(dataset.id, {from: request.from, to: request.to});
  const parsed = await store.bars(dataset.id, range);
  const bars = resample(parsed.bars, calendar, request.timeframe, dataset.baseTimeframe).bars;
  const counts: Record<PathClass, number> = {data: 0, mixed: 0, rule: 0};
  if (bars.t.length === 0) return {timeframe: request.timeframe, classes: '', counts, levels: [], read: parsed.read};
  const closes = barCloses(bars, calendar, request.timeframe);
  const levels = await pathLevels(store, dataset, request.timeframe, bars.t[0]!, closes[closes.length - 1]!, parsed.bars);
  const classes = pathClasses(bars, closes, request.timeframe, levels, toleranceFor(instrumentOf(markets, dataset.symbol)?.tickSize));
  for (const c of classes) counts[c]++;
  return {timeframe: request.timeframe, classes: classes.map(c => CODE[c]).join(''), counts, levels: levels.map(l => ({timeframe: l.timeframe, source: l.source, cut: l.cut})), read: parsed.read};
}
