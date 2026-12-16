import {readFileSync} from 'node:fs';
import {Calendar, type CalendarSpec, inferTimeframe, parseBarsCsv} from '@latticine/core';
import type {Source} from '../src/index.ts';

const repo = new URL('../../../', import.meta.url);

export function calendar(id: string): Calendar {
  return new Calendar(JSON.parse(readFileSync(new URL(`calendars/${id}.json`, repo), 'utf8')) as CalendarSpec);
}

export const CALENDAR_OF: Record<string, string> = {AUDUSD: 'fx-new-york', XAUUSD: 'metals-new-york'};

const cache = new Map<string, Source>();

/** A sample bar file from fixtures/bars, with its symbol's default calendar. */
export function sample(name: string): Source {
  let source = cache.get(name);
  if (!source) {
    const parsed = parseBarsCsv(readFileSync(new URL(`fixtures/bars/${name}.csv`, repo), 'utf8'));
    source = {symbol: parsed.symbol, bars: parsed.bars, timeframe: inferTimeframe(parsed.bars.t), calendar: calendar(CALENDAR_OF[parsed.symbol]!)};
    cache.set(name, source);
  }
  return source;
}

/** UTC seconds for a UTC date and time. */
export const utc = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) / 1000;
