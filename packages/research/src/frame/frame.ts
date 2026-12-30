import {type Bars, type Calendar, resample, type SessionBars, type Timeframe, TIMEFRAME_SECONDS, atLeast} from '@latticine/core';
import {computeIndicator, defaultParams, findIndicator} from '@latticine/ta';
import {type SessionFeature, SESSION_FEATURES, sessionColumns} from './session.ts';
import {barCloses} from './time.ts';

/** An indicator from the registry, with any parameters that differ from its defaults. */
export interface IndicatorRef {
  id: string;
  params?: Record<string, number>;
}

/** A column the caller computes. It may read bars up to and including bar i only. */
export interface CustomColumn {
  name: string;
  compute(bars: SessionBars): ArrayLike<number | null>;
}

/** Bars of one instrument as they arrive: the file's own bars and their timeframe. */
export interface Source {
  symbol: string;
  bars: Bars;
  timeframe: Timeframe;
  calendar: Calendar;
}

export interface ReferenceSpec {
  source: Source;
  /** The timeframe its bars are built at. The frame's own timeframe unless given. */
  timeframe?: Timeframe;
  indicators?: IndicatorRef[];
  /**
   * How old (minutes, from that bar's close) a value may be and still be used. Older values
   * become missing. One of the reference's own bars unless given; Infinity carries forever.
   */
  maxAgeMinutes?: number;
}

export interface FrameSpec {
  timeframe: Timeframe;
  indicators?: IndicatorRef[];
  /** Session and seasonal features; all of them unless given. */
  session?: SessionFeature[];
  /** Longer timeframes of the same instrument, each with the indicators to compute on it. */
  higher?: {timeframe: Timeframe; indicators?: IndicatorRef[]}[];
  /** Other instruments, lined up on this one. */
  references?: ReferenceSpec[];
  custom?: CustomColumn[];
}

export type ColumnKind = 'price' | 'indicator' | 'session' | 'higher' | 'reference' | 'custom';

export interface Column {
  name: string;
  kind: ColumnKind;
  /** Where the value comes from, in words. */
  source: string;
  /** One value per bar of the frame, NaN where there is none. */
  values: Float64Array;
  /** 1 when the value on a bar reads a later bar: an indicator output marked so, at any timeframe and from any instrument. */
  lookAhead?: 1;
}

/** How a series of another timeframe or instrument met the frame's bars. */
export interface JoinReport {
  prefix: string;
  /** Frame bars whose value comes from a bar that closed during the frame bar. */
  fresh: number;
  /** Frame bars that use an older value, still within the allowed age. */
  carried: number;
  /** Frame bars with no value: nothing closed yet, or the newest value is too old. */
  missing: number;
}

/**
 * A traded instrument's bars at one timeframe, with every input as a named column.
 *
 * Every value in row i is known when bar i closes (`close[i]`) and not before: indicators
 * are computed bar by bar, session features come from the calendar, and values of a longer
 * timeframe or another instrument are joined as of the moment their own bar closed.
 */
export interface Frame {
  symbol: string;
  timeframe: Timeframe;
  calendar: string;
  bars: SessionBars;
  /** Each bar's closing instant, UTC seconds. */
  close: Float64Array;
  columns: Map<string, Column>;
  joins: JoinReport[];
}

/** The column name for an indicator output, from its id and every setting in order: `sma_20`, `rsi_14_70_30`, `bbands_20_2.upper`. */
export function indicatorName(ref: IndicatorRef, output?: string): string {
  const def = findIndicator(ref.id);
  const params = {...defaultParams(def), ...ref.params};
  const base = [ref.id, ...def.params.map(p => String(params[p.key]))].join('_');
  return output && output !== 'value' ? `${base}.${output}` : base;
}

function toFloat(values: ArrayLike<number | null>): Float64Array {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    out[i] = v === null || v === undefined || !Number.isFinite(v) ? NaN : v;
  }
  return out;
}

/** `zone` is the time zone of the frame's exchange: a date and time among the settings of an indicator is read on its clock, whichever bars the indicator runs on. */
function indicatorColumns(bars: SessionBars, refs: IndicatorRef[], zone: string): {name: string; values: Float64Array; source: string; lookAhead?: 1}[] {
  const out: {name: string; values: Float64Array; source: string; lookAhead?: 1}[] = [];
  for (const ref of refs) {
    const def = findIndicator(ref.id);
    const params = {...defaultParams(def), ...ref.params};
    const outputs = computeIndicator(def, params, bars, zone);
    for (const o of def.outputs) {
      out.push({name: indicatorName(ref, o.key), values: toFloat(outputs[o.key]!), source: `${def.name} (${def.params.map(p => `${p.label} ${params[p.key]}`).join(', ')})`, ...(o.lookAhead ? {lookAhead: o.lookAhead} : {})});
    }
  }
  return out;
}

function priceColumns(bars: SessionBars): {name: string; values: Float64Array; lookAhead?: 1}[] {
  return [
    {name: 'open', values: Float64Array.from(bars.o)},
    {name: 'high', values: Float64Array.from(bars.h)},
    {name: 'low', values: Float64Array.from(bars.l)},
    {name: 'close', values: Float64Array.from(bars.c)},
    {name: 'volume', values: Float64Array.from(bars.v)},
  ];
}

/**
 * Lines another series up on the frame: for each frame bar, the newest bar of the other
 * series that had closed by the time the frame bar closed. Nothing that closes later is used.
 */
export function asOf(
  frameClose: Float64Array,
  frameSpanSec: number,
  otherClose: Float64Array,
  maxAgeSec: number,
  prefix: string,
): {index: Int32Array; report: JoinReport} {
  const index = new Int32Array(frameClose.length).fill(-1);
  const report: JoinReport = {prefix, fresh: 0, carried: 0, missing: 0};
  let j = -1;
  for (let i = 0; i < frameClose.length; i++) {
    const at = frameClose[i]!;
    while (j + 1 < otherClose.length && otherClose[j + 1]! <= at) j++;
    if (j < 0 || at - otherClose[j]! > maxAgeSec) {
      report.missing++;
      continue;
    }
    index[i] = j;
    if (at - otherClose[j]! < frameSpanSec) report.fresh++;
    else report.carried++;
  }
  return {index, report};
}

export function gather(values: Float64Array, index: Int32Array): Float64Array {
  const out = new Float64Array(index.length);
  for (let i = 0; i < index.length; i++) out[i] = index[i]! < 0 ? NaN : values[index[i]!]!;
  return out;
}

/** Builds the frame. A pure function of its inputs: the same bars give the same columns. */
export function buildFrame(source: Source, spec: FrameSpec): Frame {
  if (!atLeast(spec.timeframe, source.timeframe)) {
    throw new Error(`${source.symbol} holds ${source.timeframe} bars, so it cannot be built at ${spec.timeframe}`);
  }
  const {bars} = resample(source.bars, source.calendar, spec.timeframe, source.timeframe);
  const close = barCloses(bars, source.calendar, spec.timeframe);
  const columns = new Map<string, Column>();
  const add = (column: Column) => {
    if (columns.has(column.name)) throw new Error(`two columns are named ${column.name}`);
    columns.set(column.name, column);
  };

  for (const c of priceColumns(bars)) add({...c, kind: 'price', source: `${source.symbol} ${spec.timeframe}`});
  for (const c of indicatorColumns(bars, spec.indicators ?? [], source.calendar.timezone)) add({...c, kind: 'indicator'});

  const wanted = spec.session ?? (Object.keys(SESSION_FEATURES) as SessionFeature[]);
  if (wanted.length > 0) {
    const session = sessionColumns(bars, source.calendar, spec.timeframe, close);
    for (const key of wanted) add({name: key, kind: 'session', source: SESSION_FEATURES[key], values: session.get(key)!});
  }

  const frameSpan = TIMEFRAME_SECONDS[spec.timeframe];
  const joins: JoinReport[] = [];

  for (const higher of spec.higher ?? []) {
    if (TIMEFRAME_SECONDS[higher.timeframe] <= TIMEFRAME_SECONDS[spec.timeframe]) {
      throw new Error(`${higher.timeframe} is not longer than the frame's ${spec.timeframe}`);
    }
    const hb = resample(source.bars, source.calendar, higher.timeframe, source.timeframe).bars;
    // The same instrument's own last completed bar is always the newest thing known about it,
    // however long the market has been shut, so no age limit applies.
    const {index, report} = asOf(close, frameSpan, barCloses(hb, source.calendar, higher.timeframe), Infinity, higher.timeframe);
    joins.push(report);
    const from = `${source.symbol} ${higher.timeframe}, as of its last closed bar`;
    for (const c of [...priceColumns(hb), ...indicatorColumns(hb, higher.indicators ?? [], source.calendar.timezone)]) {
      add({name: `${higher.timeframe}.${c.name}`, kind: 'higher', source: from, values: gather(c.values, index), ...(c.lookAhead ? {lookAhead: c.lookAhead} : {})});
    }
  }

  for (const ref of spec.references ?? []) {
    const tf = ref.timeframe ?? spec.timeframe;
    const rs = ref.source;
    if (!atLeast(tf, rs.timeframe)) throw new Error(`${rs.symbol} holds ${rs.timeframe} bars, so it cannot be built at ${tf}`);
    const rb = resample(rs.bars, rs.calendar, tf, rs.timeframe).bars;
    const maxAge = ref.maxAgeMinutes !== undefined ? ref.maxAgeMinutes * 60 : TIMEFRAME_SECONDS[tf];
    const {index, report} = asOf(close, frameSpan, barCloses(rb, rs.calendar, tf), maxAge, rs.symbol);
    joins.push(report);
    const from = `${rs.symbol} ${tf} on its own calendar (${rs.calendar.id}), as of its last closed bar`;
    for (const c of [...priceColumns(rb), ...indicatorColumns(rb, ref.indicators ?? [], source.calendar.timezone)]) {
      add({name: `${rs.symbol}.${c.name}`, kind: 'reference', source: from, values: gather(c.values, index), ...(c.lookAhead ? {lookAhead: c.lookAhead} : {})});
    }
  }

  for (const custom of spec.custom ?? []) {
    add({name: custom.name, kind: 'custom', source: 'Computed by the caller', values: toFloat(custom.compute(bars))});
  }

  return {symbol: source.symbol, timeframe: spec.timeframe, calendar: source.calendar.id, bars, close, columns, joins};
}

/**
 * The same frame with other prices on the same bars, such as a series rebuilt for a simulation.
 * The bar times stay, so the session columns and other instruments' columns are kept; columns
 * computed from the old prices (indicators, longer timeframes, custom) are dropped.
 */
export function withPrices(frame: Frame, bars: SessionBars): Frame {
  const n = frame.bars.t.length;
  if (bars.t.length !== n) throw new Error(`the new prices have ${bars.t.length} bars, not ${n}`);
  for (let i = 0; i < n; i++) if (bars.t[i] !== frame.bars.t[i]) throw new Error('the new prices must be on the same bars');
  const columns = new Map<string, Column>();
  for (const c of priceColumns(bars)) columns.set(c.name, {...c, kind: 'price', source: `${frame.symbol} ${frame.timeframe}, rebuilt`});
  for (const [name, column] of frame.columns) if (column.kind === 'session' || column.kind === 'reference') columns.set(name, column);
  return {...frame, bars, columns};
}
