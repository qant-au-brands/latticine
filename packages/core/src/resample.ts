import type {Bars, SessionBars} from './bars.ts';
import type {Calendar} from './calendar.ts';
import {DAY_MS, MINUTE_MS, toYmd} from './time.ts';

export const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TIMEFRAME_MINUTES: Record<Timeframe, number> = {
  M1: 1,
  M5: 5,
  M15: 15,
  M30: 30,
  H1: 60,
  H4: 240,
  D1: 1440,
};

export interface ResampleResult {
  bars: SessionBars;
  /** Source bars that fall where the calendar says the market is shut. They are kept. */
  outsideSession: number;
}

/**
 * Builds bars of a longer timeframe from one-minute (or shorter) bars. Buckets are counted
 * from the start of each trading day in the calendar's own time zone, so an H4 bar on a
 * 17:00 calendar covers 17:00 to 21:00 local whatever the season, and a D1 bar is one
 * trading day. Each bar is labelled by the instant its bucket opens.
 */
export function resample(source: Bars, calendar: Calendar, timeframe: Timeframe): ResampleResult {
  const span = TIMEFRAME_MINUTES[timeframe] * MINUTE_MS;
  const out: SessionBars = {t: [], o: [], h: [], l: [], c: [], v: [], d: []};
  let outsideSession = 0;
  let bucket = NaN;
  let last = -1;

  for (let i = 0; i < source.t.length; i++) {
    const utc = source.t[i]! * 1000;
    if (!calendar.isOpen(utc)) outsideSession++;
    const shifted = calendar.local(utc) + calendar.shiftMs;
    const key = Math.floor(shifted / span);
    if (key !== bucket) {
      bucket = key;
      last++;
      out.t.push((utc - (shifted - key * span)) / 1000);
      out.o.push(source.o[i]!);
      out.h.push(source.h[i]!);
      out.l.push(source.l[i]!);
      out.c.push(source.c[i]!);
      out.v.push(source.v[i]!);
      out.d.push(toYmd(Math.floor(shifted / DAY_MS) * DAY_MS));
    } else {
      if (source.h[i]! > out.h[last]!) out.h[last] = source.h[i]!;
      if (source.l[i]! < out.l[last]!) out.l[last] = source.l[i]!;
      out.c[last] = source.c[i]!;
      out.v[last]! += source.v[i]!;
    }
  }
  return {bars: out, outsideSession};
}
