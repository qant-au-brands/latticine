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

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error ?? `${res.status} ${res.statusText}`);
  return body as T;
}

export const api = {
  datasets: () => get<DatasetInfo[]>('/api/datasets'),
  calendars: () => get<CalendarSpec[]>('/api/calendars'),
  bars: (dataset: string, calendar: string, timeframe: Timeframe) =>
    get<BarsResponse>(`/api/bars?${new URLSearchParams({dataset, calendar, timeframe})}`),
};
