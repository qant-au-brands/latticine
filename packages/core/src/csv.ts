import {type Bars, emptyBars} from './bars.ts';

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
  /** Dropped: wrong field count or a value that is not a number or a date. */
  malformed: number;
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

/** yyyymmdd (or yyyy-mm-dd) and hhmmss (or hh:mm:ss, or fewer digits) to UTC seconds. */
function parseInstant(date: string, time: string): number {
  const d = date.replace(/[-/.]/g, '');
  if (!/^\d{8}$/.test(d)) return NaN;
  const t = time.replace(/:/g, '').padStart(6, '0');
  if (!/^\d{6}$/.test(t)) return NaN;
  const ms = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6));
  return ms / 1000;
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

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!.replace(/\r$/, '');
    if (line === '') continue;
    report.rows++;
    const f = line.split(',');
    const t = f.length === width ? parseInstant(f[col.date!]!, col.time! >= 0 ? f[col.time!]! : '0') : NaN;
    const o = Number(f[col.open!]);
    const h = Number(f[col.high!]);
    const l = Number(f[col.low!]);
    const c = Number(f[col.close!]);
    const v = col.volume! >= 0 ? Number(f[col.volume!]) : 0;
    if (![t, o, h, l, c, v].every(Number.isFinite)) {
      report.malformed++;
      if (report.malformedLines.length < 10) report.malformedLines.push(i + 1);
      continue;
    }
    if (o === 0 && h === 0 && l === 0 && c === 0) {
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
