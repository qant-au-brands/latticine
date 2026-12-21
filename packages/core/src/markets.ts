import {type CalendarSpec, defaultCalendarFor} from './calendar.ts';
import {holidayFaults} from './holidays.ts';
import {assertTimezone, parseClock, WEEKDAYS, type Weekday} from './time.ts';

/**
 * Exchanges and instruments, written as data (`exchanges/*.json`, `instruments/*.json`, with
 * schemas in `schemas/`). An exchange is a market's trading hours: its time zone, the time its
 * trading day starts, the weekdays it trades, daily pauses, holidays and early closes. The
 * `Calendar` class reads it. An instrument says which exchange it trades on and what one tick
 * of its price is worth.
 */
export type ExchangeSpec = CalendarSpec;

export const INSTRUMENT_KINDS = ['fx', 'metal', 'index', 'future', 'stock', 'crypto', 'other'] as const;
export type InstrumentKind = (typeof INSTRUMENT_KINDS)[number];

export const QUOTE_BASES = ['bid', 'mid', 'last'] as const;
export type QuoteBasis = (typeof QUOTE_BASES)[number];

export interface InstrumentSpec {
  /** As the data files name it, such as AUDUSD. */
  symbol: string;
  name: string;
  description?: string;
  /** The id of the exchange whose hours it trades in. */
  exchange: string;
  kind: InstrumentKind;
  /** What the prices in its files are: the bid, the mid or the last trade. */
  priceBasis: QuoteBasis;
  /** The smallest step the price moves in. */
  tickSize: number;
  /** What one tick is worth for one contract, in `currency`. */
  tickValue: number;
  currency: string;
  /** Units in one contract or lot, such as 100,000 for a currency pair or 100 ounces of gold. */
  contractSize?: number;
  /** Decimal places a price is shown with. */
  digits: number;
}

const EXCHANGE_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** Capitals only: a symbol names its file, and two that differed by case alone would share one file on a file system that ignores case. */
const SYMBOL = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;
const CURRENCY = /^[A-Z]{3}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^(\d{4}-)?\d\d-\d\d$/;

const EXCHANGE_FIELDS = new Set(['$schema', 'id', 'name', 'description', 'timezone', 'dayStart', 'weekdays', 'breaks', 'holidays', 'earlyCloses', 'symbols']);
const INSTRUMENT_FIELDS = new Set(['$schema', 'symbol', 'name', 'description', 'exchange', 'kind', 'priceBasis', 'tickSize', 'tickValue', 'currency', 'contractSize', 'digits']);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPositive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function clockFault(v: unknown): string | null {
  return typeof v === 'string' && CLOCK.test(v) ? null : 'must be a time from 00:00 to 23:59, "HH:MM"';
}

/** The schema's rules for an exchange, checked by hand. Returns the faults, each naming its path. */
export function exchangeFaults(x: unknown, where = 'exchange'): string[] {
  const faults: string[] = [];
  const fault = (path: string, message: string) => faults.push(`${where}${path}: ${message}`);
  if (!isObject(x)) return [`${where}: not an object`];

  for (const k of Object.keys(x)) if (!EXCHANGE_FIELDS.has(k)) fault(`.${k}`, 'is not a known field');
  if (x.$schema !== undefined && typeof x.$schema !== 'string') fault('.$schema', 'must be text');
  if (typeof x.id !== 'string' || !EXCHANGE_ID.test(x.id)) fault('.id', 'must be lower case words joined by hyphens');
  if (typeof x.name !== 'string' || !x.name.trim()) fault('.name', 'must be a name');
  if (x.description !== undefined && typeof x.description !== 'string') fault('.description', 'must be text');
  if (typeof x.timezone !== 'string') fault('.timezone', 'must be a time zone name, such as America/New_York');
  else {
    try {
      assertTimezone(x.timezone);
    } catch {
      fault('.timezone', `${x.timezone} is not a time zone this system knows`);
    }
  }
  const dayStart = clockFault(x.dayStart);
  if (dayStart) fault('.dayStart', dayStart);
  if (!Array.isArray(x.weekdays) || x.weekdays.length === 0) fault('.weekdays', 'must list at least one weekday');
  else {
    x.weekdays.forEach((d, i) => {
      if (!WEEKDAYS.includes(d as Weekday)) fault(`.weekdays[${i}]`, `must be one of ${WEEKDAYS.join(', ')}`);
    });
    if (new Set(x.weekdays).size !== x.weekdays.length) fault('.weekdays', 'lists a weekday twice');
  }
  if (x.breaks !== undefined) {
    if (!Array.isArray(x.breaks)) fault('.breaks', 'must be a list');
    else
      x.breaks.forEach((b, i) => {
        if (!isObject(b)) return fault(`.breaks[${i}]`, 'must be {from, to}');
        for (const k of Object.keys(b)) if (k !== 'from' && k !== 'to') fault(`.breaks[${i}].${k}`, 'is not a known field');
        for (const end of ['from', 'to'] as const) {
          const f = clockFault(b[end]);
          if (f) fault(`.breaks[${i}].${end}`, f);
        }
      });
  }
  if (x.holidays !== undefined) {
    if (!Array.isArray(x.holidays)) fault('.holidays', 'must be a list');
    else x.holidays.forEach((h, i) => faults.push(...holidayFaults(h, `${where}.holidays[${i}]`)));
  }
  if (x.earlyCloses !== undefined) {
    if (!Array.isArray(x.earlyCloses)) fault('.earlyCloses', 'must be a list');
    else
      x.earlyCloses.forEach((e, i) => {
        if (!isObject(e)) return fault(`.earlyCloses[${i}]`, 'must be {date, time}');
        for (const k of Object.keys(e)) if (k !== 'date' && k !== 'time') fault(`.earlyCloses[${i}].${k}`, 'is not a known field');
        if (typeof e.date !== 'string' || !DATE.test(e.date) || holidayFaults(e.date, '').length) fault(`.earlyCloses[${i}].date`, 'must be "MM-DD" or "YYYY-MM-DD"');
        const t = clockFault(e.time);
        if (t) fault(`.earlyCloses[${i}].time`, t);
      });
  }
  if (x.symbols !== undefined) {
    if (!Array.isArray(x.symbols)) fault('.symbols', 'must be a list of patterns');
    else
      x.symbols.forEach((p, i) => {
        try {
          if (typeof p !== 'string') throw new Error();
          new RegExp(p);
        } catch {
          fault(`.symbols[${i}]`, 'must be a regular expression');
        }
      });
  }
  return faults;
}

/** The schema's rules for an instrument, checked by hand. Returns the faults, each naming its path. */
export function instrumentFaults(x: unknown, where = 'instrument'): string[] {
  const faults: string[] = [];
  const fault = (path: string, message: string) => faults.push(`${where}${path}: ${message}`);
  if (!isObject(x)) return [`${where}: not an object`];

  for (const k of Object.keys(x)) if (!INSTRUMENT_FIELDS.has(k)) fault(`.${k}`, 'is not a known field');
  if (x.$schema !== undefined && typeof x.$schema !== 'string') fault('.$schema', 'must be text');
  if (typeof x.symbol !== 'string' || !SYMBOL.test(x.symbol)) fault('.symbol', 'must be capital letters and digits, up to 32');
  if (typeof x.name !== 'string' || !x.name.trim()) fault('.name', 'must be a name');
  if (x.description !== undefined && typeof x.description !== 'string') fault('.description', 'must be text');
  if (typeof x.exchange !== 'string' || !EXCHANGE_ID.test(x.exchange)) fault('.exchange', 'must be an exchange id');
  if (!INSTRUMENT_KINDS.includes(x.kind as InstrumentKind)) fault('.kind', `must be one of ${INSTRUMENT_KINDS.join(', ')}`);
  if (!QUOTE_BASES.includes(x.priceBasis as QuoteBasis)) fault('.priceBasis', `must be one of ${QUOTE_BASES.join(', ')}`);
  if (!isPositive(x.tickSize)) fault('.tickSize', 'must be a number above 0');
  if (!isPositive(x.tickValue)) fault('.tickValue', 'must be a number above 0');
  if (typeof x.currency !== 'string' || !CURRENCY.test(x.currency)) fault('.currency', 'must be a three-letter currency code, such as USD');
  if (x.contractSize !== undefined && !isPositive(x.contractSize)) fault('.contractSize', 'must be a number above 0');
  if (!Number.isInteger(x.digits) || (x.digits as number) < 0 || (x.digits as number) > 10) fault('.digits', 'must be a whole number from 0 to 10');
  return faults;
}

function parsed<T>(json: unknown, faults: (x: unknown) => string[]): T {
  const problems = faults(json);
  if (problems.length) throw new Error(problems.join('\n'));
  const {$schema: _schema, ...rest} = json as Record<string, unknown>;
  return rest as T;
}

/** An exchange from its JSON, or an error listing every fault. */
export function parseExchange(json: unknown): ExchangeSpec {
  return parsed<ExchangeSpec>(json, x => exchangeFaults(x));
}

/** An instrument from its JSON, or an error listing every fault. */
export function parseInstrument(json: unknown): InstrumentSpec {
  return parsed<InstrumentSpec>(json, x => instrumentFaults(x));
}

/**
 * The exchange a file of `symbol` gets unless the user picks another: its instrument's
 * exchange when the instrument is set up, else the first exchange whose symbol patterns match,
 * else `fallback`.
 */
export function defaultExchangeFor(symbol: string, instruments: InstrumentSpec[], exchanges: ExchangeSpec[], fallback = 'utc'): string {
  const instrument = instruments.find(i => i.symbol.toUpperCase() === symbol.toUpperCase());
  if (instrument && exchanges.some(e => e.id === instrument.exchange)) return instrument.exchange;
  return defaultCalendarFor(symbol, exchanges, fallback);
}
