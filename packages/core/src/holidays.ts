import {WEEKDAYS, type Weekday} from './time.ts';

/**
 * A holiday, written as data: a date every year ("MM-DD"), a date once ("YYYY-MM-DD"), or a
 * rule object.
 *
 * - `{date: "01-26", weekend: "next"}`: the same date every year; when it falls on a Saturday
 *   or Sunday it is kept on the next weekday that is not already a holiday in the same list.
 * - `{easter: -2}`: a number of days from Easter Sunday (Good Friday is -2, Easter Monday 1).
 * - `{month: 6, weekday: "mon", nth: 2}`: the second Monday of June; `nth: -1` is the last.
 */
export type HolidayEntry = string | HolidayRule;

export type HolidayRule =
  | {name?: string; date: string; weekend?: 'next' | 'none'}
  | {name?: string; easter: number}
  | {name?: string; month: number; weekday: Weekday; nth: number};

export interface HolidayDate {
  /** yyyymmdd */
  ymd: number;
  name: string;
  /** True when the holiday fell on a weekend and is kept on a later weekday. */
  moved: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymdOf = (year: number, month: number, day: number) => year * 10_000 + month * 100 + day;

function weekdayOf(ymd: number): number {
  return new Date(Date.UTC(Math.floor(ymd / 10_000), (Math.floor(ymd / 100) % 100) - 1, ymd % 100)).getUTCDay();
}

function addDays(ymd: number, days: number): number {
  const d = new Date(Date.UTC(Math.floor(ymd / 10_000), (Math.floor(ymd / 100) % 100) - 1, (ymd % 100) + days));
  return ymdOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * Easter Sunday in the Gregorian calendar (yyyymmdd), by the anonymous Gregorian computus:
 * the first Sunday after the ecclesiastical full moon on or after 21 March.
 */
export function easterSunday(year: number): number {
  const a = year % 19; // place in the 19-year lunar cycle
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30; // days from 21 March to the full moon, roughly
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7; // days from the full moon to the next Sunday
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymdOf(year, month, day);
}

const MMDD = /^(\d\d)-(\d\d)$/;
const YYYYMMDD = /^(\d{4})-(\d\d)-(\d\d)$/;

/** Whether a year, month (1 to 12) and day name a day that exists. */
export function validDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** The faults in one holiday entry, each naming where it is (`where`). Empty when it is sound. */
export function holidayFaults(entry: unknown, where: string): string[] {
  if (typeof entry === 'string') {
    const once = YYYYMMDD.exec(entry);
    const yearly = MMDD.exec(entry);
    if (once) return validDate(+once[1]!, +once[2]!, +once[3]!) ? [] : [`${where}: ${entry} is not a date`];
    if (yearly) return validDate(2000, +yearly[1]!, +yearly[2]!) ? [] : [`${where}: ${entry} is not a date`];
    return [`${where}: must be "MM-DD", "YYYY-MM-DD" or a rule`];
  }
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [`${where}: must be "MM-DD", "YYYY-MM-DD" or a rule`];
  const rule = entry as Record<string, unknown>;
  const faults: string[] = [];
  if (rule.name !== undefined && typeof rule.name !== 'string') faults.push(`${where}.name: must be text`);
  const kinds = ['date', 'easter', 'month'].filter(k => k in rule);
  if (kinds.length !== 1) return [...faults, `${where}: give exactly one of date, easter or month`];
  const allowed = new Set(['name', ...{date: ['date', 'weekend'], easter: ['easter'], month: ['month', 'weekday', 'nth']}[kinds[0] as 'date']]);
  for (const key of Object.keys(rule)) if (!allowed.has(key)) faults.push(`${where}.${key}: is not a field of this rule`);
  if (kinds[0] === 'date') {
    const yearly = typeof rule.date === 'string' ? MMDD.exec(rule.date) : null;
    if (!yearly || !validDate(2000, +yearly[1]!, +yearly[2]!)) faults.push(`${where}.date: must be "MM-DD"`);
    if (rule.weekend !== undefined && rule.weekend !== 'next' && rule.weekend !== 'none') faults.push(`${where}.weekend: must be "next" or "none"`);
  } else if (kinds[0] === 'easter') {
    if (!Number.isInteger(rule.easter) || Math.abs(rule.easter as number) > 60) faults.push(`${where}.easter: must be a whole number of days from -60 to 60`);
  } else {
    if (!Number.isInteger(rule.month) || (rule.month as number) < 1 || (rule.month as number) > 12) faults.push(`${where}.month: must be 1 to 12`);
    if (!WEEKDAYS.includes(rule.weekday as Weekday)) faults.push(`${where}.weekday: must be one of ${WEEKDAYS.join(', ')}`);
    if (![1, 2, 3, 4, 5, -1].includes(rule.nth as number)) faults.push(`${where}.nth: must be 1 to 5, or -1 for the last`);
  }
  return faults;
}

/** The name a holiday entry is shown by. */
export function holidayName(entry: HolidayEntry): string {
  if (typeof entry === 'string') return entry;
  if (entry.name) return entry.name;
  if ('easter' in entry) return entry.easter === 0 ? 'Easter Sunday' : `Easter ${entry.easter > 0 ? '+' : ''}${entry.easter}`;
  if ('month' in entry) return `${entry.nth === -1 ? 'last' : `#${entry.nth}`} ${entry.weekday} of month ${entry.month}`;
  return entry.date;
}

/** The date an entry falls on in a year before any weekend move, or null when it has none that year. */
function rawDate(entry: HolidayEntry, year: number): number | null {
  if (typeof entry === 'string') {
    const once = YYYYMMDD.exec(entry);
    if (once) return +once[1]! === year ? ymdOf(year, +once[2]!, +once[3]!) : null;
    const yearly = MMDD.exec(entry)!;
    return validDate(year, +yearly[1]!, +yearly[2]!) ? ymdOf(year, +yearly[1]!, +yearly[2]!) : null;
  }
  if ('easter' in entry) return addDays(easterSunday(year), entry.easter);
  if ('month' in entry) {
    const want = WEEKDAYS.indexOf(entry.weekday);
    if (entry.nth === -1) {
      const last = addDays(ymdOf(entry.month === 12 ? year + 1 : year, entry.month === 12 ? 1 : entry.month + 1, 1), -1);
      return addDays(last, -((weekdayOf(last) - want + 7) % 7));
    }
    const first = ymdOf(year, entry.month, 1);
    const day = addDays(first, ((want - weekdayOf(first) + 7) % 7) + 7 * (entry.nth - 1));
    return Math.floor(day / 100) % 100 === entry.month ? day : null;
  }
  const [mm, dd] = entry.date.split('-').map(Number) as [number, number];
  return validDate(year, mm, dd) ? ymdOf(year, mm, dd) : null;
}

/**
 * The holidays a list of entries gives in one year, in date order. Entries that fall on a
 * weekday are placed first; then, in list order, each one marked `weekend: "next"` that fell on
 * a Saturday or Sunday moves to the next weekday not already taken. So when 25 December is a
 * Saturday and 26 December a Sunday, they are kept on Monday 27 and Tuesday 28; when 25
 * December is a Sunday, Boxing Day keeps Monday 26 and Christmas moves to Tuesday 27.
 */
export function holidayDates(entries: HolidayEntry[], year: number): HolidayDate[] {
  const placed = new Map<number, HolidayDate>();
  const moving: {entry: HolidayEntry; ymd: number}[] = [];
  for (const entry of entries) {
    const ymd = rawDate(entry, year);
    if (ymd === null) continue;
    const weekend = weekdayOf(ymd) === 0 || weekdayOf(ymd) === 6;
    if (weekend && typeof entry === 'object' && 'date' in entry && entry.weekend === 'next') moving.push({entry, ymd});
    else if (!placed.has(ymd)) placed.set(ymd, {ymd, name: holidayName(entry), moved: false});
  }
  for (const {entry, ymd} of moving) {
    let day = ymd;
    do day = addDays(day, 1);
    while (weekdayOf(day) === 0 || weekdayOf(day) === 6 || placed.has(day));
    placed.set(day, {ymd: day, name: holidayName(entry), moved: true});
  }
  return [...placed.values()].sort((a, b) => a.ymd - b.ymd);
}

/** "2026-12-25" for 20261225. */
export function ymdText(ymd: number): string {
  return `${Math.floor(ymd / 10_000)}-${pad(Math.floor(ymd / 100) % 100)}-${pad(ymd % 100)}`;
}
