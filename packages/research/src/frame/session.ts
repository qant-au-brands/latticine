import {type Calendar, DAY_MS, MINUTE_MS, type SessionBars, type Timeframe, TIMEFRAME_MINUTES, ymdToMs} from '@latticine/core';
import {barClose} from './time.ts';

/**
 * Session and seasonal features. Each is read from the calendar and the bar's own opening
 * instant, never from another bar, so each is known before the bar opens.
 */
export const SESSION_FEATURES = {
  'session.minute': 'Local minute of the day the bar opens at, in the calendar time zone',
  'session.weekday': 'Weekday of the trading day, 0 Sunday to 6 Saturday',
  'session.month': 'Month of the trading day, 1 to 12',
  'session.dayOfMonth': 'Day of the month of the trading day',
  'session.tradingDayOfMonth': 'Trading days so far this month, counting this one',
  'session.barOfDay': 'Bar number within the trading day, from 0, counted from the day start',
  'session.minutesToEnd': 'Minutes from the bar close to the next pause, early close or end of the trading day',
} as const;
export type SessionFeature = keyof typeof SESSION_FEATURES;

function tradingDayOfMonth(calendar: Calendar, ymd: number): number {
  const first = Math.floor(ymd / 100) * 100 + 1;
  let count = 0;
  for (let d = first; d <= ymd; d++) if (calendar.isTradingDay(d)) count++;
  return count;
}

/**
 * The instants (UTC ms) in one trading day where trading stops: each start of a pause or an
 * early close, and the end of the day.
 */
export function stopsInDay(calendar: Calendar, dayEndMs: number): number[] {
  const stops: number[] = [];
  let open = calendar.isOpen(dayEndMs - 25 * 60 * MINUTE_MS);
  for (let m = dayEndMs - 25 * 60 * MINUTE_MS + MINUTE_MS; m < dayEndMs; m += MINUTE_MS) {
    const now = calendar.isOpen(m);
    if (open && !now) stops.push(m);
    open = now;
  }
  stops.push(dayEndMs);
  return stops;
}

export function sessionColumns(bars: SessionBars, calendar: Calendar, timeframe: Timeframe, closes: Float64Array): Map<SessionFeature, Float64Array> {
  const n = bars.t.length;
  const out = new Map<SessionFeature, Float64Array>();
  for (const key of Object.keys(SESSION_FEATURES) as SessionFeature[]) out.set(key, new Float64Array(n));
  const span = TIMEFRAME_MINUTES[timeframe] * MINUTE_MS;
  const tdom = new Map<number, number>();
  const stops = new Map<number, number[]>();

  for (let i = 0; i < n; i++) {
    const openMs = bars.t[i]! * 1000;
    const local = calendar.local(openMs);
    const day = bars.d[i]!;
    const date = new Date(ymdToMs(day));
    out.get('session.minute')![i] = Math.floor((((local % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS);
    out.get('session.weekday')![i] = date.getUTCDay();
    out.get('session.month')![i] = date.getUTCMonth() + 1;
    out.get('session.dayOfMonth')![i] = date.getUTCDate();
    if (!tdom.has(day)) tdom.set(day, tradingDayOfMonth(calendar, day));
    out.get('session.tradingDayOfMonth')![i] = tdom.get(day)!;
    const shifted = local + calendar.shiftMs;
    out.get('session.barOfDay')![i] = Math.floor((((shifted % DAY_MS) + DAY_MS) % DAY_MS) / span);

    if (!stops.has(day)) stops.set(day, stopsInDay(calendar, barClose(calendar, bars.t[i]!, 'D1') * 1000));
    const closeMs = closes[i]! * 1000;
    const next = stops.get(day)!.find(s => s >= closeMs) ?? closeMs;
    out.get('session.minutesToEnd')![i] = (next - closeMs) / MINUTE_MS;
  }
  return out;
}
