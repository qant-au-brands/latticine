import {type Calendar, MINUTE_MS, type SessionBars, type Timeframe, TIMEFRAME_MINUTES} from '@latticine/core';

/**
 * The instant (UTC seconds) a bar of `timeframe` that opens at `open` (UTC seconds) closes:
 * the end of its bucket, counted the way resample() counts buckets, from the start of the
 * trading day in the calendar's own time. A bar is closed at the end of its bucket even when
 * the market stopped earlier (a daily break, an early close), which can only make a value
 * later, never earlier.
 */
export function barClose(calendar: Calendar, open: number, timeframe: Timeframe): number {
  const span = TIMEFRAME_MINUTES[timeframe] * MINUTE_MS;
  const openMs = open * 1000;
  const shifted = calendar.local(openMs) + calendar.shiftMs;
  const end = (Math.floor(shifted / span) + 1) * span;
  // Walk to the UTC instant whose shifted local time is the bucket's end. Twice covers a
  // clock change inside the bucket.
  let utc = openMs + (end - shifted);
  for (let i = 0; i < 2; i++) utc -= calendar.local(utc) + calendar.shiftMs - end;
  return utc / 1000;
}

/** Each bar's closing instant, UTC seconds. */
export function barCloses(bars: SessionBars, calendar: Calendar, timeframe: Timeframe): Float64Array {
  const out = new Float64Array(bars.t.length);
  for (let i = 0; i < bars.t.length; i++) out[i] = barClose(calendar, bars.t[i]!, timeframe);
  return out;
}
