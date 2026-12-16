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
  uid: string;
  dataset: string;
  calendar: string;
  timeframe: Timeframe;
  indicators: IndicatorInstance[];
}

export const newUid = () => Math.random().toString(36).slice(2, 10);

const STORAGE_KEY = 'latticine.charts.v1';

export function loadDocs(): {docs: ChartDoc[]; active: string | null} {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (saved && Array.isArray(saved.docs)) return saved;
  } catch {
    // Storage can be missing or blocked; start with no charts.
  }
  return {docs: [], active: null};
}

export function saveDocs(docs: ChartDoc[], active: string | null): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({docs, active}));
  } catch {
    // Not saved; the charts still work for this visit.
  }
}

/** Colours for indicator lines, read from the page's theme. */
export const SERIES_COLOURS = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6'];

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
