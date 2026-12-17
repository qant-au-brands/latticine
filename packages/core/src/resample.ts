import type {Bars, SessionBars} from './bars.ts';
import type {Calendar} from './calendar.ts';
import {DAY_MS, MINUTE_MS, toYmd} from './time.ts';

export const TIMEFRAMES = ['S1', 'S5', 'S15', 'S30', 'M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

/** The length of a bar of each timeframe, in seconds. One second is the shortest bar there is. */
export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  S1: 1,
  S5: 5,
  S15: 15,
  S30: 30,
  M1: 60,
  M5: 300,
  M15: 900,
  M30: 1800,
  H1: 3600,
  H4: 14_400,
  D1: 86_400,
};

export interface ResampleResult {
  bars: SessionBars;
  /**
   * Source bars that fall where the calendar says the market is shut for the whole of the
   * bar's period. They are kept.
   */
  outsideSession: number;
}

/**
 * True when the calendar is shut for the whole of a bar that opens at `utcMs` and lasts
 * `seconds`. Sessions are set to the minute, so a bar shorter than a minute is shut when the
 * minute it opens in is.
 */
export function shutThroughout(calendar: Calendar, utcMs: number, seconds: number): boolean {
  for (let ms = utcMs; ms < utcMs + seconds * 1000; ms += MINUTE_MS) if (calendar.isOpen(ms)) return false;
  return true;
}

/**
 * Builds bars of a longer timeframe from bars of a shorter one (`sourceTimeframe`, one
 * minute unless given; the shortest is one second). Buckets are counted from the start of each trading day in the
 * calendar's own time zone, so an H4 bar on a 17:00 calendar covers 17:00 to 21:00 local
 * whatever the season, and a D1 bar is one trading day. Each bar is labelled by the instant
 * its bucket opens.
 */
export function resample(source: Bars, calendar: Calendar, timeframe: Timeframe, sourceTimeframe: Timeframe = 'M1'): ResampleResult {
  const span = TIMEFRAME_SECONDS[timeframe] * 1000;
  const sourceSeconds = TIMEFRAME_SECONDS[sourceTimeframe];
  const out: SessionBars = {t: [], o: [], h: [], l: [], c: [], v: [], d: []};
  let outsideSession = 0;
  let bucket = NaN;
  let last = -1;

  for (let i = 0; i < source.t.length; i++) {
    const utc = source.t[i]! * 1000;
    // A longer source bar is labelled by the instant its period opens, which can sit in a
    // break (a gold D1 bar opens at 17:00 New York); it is outside only if shut throughout.
    if (!calendar.isOpen(utc) && shutThroughout(calendar, utc, sourceSeconds)) outsideSession++;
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

/** True when bars of timeframe `a` are no shorter than bars of timeframe `b`. */
export function atLeast(a: Timeframe, b: Timeframe): boolean {
  return TIMEFRAME_SECONDS[a] >= TIMEFRAME_SECONDS[b];
}

/**
 * The timeframe a file's bars are in, from the smallest gap between consecutive opening
 * instants (UTC seconds). Daily bars open at the same local hour each day, so across a clock
 * change two opens can be 23 hours apart; a tenth of slack covers that.
 */
export function inferTimeframe(t: number[]): Timeframe {
  let gap = Infinity;
  for (let i = 1; i < t.length; i++) {
    const g = t[i]! - t[i - 1]!;
    if (g > 0 && g < gap) gap = g;
  }
  let found: Timeframe = 'M1';
  if (!Number.isFinite(gap)) return found;
  for (const tf of TIMEFRAMES) if (TIMEFRAME_SECONDS[tf] <= gap * 1.1) found = tf;
  return found;
}
