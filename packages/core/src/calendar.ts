import {type HolidayEntry, holidayDates} from './holidays.ts';
import {assertTimezone, DAY_MS, MINUTE_MS, parseClock, toYmd, tzOffsetMs, WEEKDAYS, type Weekday} from './time.ts';

/**
 * A trading calendar: an exchange's hours, written as data (see exchanges/*.json and markets.ts).
 *
 * A trading day is named by the date it ends on. It starts at `dayStart` local time on the
 * previous calendar day, so with a 17:00 start the session that opens Sunday 17:00 is Monday's.
 * A `dayStart` of 00:00 makes trading days plain calendar days.
 */
export interface CalendarSpec {
  id: string;
  name: string;
  description?: string;
  /** IANA time zone the calendar's clock times are in. */
  timezone: string;
  /** Local time the next trading day starts, "HH:MM". */
  dayStart: string;
  /** The trading days that trade, by the weekday of the date they are named by. */
  weekdays: Weekday[];
  /** Daily pauses in local time, "HH:MM" to "HH:MM". A pause may run over midnight. */
  breaks?: {from: string; to: string}[];
  /**
   * Trading days that do not trade: "MM-DD" every year, "YYYY-MM-DD" once, or a rule (an
   * Easter offset, the nth weekday of a month, or a date moved off a weekend). See holidays.ts.
   */
  holidays?: HolidayEntry[];
  /** Calendar dates ("MM-DD" or "YYYY-MM-DD") that stop trading early, at a local time. */
  earlyCloses?: {date: string; time: string}[];
  /** Patterns (regular expressions) for the symbols this calendar is the default for. */
  symbols?: string[];
}

function matchesDate(pattern: string, ymd: number): boolean {
  const year = Math.floor(ymd / 10_000);
  const mmdd = `${String(Math.floor(ymd / 100) % 100).padStart(2, '0')}-${String(ymd % 100).padStart(2, '0')}`;
  return pattern === mmdd || pattern === `${year}-${mmdd}`;
}

export class Calendar {
  readonly spec: CalendarSpec;
  /** Added to local time so that each trading day starts on a UTC-midnight boundary. */
  readonly shiftMs: number;
  readonly #dayStartMin: number;
  readonly #weekdays: Set<number>;
  readonly #breaks: {from: number; to: number}[];
  readonly #earlyCloses: {date: string; minute: number}[];
  readonly #holidayYears = new Map<number, Set<number>>();

  constructor(spec: CalendarSpec) {
    assertTimezone(spec.timezone);
    this.spec = spec;
    this.#dayStartMin = parseClock(spec.dayStart) % (24 * 60);
    this.shiftMs = ((24 * 60 - this.#dayStartMin) % (24 * 60)) * MINUTE_MS;
    this.#weekdays = new Set(spec.weekdays.map(day => WEEKDAYS.indexOf(day)));
    if (this.#weekdays.has(-1)) throw new Error(`${spec.id}: unknown weekday in ${spec.weekdays.join(',')}`);
    this.#breaks = (spec.breaks ?? []).map(b => ({from: parseClock(b.from), to: parseClock(b.to)}));
    this.#earlyCloses = (spec.earlyCloses ?? []).map(e => ({date: e.date, minute: parseClock(e.time)}));
  }

  get id(): string {
    return this.spec.id;
  }

  get timezone(): string {
    return this.spec.timezone;
  }

  /** Wall-clock milliseconds in the calendar's zone, for a UTC instant. */
  local(utcMs: number): number {
    return utcMs + tzOffsetMs(utcMs, this.spec.timezone);
  }

  /** The trading day (yyyymmdd) a UTC instant belongs to. */
  tradingDay(utcMs: number): number {
    return toYmd(Math.floor((this.local(utcMs) + this.shiftMs) / DAY_MS) * DAY_MS);
  }

  isTradingDay(ymd: number): boolean {
    const weekday = new Date(Date.UTC(Math.floor(ymd / 10_000), (Math.floor(ymd / 100) % 100) - 1, ymd % 100)).getUTCDay();
    if (!this.#weekdays.has(weekday)) return false;
    return !this.holidaysIn(Math.floor(ymd / 10_000)).has(ymd);
  }

  /** The holidays that fall in a year (yyyymmdd), including one moved there from late in the year before. */
  holidaysIn(year: number): Set<number> {
    let days = this.#holidayYears.get(year);
    if (!days) {
      const entries = this.spec.holidays ?? [];
      days = new Set([...holidayDates(entries, year - 1), ...holidayDates(entries, year)].map(h => h.ymd).filter(ymd => Math.floor(ymd / 10_000) === year));
      this.#holidayYears.set(year, days);
    }
    return days;
  }

  /** Whether the market is open for the minute starting at a UTC instant. */
  isOpen(utcMs: number): boolean {
    const local = this.local(utcMs);
    if (!this.isTradingDay(toYmd(Math.floor((local + this.shiftMs) / DAY_MS) * DAY_MS))) return false;

    const minute = Math.floor((((local % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS);
    for (const b of this.#breaks) {
      const inBreak = b.from <= b.to ? minute >= b.from && minute < b.to : minute >= b.from || minute < b.to;
      if (inBreak) return false;
    }

    const localDate = toYmd(Math.floor(local / DAY_MS) * DAY_MS);
    for (const close of this.#earlyCloses) {
      if (!matchesDate(close.date, localDate) || minute < close.minute) continue;
      // Closed from the early close until the next trading day starts.
      if (this.#dayStartMin === 0 || close.minute >= this.#dayStartMin || minute < this.#dayStartMin) return false;
    }
    return true;
  }
}

/**
 * The spans a calendar is open between two UTC instants, in UTC milliseconds (`to` is the first
 * minute closed), found minute by minute. Spans are cut at the ends of the range.
 */
export function openPeriods(calendar: Calendar, fromMs: number, toMs: number): {from: number; to: number}[] {
  const periods: {from: number; to: number}[] = [];
  let start: number | null = null;
  const first = Math.floor(fromMs / MINUTE_MS) * MINUTE_MS;
  for (let t = first; t < toMs; t += MINUTE_MS) {
    if (calendar.isOpen(t)) start ??= t;
    else if (start !== null) {
      periods.push({from: start, to: t});
      start = null;
    }
  }
  if (start !== null) periods.push({from: start, to: toMs});
  return periods;
}

/** The calendar a symbol gets unless the user picks another: the first whose patterns match. */
export function defaultCalendarFor(symbol: string, specs: CalendarSpec[], fallback = 'utc'): string {
  for (const spec of specs) {
    if ((spec.symbols ?? []).some(pattern => new RegExp(pattern, 'i').test(symbol))) return spec.id;
  }
  return specs.some(s => s.id === fallback) ? fallback : (specs[0]?.id ?? fallback);
}
