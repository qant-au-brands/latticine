import type {CalendarSpec, ImportReport, SessionBars, Timeframe} from '@latticine/core';

export interface DatasetInfo {
  id: string;
  symbol: string;
  file: string;
  bytes: number;
  defaultCalendar: string;
  baseTimeframe: Timeframe;
}

export interface BarsResponse {
  dataset: string;
  symbol: string;
  calendar: string;
  timeframe: Timeframe;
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

/** What a series holds: numbers, true/false (1/0), a reading (+1/-1/0) or a signal (1 long, -1 short, 0 flat, 2 hold). */
export type SeriesKind = 'number' | 'bool' | 'reading' | 'signal';

export interface SeriesOutput {
  key: string;
  label: string;
  kind: SeriesKind;
  style?: 'line' | 'histogram';
  values: (number | null)[];
}

export type SeriesItem = {uid: string; text: string; pane: 'price' | 'separate'; outputs: SeriesOutput[]} | {uid: string; error: string; at?: number};

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error ?? `${res.status} ${res.statusText}`);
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
  calendars: () => get<CalendarSpec[]>('/api/calendars'),
  indicators: () => (indicators ??= get<IndicatorInfo[]>('/api/indicators')),
  series: (dataset: string, calendar: string, timeframe: Timeframe, items: {uid: string; expr: string}[]) =>
    post<{items: SeriesItem[]}>('/api/series', {dataset, calendar, timeframe, items}),
  bars: (dataset: string, calendar: string, timeframe: Timeframe) =>
    get<BarsResponse>(`/api/bars?${new URLSearchParams({dataset, calendar, timeframe})}`),
};
