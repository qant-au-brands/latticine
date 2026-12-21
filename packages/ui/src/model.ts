import type {Timeframe} from '@latticine/core';

/** One item on a chart: an indicator from the picker, or an expression typed in (id 'expr'). */
export interface IndicatorInstance {
  uid: string;
  id: string;
  params: Record<string, number | string>;
  /** What the indicator reads, as an expression: close by default, or high, hlc3, H4, XAUUSD, SMA(20) ... */
  input?: string;
  /** The expression, for an expression item. */
  expr?: string;
}

/** The id of an item that is a typed expression rather than a picked indicator. */
export const EXPR = 'expr';

/** One open chart window. */
export interface ChartDoc {
  kind: 'chart';
  uid: string;
  dataset: string;
  calendar: string;
  timeframe: Timeframe;
  indicators: IndicatorInstance[];
  /** For a large file, the first and last UTC date to read (yyyymmdd); the last few weeks when missing. */
  from?: number;
  to?: number;
  /** Shade each bar by how its path was built. */
  path?: boolean;
}

/** One open event study: what to run it on and with what settings. Its results are not stored. */
export interface EventDoc {
  kind: 'event';
  uid: string;
  /** One data file per instrument, each on its own default calendar. */
  datasets: string[];
  timeframe: Timeframe;
  condition: string;
  horizons: number[];
  /** The first and last day to read of a large file, yyyymmdd (UTC); its last weeks when both are missing. Other files are read whole. */
  from?: number;
  to?: number;
  simulations: number;
  seed: number;
}

/** The timeframes a seasonality grid can be drawn at, as the server allows. */
export const SEASON_TIMEFRAMES: readonly Timeframe[] = ['M15', 'M30', 'H1', 'H4'];

/** One open seasonality grid: what to run it on and with what settings. Its results are not stored. */
export interface SeasonDoc {
  kind: 'season';
  uid: string;
  dataset: string;
  /** The calendar whose local time and trading days the grid is drawn in. */
  calendar: string;
  timeframe: Timeframe;
  /** First and last trading day, yyyymmdd. When both are missing: the whole file, or the last weeks of a large one. */
  from?: number;
  to?: number;
  simulations: number;
  seed: number;
}

/** A tab: a chart, an event study or a seasonality grid. */
export type Doc = ChartDoc | EventDoc | SeasonDoc;

/** A tab as the New dialog makes it, before it has an id. */
export type NewDoc = Omit<ChartDoc, 'uid'> | Omit<EventDoc, 'uid'> | Omit<SeasonDoc, 'uid'>;

/** A short id for a tab or an indicator on a chart: twelve hex characters from the platform random source. */
export const newUid = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');

const STORAGE_KEY = 'latticine.docs.v2';
/** Before event studies, the tabs were all charts and were saved here without a kind. */
const CHARTS_V1_KEY = 'latticine.charts.v1';

export function loadDocs(): {docs: Doc[]; active: string | null} {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (saved && Array.isArray(saved.docs)) return saved;
    const v1 = JSON.parse(localStorage.getItem(CHARTS_V1_KEY) ?? 'null');
    if (v1 && Array.isArray(v1.docs)) return {docs: v1.docs.map((d: Omit<ChartDoc, 'kind'>) => ({...d, kind: 'chart'})), active: v1.active ?? null};
  } catch {
    // Storage can be missing or blocked; start with no tabs.
  }
  return {docs: [], active: null};
}

export function saveDocs(docs: Doc[], active: string | null): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({docs, active}));
  } catch {
    // Not saved; the tabs still work for this visit.
  }
}

/** Colours for indicator lines, read from the page's theme. */
export const SERIES_COLOURS = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6'];

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
