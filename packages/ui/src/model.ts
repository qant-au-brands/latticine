import {type Timeframe, TIMEFRAMES} from '@latticine/core';
import {isDay} from './dates.ts';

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

/** The saved tabs, as this build takes them. */
export interface SavedTabs {
  /** The tabs this build can show. */
  docs: Doc[];
  active: string | null;
  /** Saved tabs of a kind this build does not know. They are not shown, and are saved again as they were, so that a build that knows them finds them. */
  unknownTabs: unknown[];
}

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isList = <T>(v: unknown, each: (item: unknown) => item is T): v is T[] => Array.isArray(v) && v.every(each);
const isTimeframe = (v: unknown): v is Timeframe => (TIMEFRAMES as readonly unknown[]).includes(v);
const KINDS: readonly unknown[] = ['chart', 'event', 'season'];

const isItem = (v: unknown): v is IndicatorInstance =>
  isFields(v) &&
  isText(v.uid) &&
  isText(v.id) &&
  isFields(v.params) &&
  Object.values(v.params).every(p => isText(p) || isNumber(p)) &&
  (v.input === undefined || isText(v.input)) &&
  (v.expr === undefined || isText(v.expr));

/**
 * A saved tab of a kind this build knows, as this build can show it; null when a field it needs
 * is missing or of the wrong type. A bound that is not a day is cleared, and a damaged item of a
 * chart is left out: neither is worth the tab.
 */
function knownTab(v: Fields): Doc | null {
  if (!isText(v.uid) || !isTimeframe(v.timeframe)) return null;
  const bounds = {from: isDay(v.from) ? v.from : undefined, to: isDay(v.to) ? v.to : undefined};
  if (v.kind === 'chart') {
    if (!isText(v.dataset) || !isText(v.calendar) || !Array.isArray(v.indicators)) return null;
    return {...v, ...bounds, indicators: v.indicators.filter(isItem), path: v.path === true ? true : undefined} as ChartDoc;
  }
  if (!isNumber(v.simulations) || !isNumber(v.seed)) return null;
  if (v.kind === 'season') return isText(v.dataset) && isText(v.calendar) ? ({...v, ...bounds} as SeasonDoc) : null;
  return isList(v.datasets, isText) && v.datasets.length > 0 && isText(v.condition) && isList(v.horizons, isNumber) ? ({...v, ...bounds} as EventDoc) : null;
}

/**
 * What a saved list of tabs gives this build. Storage is outside the app: an older or a newer
 * build wrote it, or it was damaged, so nothing in it is taken as it is. A tab this build
 * cannot show must not reach a window, where it would stop the page being drawn.
 */
export function readSaved(saved: unknown): SavedTabs {
  const docs: Doc[] = [];
  const unknownTabs: unknown[] = [];
  const seen = new Set<string>();
  for (const tab of isFields(saved) && Array.isArray(saved.docs) ? saved.docs : []) {
    if (!isFields(tab) || !isText(tab.kind)) continue;
    if (!KINDS.includes(tab.kind)) {
      unknownTabs.push(tab);
      continue;
    }
    const doc = knownTab(tab);
    if (!doc || seen.has(doc.uid)) continue;
    seen.add(doc.uid);
    docs.push(doc);
  }
  const active = isFields(saved) && isText(saved.active) && seen.has(saved.active) ? saved.active : (docs[0]?.uid ?? null);
  return {docs, active, unknownTabs};
}

export function loadDocs(): SavedTabs {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (saved && Array.isArray(saved.docs)) return readSaved(saved);
    const v1 = JSON.parse(localStorage.getItem(CHARTS_V1_KEY) ?? 'null');
    if (v1 && Array.isArray(v1.docs)) return readSaved({docs: v1.docs.map((d: unknown) => (isFields(d) ? {...d, kind: 'chart'} : d)), active: v1.active});
  } catch {
    // Storage can be missing or blocked; start with no tabs.
  }
  return {docs: [], active: null, unknownTabs: []};
}

export function saveDocs(docs: Doc[], active: string | null, unknownTabs: unknown[] = []): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({docs: [...docs, ...unknownTabs], active}));
  } catch {
    // Not saved; the tabs still work for this visit.
  }
}

/** Colours for indicator lines, read from the page's theme. */
export const SERIES_COLOURS = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6'];

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
