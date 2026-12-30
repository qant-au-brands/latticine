export const MINUTE_MS = 60_000;
export const DAY_MS = 86_400_000;

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

const QUARTER_HOUR_MS = 15 * MINUTE_MS;

const formatters = new Map<string, Intl.DateTimeFormat>();
const offsetCache = new Map<string, Map<number, number>>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timezone, formatter);
  }
  return formatter;
}

/** Throws a RangeError when the runtime does not know the IANA time zone. */
export function assertTimezone(timezone: string): void {
  formatterFor(timezone);
}

/**
 * Milliseconds to add to a UTC instant to get the wall-clock time in `timezone`.
 * Every zone changes its offset on a quarter hour, so one lookup per quarter hour is cached.
 */
export function tzOffsetMs(utcMs: number, timezone: string): number {
  if (timezone === 'UTC') return 0;
  let cache = offsetCache.get(timezone);
  if (!cache) {
    cache = new Map();
    offsetCache.set(timezone, cache);
  }
  const block = Math.floor(utcMs / QUARTER_HOUR_MS);
  const cached = cache.get(block);
  if (cached !== undefined) return cached;

  const at = block * QUARTER_HOUR_MS;
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timezone).formatToParts(new Date(at))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  const wall = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  const offset = wall - at;
  cache.set(block, offset);
  return offset;
}

/** "17:00" to minutes after midnight. */
export function parseClock(clock: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock);
  if (!match) throw new Error(`not a clock time (HH:MM): ${clock}`);
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (Number(match[2]) > 59 || minutes > 24 * 60) throw new Error(`clock time out of range: ${clock}`);
  return minutes;
}

/** A date held as UTC-midnight milliseconds to its yyyymmdd number. */
export function toYmd(dateMs: number): number {
  const d = new Date(dateMs);
  return d.getUTCFullYear() * 10_000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

export function ymdToMs(ymd: number): number {
  return Date.UTC(Math.floor(ymd / 10_000), (Math.floor(ymd / 100) % 100) - 1, ymd % 100);
}

/** A year of four figures that does not begin with 0, which Date.UTC reads as given. */
const CLOCK_TEXT = /^([1-9]\d{3})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

/**
 * The instant, in UTC seconds, at which the clock of a time zone shows a date and time written to
 * the minute, as `2026-01-31 09:30`. Bars are held by the instant they open and a person gives a
 * time by the clock of the exchange: this is the step from one to the other.
 *
 * Where the clocks go back a time comes twice, and this is the first of the two. Where they go
 * forward a time is passed over and never shown. That time, a date that does not exist and text
 * in another shape are each refused, in a sentence that can be shown as it is.
 */
export function instantOnClock(text: string, timezone: string): number {
  const match = CLOCK_TEXT.exec(text);
  if (!match) throw new RangeError(`'${text}' is not a date and time written as 2026-01-31 09:30`);
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // Date.UTC carries what does not fit into the next unit: 30 February into March, 24:00 into the next day.
  if (new Date(wall).toISOString().slice(0, 16) !== text.replace(' ', 'T')) throw new RangeError(`${text} is not a date and time that exists`);
  // The clock is ahead of UTC by one of the offsets in force a day either side. An instant is right
  // when the clock, at that instant, is ahead by the offset the instant was worked with.
  const offsets = new Set([tzOffsetMs(wall - DAY_MS, timezone), tzOffsetMs(wall + DAY_MS, timezone)]);
  const instants = [...offsets].map(offset => wall - offset).filter(at => tzOffsetMs(at, timezone) === wall - at);
  if (instants.length === 0) throw new RangeError(`${text} is not on the clock of ${timezone}, which goes forward over it`);
  return Math.min(...instants) / 1000;
}
