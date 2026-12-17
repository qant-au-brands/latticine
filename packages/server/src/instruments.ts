import {atLeast, type Timeframe} from '@latticine/core';
import {ExprError, type Source} from '@latticine/research';
import type {DataStore} from './data.ts';

/**
 * Another instrument an expression names, from the data files: the one for that symbol whose
 * timeframe fits and whose dates overlap [first, last] (UTC seconds) the most, on its own
 * default calendar.
 */
export async function instrument(store: DataStore, symbol: string, timeframe: Timeframe, first: number, last: number): Promise<Source> {
  let best: {source: Source; overlap: number} | null = null;
  for (const d of store.datasets().filter(d => d.symbol === symbol && atLeast(timeframe, d.baseTimeframe))) {
    const bars = (await store.bars(d.id, {from: first, to: last})).bars;
    const overlap = Math.max(0, Math.min(last, bars.t.at(-1) ?? 0) - Math.max(first, bars.t[0] ?? 0));
    const calendar = store.calendar(d.defaultCalendar)!;
    if (!best || overlap > best.overlap) best = {source: {symbol, bars, timeframe: d.baseTimeframe, calendar}, overlap};
  }
  if (!best) throw new ExprError(`no ${symbol} file can be shown at ${timeframe}`, 0);
  return best.source;
}

/** The symbols of every data file other than the ones given. */
export function otherSymbols(store: DataStore, except: string[]): string[] {
  return [...new Set(store.datasets().map(d => d.symbol))].filter(s => !except.includes(s));
}
