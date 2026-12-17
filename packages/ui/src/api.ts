import type {CalendarSpec, ImportReport, SessionBars, Timeframe} from '@latticine/core';

export interface DatasetInfo {
  id: string;
  symbol: string;
  file: string;
  bytes: number;
  defaultCalendar: string;
  baseTimeframe: Timeframe;
  /** First and last bar, UTC seconds. */
  first: number | null;
  last: number | null;
  estimatedBars: number;
  /** Too big to read whole: charts and studies read a date range of it. */
  large: boolean;
}

export interface BarsResponse {
  dataset: string;
  symbol: string;
  calendar: string;
  timeframe: Timeframe;
  /** For a large file, the span read (UTC seconds); null when the file was read whole. */
  range: {from?: number; to?: number} | null;
  report: ImportReport & {outsideSession: number};
  bars: SessionBars;
}

export interface ParamInfo {
  key: string;
  label: string;
  type: 'integer' | 'number' | 'choice';
  default: number | string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

export interface IndicatorInfo {
  id: string;
  name: string;
  group: string;
  pane: 'price' | 'separate';
  description?: string;
  input: string;
  params: ParamInfo[];
  outputs: {key: string; label: string; kind: string; style?: string}[];
}

/**
 * What a series holds: numbers, true/false (1/0), a reading (+1/-1/0) or a signal (1 long,
 * -1 short, 0 flat, 2 hold). An event study's events (1 on each event bar) are marked on
 * every bar, not just where the value changes.
 */
export type SeriesKind = 'number' | 'bool' | 'reading' | 'signal' | 'event';

export interface SeriesOutput {
  key: string;
  label: string;
  kind: SeriesKind;
  style?: 'line' | 'histogram';
  values: (number | null)[];
}

export type SeriesItem = {uid: string; text: string; pane: 'price' | 'separate'; outputs: SeriesOutput[]} | {uid: string; error: string; at?: number};

/** Forward returns, in basis points of log return. */
export interface Summary {
  count: number;
  mean: number;
  median: number;
  /** The share above zero. */
  up: number;
}

export interface EventRow {
  /** A symbol, or `pooled`. */
  instrument: string;
  horizon: number;
  events: Summary;
  all: Summary;
  difference: number;
  band: [number, number];
  pShift: number;
  pRebuilt?: number;
  p: number;
  bonferroni: number;
  bh: number;
}

export interface EventInstrument {
  symbol: string;
  bars: number;
  sample: number;
  events: number;
  share: number;
  warmup: number;
  minimumOffset: number;
  ar?: {order: number; coefficients: number[]};
  eventBars: number[];
  histograms: {horizon: number; edges: number[]; events: number[]; all: number[]}[];
}

export interface EventStudyResult {
  condition: string;
  timeframe: Timeframe;
  horizons: number[];
  simulations: number;
  seed: number;
  test: 'shift' | 'rebuilt';
  instruments: EventInstrument[];
  rows: EventRow[];
  /** Milliseconds the server took. */
  ms: number;
}

export type MeasureKey = 'return' | 'range' | 'volume';

export interface SeasonRow {
  minute: number;
  label: string;
  pause: boolean;
}

export interface SeasonColumn {
  weekday: number;
  label: string;
}

/** A cell, a row margin (that time on every weekday) or a column margin (that weekday at every time). */
export interface SeasonFigure {
  kind: 'cell' | 'row' | 'column';
  row: number | null;
  column: number | null;
  n: number;
  value: number | null;
  difference: number | null;
  band: [number, number] | null;
  /** Null when the figure has too few bars to be tested. */
  p: number | null;
  bh: number | null;
  fwer: number | null;
}

export interface SeasonMeasure {
  key: MeasureKey;
  label: string;
  unit: string;
  test: 'sign flips' | 'day blocks';
  overall: number;
  tested: number;
  figures: SeasonFigure[];
}

export interface SeasonalityResult {
  symbol: string;
  calendar: {id: string; name: string; timezone: string; dayStart: string};
  timeframe: Timeframe;
  from: number;
  to: number;
  bars: number;
  simulations: number;
  seed: number;
  minimumBars: number;
  rows: SeasonRow[];
  columns: SeasonColumn[];
  measures: SeasonMeasure[];
  notes: string[];
  ms: number;
}

/** A failed request, with the character of the condition it failed at when there is one. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly at?: number,
  ) {
    super(message);
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
  const json = await res.json();
  if (!res.ok) throw new ApiError(json?.error ?? `${res.status} ${res.statusText}`, typeof json?.at === 'number' ? json.at : undefined);
  return json as T;
}

let indicators: Promise<IndicatorInfo[]> | null = null;

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error ?? `${res.status} ${res.statusText}`);
  return body as T;
}

export const api = {
  datasets: () => get<DatasetInfo[]>('/api/datasets'),
  calendars: () => get<{spec: CalendarSpec}[]>('/api/exchanges').then(list => list.map(e => e.spec)),
  indicators: () => (indicators ??= get<IndicatorInfo[]>('/api/indicators')),
  series: (dataset: string, calendar: string, timeframe: Timeframe, items: {uid: string; expr: string}[], range: {from?: number; to?: number} = {}) =>
    post<{items: SeriesItem[]}>('/api/series', {dataset, calendar, timeframe, items, ...range}),
  bars: (dataset: string, calendar: string, timeframe: Timeframe, range: {from?: number; to?: number} = {}) => {
    const query = new URLSearchParams({dataset, calendar, timeframe});
    if (range.from !== undefined) query.set('from', String(range.from));
    if (range.to !== undefined) query.set('to', String(range.to));
    return get<BarsResponse>(`/api/bars?${query}`);
  },
  eventStudy: (request: {datasets: string[]; timeframe: Timeframe; condition: string; horizons: number[]; simulations: number; seed: number}) =>
    post<EventStudyResult>('/api/event-study', request),
  seasonality: (request: {dataset: string; calendar: string; timeframe: Timeframe; from?: number; to?: number; simulations: number; seed: number}) =>
    post<SeasonalityResult>('/api/seasonality', request),
};
