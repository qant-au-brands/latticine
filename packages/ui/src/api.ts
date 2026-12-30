import type {CalendarSpec, ExchangeSpec, ImportReport, InstrumentSpec, SessionBars, Timeframe} from '@latticine/core';
import type {Theme} from './theme.ts';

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
  /** The bars the importer kept; zero when no row of the file could be read. */
  bars: number;
  /** Too big to read whole: charts and studies read a date range of it. */
  large: boolean;
}

/** A data file whose bars cannot be read yet: it is being imported into the store, or its import failed. */
export interface ImportState {
  id: string;
  file: string;
  bytes: number;
  state: 'importing' | 'failed';
  /** While importing: the part of the file read so far, 0 to 1. */
  progress?: number;
  /** When the import failed: why. */
  reason?: string;
}

/** What one read of a data file gave, so that a chart or a study can say what it covers. */
export interface ReadInfo {
  /** The first and last bar read, UTC seconds; null when the range holds no bar. */
  first: number | null;
  last: number | null;
  /** The bars read. */
  bars: number;
  /** The bars the range holds, which is more than `bars` when the read was cut. */
  inRange: number;
  /** The range holds more bars than one read gives, so only the latest of them were read. */
  cut: boolean;
  /** The most bars one read gives. */
  limit: number;
}

/** What a study read of one of its files. */
export interface StudyRead extends ReadInfo {
  dataset: string;
  file: string;
}

export interface BarsResponse {
  dataset: string;
  symbol: string;
  calendar: string;
  timeframe: Timeframe;
  /** For a large file, the span read (UTC seconds); null when the file was read whole. */
  range: {from?: number; to?: number} | null;
  read: ReadInfo;
  report: ImportReport & {outsideSession: number};
  bars: SessionBars;
}

export interface ParamInfo {
  key: string;
  label: string;
  type: 'integer' | 'number' | 'choice' | 'time';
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
  /**
   * `ahead` and `behind` are for a line drawn that many bars ahead of the bar that holds each value, or behind it: a number, or a setting,
   * written "$key". `hidden` is for an output the chart leaves out.
   */
  outputs: {key: string; label: string; kind: string; style?: string; ahead?: number | string; behind?: number | string; hidden?: boolean}[];
  /** The lines drawn across its pane: each at a number, or at the value of a setting, written "$key". */
  levels?: {value: number | string; label?: string}[];
  /** The shading between two of its lines, each named by the key of its output: from the first down to the second. With `tones`, both ways round, in the chart's colours for up and down. */
  fills?: {between: [string, string]; tones?: ['up' | 'down', 'up' | 'down']}[];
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
  /** Set for an output that is not drawn where its item is: 'separate' for one drawn in a pane of its own, 'price' for one drawn over the bars. */
  pane?: 'price' | 'separate';
  /** What it was worked out from that reads the next bar, by name; left out when nothing. */
  looksAhead?: string[];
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
  /** What was read of each file, in the order they were chosen. */
  reads: StudyRead[];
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
  /** What was read of the file. */
  reads: StudyRead[];
  ms: number;
}

/** A failed request, with the character of the condition it failed at when there is one. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly at?: number,
    /** Each fault in a saved entry, naming its field. */
    readonly faults: string[] = [],
  ) {
    super(message);
  }
}

/** How a bar's path was built: from shorter bars all the way down, partly, or by the rule alone. */
export type PathClass = 'data' | 'mixed' | 'rule';

/** How the view orders the high and low of a bar with no shorter bars to go by. */
export type ViewRule = 'shortest' | 'nearest' | 'highFirst' | 'lowFirst';

export interface PathWaypoint {
  /** UTC seconds; spaced evenly inside a shortest bar, where it is not known. */
  t: number;
  price: number;
  kind: 'open' | 'high' | 'low' | 'close';
  /** Whether this point's place in the order comes from the data or from the rule. */
  from: 'data' | 'rule';
  estimated: boolean;
  timeframe: Timeframe;
}

export interface LevelUse {
  timeframe: Timeframe;
  source: string;
  bars: number;
  /** Of those, how many the next level down covered. */
  covered: number;
  /** Periods with the market open and no bar of this level. */
  missing: number;
}

export interface BarPathResult {
  dataset: string;
  symbol: string;
  calendar: string;
  timezone: string;
  timeframe: Timeframe;
  rule: ViewRule;
  bar: {t: number; close: number; o: number; h: number; l: number; c: number};
  tickSize: number | null;
  digits: number | null;
  /** The shorter bars of each level inside the bar, coarsest first. */
  levels: {timeframe: Timeframe; source: string; bars: {t: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[]}}[];
  path: {
    class: PathClass;
    waypoints: PathWaypoint[];
    levels: LevelUse[];
    finest: Timeframe;
    ruled: number;
    highFirst: boolean;
    highFirstFrom: 'data' | 'rule';
  };
}

export interface PathCoverage {
  timeframe: Timeframe;
  /** One letter a bar: d data, m mixed, r rule. */
  classes: string;
  counts: Record<PathClass, number>;
  /** `cut`: the level holds more bars across the chart than one read gives, so only its latest were read. */
  levels: {timeframe: Timeframe; source: string; cut: boolean}[];
  read: ReadInfo;
}

/** Where an exchange or instrument comes from: shipped, a changed copy of a shipped one, or your own. */
export type Source = 'shipped' | 'changed' | 'user';

export interface Entry<T> {
  spec: T;
  source: Source;
}

export interface SettingsInfo {
  settings: {theme: Theme};
  /** The folder your settings and your own exchanges and instruments are kept in. */
  home: string;
  /** The folders data files are read from. */
  data: string[];
  /** The folder the bars imported from them are kept in. */
  store: string;
  /** The most bars one read gives. */
  readBars: number;
  /** Files in those settings folders that could not be read, each with the reason. The app started without them. */
  skipped: {file: string; reason: string}[];
}

async function send<T>(method: 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {method, headers: {'content-type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)});
  const json = await res.json();
  if (!res.ok) throw new ApiError(json?.error ?? `${res.status} ${res.statusText}`, undefined, Array.isArray(json?.faults) ? json.faults : []);
  return json as T;
}

/** `signal` closes the request when it is told to, which stops the work the server is doing for it. */
async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal});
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
  imports: () => get<ImportState[]>('/api/imports'),
  calendars: () => get<{spec: CalendarSpec}[]>('/api/exchanges').then(list => list.map(e => e.spec)),
  exchanges: () => get<Entry<ExchangeSpec>[]>('/api/exchanges'),
  putExchange: (spec: ExchangeSpec) => send<Entry<ExchangeSpec>[]>('PUT', `/api/exchanges/${encodeURIComponent(spec.id)}`, spec),
  resetExchange: (id: string) => send<Entry<ExchangeSpec>[]>('DELETE', `/api/exchanges/${encodeURIComponent(id)}`),
  instruments: () => get<Entry<InstrumentSpec>[]>('/api/instruments'),
  putInstrument: (spec: InstrumentSpec) => send<Entry<InstrumentSpec>[]>('PUT', `/api/instruments/${encodeURIComponent(spec.symbol)}`, spec),
  resetInstrument: (symbol: string) => send<Entry<InstrumentSpec>[]>('DELETE', `/api/instruments/${encodeURIComponent(symbol)}`),
  settings: () => get<SettingsInfo>('/api/settings'),
  putSettings: (settings: Partial<SettingsInfo['settings']>) => send<SettingsInfo>('PUT', '/api/settings', settings),
  // A list that arrived is kept for the life of the page. A failure is not: the next to ask, asks the server again.
  indicators: () =>
    (indicators ??= get<IndicatorInfo[]>('/api/indicators').catch(e => {
      indicators = null;
      throw e;
    })),
  series: (dataset: string, calendar: string, timeframe: Timeframe, items: {uid: string; expr: string}[], range: {from?: number; to?: number} = {}) =>
    post<{items: SeriesItem[]; read: ReadInfo}>('/api/series', {dataset, calendar, timeframe, items, ...range}),
  bars: (dataset: string, calendar: string, timeframe: Timeframe, range: {from?: number; to?: number} = {}) => {
    const query = new URLSearchParams({dataset, calendar, timeframe});
    if (range.from !== undefined) query.set('from', String(range.from));
    if (range.to !== undefined) query.set('to', String(range.to));
    return get<BarsResponse>(`/api/bars?${query}`);
  },
  barPath: (request: {dataset: string; calendar: string; timeframe: Timeframe; t: number; rule: ViewRule}) => post<BarPathResult>('/api/bar-path', request),
  pathCoverage: (dataset: string, calendar: string, timeframe: Timeframe, range: {from?: number; to?: number} = {}) =>
    post<PathCoverage>('/api/path-coverage', {dataset, calendar, timeframe, ...range}),
  eventStudy: (request: {datasets: string[]; timeframe: Timeframe; condition: string; horizons: number[]; simulations: number; seed: number; from?: number; to?: number}, signal?: AbortSignal) =>
    post<EventStudyResult>('/api/event-study', request, signal),
  seasonality: (request: {dataset: string; calendar: string; timeframe: Timeframe; from?: number; to?: number; simulations: number; seed: number}, signal?: AbortSignal) =>
    post<SeasonalityResult>('/api/seasonality', request, signal),
};
