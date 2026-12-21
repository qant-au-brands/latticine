import {type Bars, emptyBars} from './bars.ts';
import {validDate} from './holidays.ts';

/**
 * What the importer found in a file. Rows it cannot use are dropped and counted; rows it can
 * use but that look wrong are kept and counted, so the chart shows the data as it is.
 */
export interface ImportReport {
  /** Data rows read, header excluded. */
  rows: number;
  /** Bars kept. */
  bars: number;
  /** Dropped: every price is zero (a filler row, not a bar). */
  placeholders: number;
  /**
   * Dropped: the wrong number of fields, a date or time that does not exist, a value that is not
   * a plain number, or a price that is not above zero.
   */
  malformed: number;
  /**
   * Of the malformed rows, those whose date is written day first or month first (21/12/2026).
   * Only year-first dates are read, because the other two cannot be told apart.
   */
  notYearFirst: number;
  /** Dropped: another bar for a time already seen (the first is kept). */
  duplicates: number;
  /** Rows found earlier than the row before them (the bars are sorted after reading). */
  outOfOrder: number;
  /** Kept: the high is below the open, close or low, or the low above the open, close or high. */
  inconsistentOhlc: number;
  /** Kept: a negative volume. */
  negativeVolume: number;
  /** Line numbers (1-based) of the first few malformed rows. */
  malformedLines: number[];
  /** First and last bar, UTC seconds. */
  first: number | null;
  last: number | null;
}

export interface ParsedFile {
  symbol: string;
  bars: Bars;
  report: ImportReport;
}

const COLUMN_NAMES: Record<string, string[]> = {
  symbol: ['ticker', 'symbol'],
  date: ['dtyyyymmdd', 'date'],
  time: ['time'],
  open: ['open'],
  high: ['high'],
  low: ['low'],
  close: ['close'],
  volume: ['vol', 'volume', 'tickvol'],
};

function normalise(name: string): string {
  return name.trim().toLowerCase().replace(/[<>"\s]/g, '');
}

function findColumns(header: string[]): Record<string, number> {
  const names = header.map(normalise);
  const columns: Record<string, number> = {};
  for (const [key, aliases] of Object.entries(COLUMN_NAMES)) {
    columns[key] = names.findIndex(n => aliases.includes(n));
  }
  for (const required of ['date', 'open', 'high', 'low', 'close']) {
    if (columns[required] === -1) throw new Error(`no ${required} column in header: ${header.join(',')}`);
  }
  return columns;
}

/** A plain decimal: digits with an optional fraction and exponent. Not empty, not hexadecimal, not a word. */
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const YEAR_FIRST = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const YEAR_LAST = /^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** A field as a number, or NaN when it is not a plain decimal (`Number` alone takes an empty field as 0 and reads hexadecimal). */
function decimal(field: string | undefined): number {
  if (field === undefined) return NaN;
  const text = field.charCodeAt(0) <= 32 || field.charCodeAt(field.length - 1) <= 32 ? field.trim() : field;
  return DECIMAL.test(text) ? Number(text) : NaN;
}

/** Midnight UTC, in seconds, of a date written yyyymmdd or year first with -, / or . between the parts. NaN unless the day exists. */
function parseDay(date: string): number {
  let year: number;
  let month: number;
  let day: number;
  const separated = YEAR_FIRST.exec(date);
  if (separated) {
    year = +separated[1]!;
    month = +separated[2]!;
    day = +separated[3]!;
  } else if (/^\d{8}$/.test(date)) {
    year = +date.slice(0, 4);
    month = +date.slice(4, 6);
    day = +date.slice(6, 8);
  } else return NaN;
  return year >= 1000 && validDate(year, month, day) ? Date.UTC(year, month - 1, day) / 1000 : NaN;
}

/** Seconds after midnight of a time written hhmmss (leading zeros may be left off), hh:mm or hh:mm:ss. NaN unless it is on the clock. */
function parseTime(time: string): number {
  let hour: number;
  let minute: number;
  let second: number;
  if (/^\d{1,6}$/.test(time)) {
    const digits = +time;
    hour = Math.trunc(digits / 10_000);
    minute = Math.trunc(digits / 100) % 100;
    second = digits % 100;
  } else {
    const clock = CLOCK.exec(time);
    if (!clock) return NaN;
    hour = +clock[1]!;
    minute = +clock[2]!;
    second = +(clock[3] ?? 0);
  }
  return hour > 23 || minute > 59 || second > 59 ? NaN : hour * 3600 + minute * 60 + second;
}

/**
 * Reads a bar file: one header row, then one bar per row, comma separated, times in UTC,
 * each bar labelled by the time it opens, to the second.
 */
export function parseBarsCsv(text: string): ParsedFile {
  const lines = text.split('\n');
  const header = (lines[0] ?? '').replace(/\r$/, '').split(',');
  const col = findColumns(header);
  const width = header.length;

  const rows: {t: number; o: number; h: number; l: number; c: number; v: number}[] = [];
  const report: ImportReport = {
    rows: 0,
    bars: 0,
    placeholders: 0,
    malformed: 0,
    notYearFirst: 0,
    duplicates: 0,
    outOfOrder: 0,
    inconsistentOhlc: 0,
    negativeVolume: 0,
    malformedLines: [],
    first: null,
    last: null,
  };
  let symbol = '';
  let previous = -Infinity;
  // Rows of one day follow each other, so the last date read is kept and not parsed again.
  let dateRead = '';
  let dayRead = NaN;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!.replace(/\r$/, '');
    if (line === '') continue;
    report.rows++;
    const f = line.split(',');
    const date = f.length === width ? f[col.date!]!.trim() : '';
    let t = NaN;
    if (f.length === width) {
      if (date !== dateRead) {
        dateRead = date;
        dayRead = parseDay(date);
      }
      t = dayRead + (col.time! >= 0 ? parseTime(f[col.time!]!.trim()) : 0);
    }
    const o = decimal(f[col.open!]);
    const h = decimal(f[col.high!]);
    const l = decimal(f[col.low!]);
    const c = decimal(f[col.close!]);
    const volume = col.volume! >= 0 ? (f[col.volume!] ?? '').trim() : '';
    const v = volume === '' ? 0 : decimal(volume);
    const placeholder = o === 0 && h === 0 && l === 0 && c === 0;
    if (![t, o, h, l, c, v].every(Number.isFinite) || (!placeholder && Math.min(o, h, l, c) <= 0)) {
      report.malformed++;
      if (YEAR_LAST.test(date)) report.notYearFirst++;
      if (report.malformedLines.length < 10) report.malformedLines.push(i + 1);
      continue;
    }
    if (placeholder) {
      report.placeholders++;
      continue;
    }
    if (!symbol && col.symbol! >= 0) symbol = f[col.symbol!]!.trim();
    if (t < previous) report.outOfOrder++;
    previous = t;
    if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) report.inconsistentOhlc++;
    if (v < 0) report.negativeVolume++;
    rows.push({t, o, h, l, c, v});
  }

  if (report.outOfOrder > 0) rows.sort((a, b) => a.t - b.t);

  const bars = emptyBars();
  for (const row of rows) {
    if (bars.t.length > 0 && bars.t[bars.t.length - 1] === row.t) {
      report.duplicates++;
      continue;
    }
    bars.t.push(row.t);
    bars.o.push(row.o);
    bars.h.push(row.h);
    bars.l.push(row.l);
    bars.c.push(row.c);
    bars.v.push(row.v);
  }
  report.bars = bars.t.length;
  report.first = bars.t[0] ?? null;
  report.last = bars.t[bars.t.length - 1] ?? null;
  return {symbol, bars, report};
}
