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
 * Reads a bar file a block at a time, so a file of any size can be read without holding it
 * whole: one header row, then one bar per row, comma separated, times in UTC, each bar labelled
 * by the time it opens, to the second. What is kept between blocks is what is kept between
 * rows: the columns the header named, the line number, the time of the row before and the report.
 */
export class BarReader {
  /** What has been found so far. Complete once the last block is in (and `order` has run, for a file out of time order). */
  readonly report: ImportReport = {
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
  /** The symbol of the first bar kept, or '' when the file has no symbol column. */
  symbol = '';
  #col: Record<string, number> | null = null;
  #width = 0;
  /** Lines taken so far, the header among them. */
  #lines = 0;
  #previous = -Infinity;
  // Rows of one day follow each other, so the last date read is kept and not parsed again.
  #dateRead = '';
  #dayRead = NaN;

  /**
   * Takes the next block of the file, which must be whole lines (the first block opens with the
   * header row), and returns the bars kept from it, in the order they are in the file. A bar for
   * the same time as the bar before it is dropped here; a file whose rows are out of time order
   * needs `order` as well, once every block is in.
   */
  push(text: string): Bars {
    const lines = text.split('\n');
    // A block that ends with its line ending leaves an empty piece after it, which is not a line.
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    let i = 0;
    if (this.#col === null) {
      const header = lines[0]!.replace(/\r$/, '').split(',');
      this.#col = findColumns(header);
      this.#width = header.length;
      i = 1;
    }
    const col = this.#col;
    const width = this.#width;
    const report = this.report;
    const firstLine = this.#lines + 1;
    let symbol = this.symbol;
    let previous = this.#previous;
    let dateRead = this.#dateRead;
    let dayRead = this.#dayRead;
    const bars = emptyBars();

    for (; i < lines.length; i++) {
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
        if (report.malformedLines.length < 10) report.malformedLines.push(firstLine + i);
        continue;
      }
      if (placeholder) {
        report.placeholders++;
        continue;
      }
      if (!symbol && col.symbol! >= 0) symbol = f[col.symbol!]!.trim();
      if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) report.inconsistentOhlc++;
      if (v < 0) report.negativeVolume++;
      if (t === previous) {
        report.duplicates++;
        continue;
      }
      if (t < previous) report.outOfOrder++;
      previous = t;
      bars.t.push(t);
      bars.o.push(o);
      bars.h.push(h);
      bars.l.push(l);
      bars.c.push(c);
      bars.v.push(v);
    }

    report.bars += bars.t.length;
    if (bars.t.length > 0) {
      report.first ??= bars.t[0]!;
      report.last = bars.t[bars.t.length - 1]!;
    }
    this.symbol = symbol;
    this.#lines += lines.length;
    this.#previous = previous;
    this.#dateRead = dateRead;
    this.#dayRead = dayRead;
    return bars;
  }

  /**
   * For a file whose rows were not in time order (`report.outOfOrder` is above zero). Given the
   * time of every bar `push` returned, this gives the places of the bars to keep, in time order.
   * Of several bars for one time the first in the file is kept, and the report is corrected.
   */
  order(t: ArrayLike<number>): Uint32Array {
    const order = new Uint32Array(t.length);
    for (let i = 0; i < order.length; i++) order[i] = i;
    order.sort((a, b) => t[a]! - t[b]! || a - b);
    let kept = 0;
    for (let i = 0; i < order.length; i++) {
      if (kept > 0 && t[order[kept - 1]!] === t[order[i]!]) continue;
      order[kept++] = order[i]!;
    }
    this.report.duplicates += t.length - kept;
    this.report.bars = kept;
    this.report.first = kept > 0 ? t[order[0]!]! : null;
    this.report.last = kept > 0 ? t[order[kept - 1]!]! : null;
    return order.subarray(0, kept);
  }
}

/** Reads a whole bar file held as text. The rules are `BarReader`'s; this is one block through it. */
export function parseBarsCsv(text: string): ParsedFile {
  const reader = new BarReader();
  const bars = reader.push(text);
  if (reader.report.outOfOrder > 0) {
    const order = reader.order(bars.t);
    for (const key of ['t', 'o', 'h', 'l', 'c', 'v'] as const) bars[key] = Array.from(order, i => bars[key][i]!);
  }
  return {symbol: reader.symbol, bars, report: reader.report};
}
