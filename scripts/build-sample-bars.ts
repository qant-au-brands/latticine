/**
 * Builds the derived sample bars in fixtures/bars/ from a full one-minute history file:
 *
 *   D1             the whole history
 *   H1             the last 12 calendar months
 *   M30 M15 M5 M1  the last 3 calendar months
 *
 * Windows are whole trading days, counted back from the month of the last trading day in the
 * file. Bars are built with the app's own bar builder and the exchange whose symbol patterns
 * match the file (the instrument files are not read; for the shipped symbols they name the same
 * exchange), and written in the same format the app reads (times in UTC, each bar labelled by the instant
 * it opens). The importer's rules apply to the source: placeholder, malformed and duplicate rows
 * are dropped. A negative volume (a counter overflow in some sources) is counted and summed as
 * zero, so higher timeframes are not corrupted by it.
 *
 *   npx tsx scripts/build-sample-bars.ts <history.txt> [<history.txt> ...] [--out <dir>]
 *
 * The history file is streamed a month at a time, so a multi-gigabyte file is fine.
 */
import {createReadStream} from 'node:fs';
import {open, readdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {
  Calendar,
  type CalendarSpec,
  defaultExchangeFor,
  type ImportReport,
  parseBarsCsv,
  resample,
  type SessionBars,
  type Timeframe,
} from '@latticine/core';

const repo = path.resolve(import.meta.dirname, '..');

interface Window {
  timeframe: Timeframe;
  months: number | null; // null: the whole history
}

const WINDOWS: Window[] = [
  {timeframe: 'D1', months: null},
  {timeframe: 'H1', months: 12},
  {timeframe: 'M30', months: 3},
  {timeframe: 'M15', months: 3},
  {timeframe: 'M5', months: 3},
  {timeframe: 'M1', months: 3},
];

const HEADER = '<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const outDir = outAt >= 0 ? path.resolve(args[outAt + 1] ?? '') : path.join(repo, 'fixtures', 'bars');
  const inputs = args.filter((a, i) => a !== '--out' && (outAt < 0 || i !== outAt + 1));
  if (inputs.length === 0) {
    console.error('usage: npx tsx scripts/build-sample-bars.ts <history.txt> [...] [--out <dir>]');
    process.exit(2);
  }
  const specs = await loadCalendars(path.join(repo, 'exchanges'));
  for (const input of inputs) await build(input, specs, outDir);
}

async function loadCalendars(dir: string): Promise<CalendarSpec[]> {
  const names = (await readdir(dir)).filter(n => n.endsWith('.json')).sort();
  return Promise.all(names.map(async n => JSON.parse(await readFile(path.join(dir, n), 'utf8')) as CalendarSpec));
}

/** The date field (yyyymmdd) of the last data row, read from the end of the file. */
async function lastDate(file: string): Promise<number> {
  const handle = await open(file, 'r');
  try {
    const {size} = await handle.stat();
    const length = Math.min(size, 64 * 1024);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const rows = buffer.toString('utf8').split('\n').map(l => l.trim()).filter(l => /^[^,]*,\d{8},/.test(l));
    const last = rows[rows.length - 1];
    if (!last) throw new Error(`${file}: no data row near the end of the file`);
    return Number(last.split(',')[1]);
  } finally {
    await handle.close();
  }
}

/** First day (yyyymmdd) of the month `back` months before the month of `ymd`. */
function monthStart(ymd: number, back: number): number {
  const year = Math.floor(ymd / 10000);
  const month = Math.floor(ymd / 100) % 100;
  const index = year * 12 + (month - 1) - back;
  return Math.floor(index / 12) * 10000 + ((index % 12) + 1) * 100 + 1;
}

function emptySession(): SessionBars {
  return {t: [], o: [], h: [], l: [], c: [], v: [], d: []};
}

/**
 * Appends resampled bars, merging a bar whose bucket was split across two source chunks
 * (the same opening instant at the end of `into` and the start of `from`).
 */
function append(into: SessionBars, from: SessionBars, firstDay: number): void {
  for (let i = 0; i < from.t.length; i++) {
    if (from.d[i]! < firstDay) continue;
    const last = into.t.length - 1;
    if (last >= 0 && into.t[last] === from.t[i]) {
      into.h[last] = Math.max(into.h[last]!, from.h[i]!);
      into.l[last] = Math.min(into.l[last]!, from.l[i]!);
      into.c[last] = from.c[i]!;
      into.v[last]! += from.v[i]!;
      continue;
    }
    if (last >= 0 && from.t[i]! < into.t[last]!) throw new Error('bars out of order after merging chunks');
    into.t.push(from.t[i]!);
    into.o.push(from.o[i]!);
    into.h.push(from.h[i]!);
    into.l.push(from.l[i]!);
    into.c.push(from.c[i]!);
    into.v.push(from.v[i]!);
    into.d.push(from.d[i]!);
  }
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function toCsv(symbol: string, bars: SessionBars): string {
  const lines = [HEADER];
  for (let i = 0; i < bars.t.length; i++) {
    const at = new Date(bars.t[i]! * 1000);
    const date = `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1, 2)}${pad(at.getUTCDate(), 2)}`;
    const time = `${pad(at.getUTCHours(), 2)}${pad(at.getUTCMinutes(), 2)}${pad(at.getUTCSeconds(), 2)}`;
    lines.push(`${symbol},${date},${time},${bars.o[i]},${bars.h[i]},${bars.l[i]},${bars.c[i]},${bars.v[i]}`);
  }
  return `${lines.join('\n')}\n`;
}

function ymdLabel(ymd: number): string {
  return `${Math.floor(ymd / 10000)}-${pad(Math.floor(ymd / 100) % 100, 2)}`;
}

async function build(file: string, specs: CalendarSpec[], outDir: string): Promise<void> {
  const endDay = await lastDate(file);
  const starts = WINDOWS.map(w => (w.months === null ? 0 : monthStart(endDay, w.months - 1)));
  const outputs = WINDOWS.map(() => emptySession());
  const totals: Omit<ImportReport, 'malformedLines' | 'first' | 'last'> & {lateRows: number; zeroedVolume: number} = {
    rows: 0,
    bars: 0,
    placeholders: 0,
    malformed: 0,
    notYearFirst: 0,
    duplicates: 0,
    outOfOrder: 0,
    inconsistentOhlc: 0,
    negativeVolume: 0,
    lateRows: 0,
    zeroedVolume: 0,
  };
  let outsideSession = 0;
  let symbol = '';
  let calendar: Calendar | null = null;
  let calendarId = '';

  let header = '';
  let chunkMonth = -1;
  let chunk: string[] = [];

  const flush = (): void => {
    if (chunk.length === 0) return;
    const parsed = parseBarsCsv(`${header}\n${chunk.join('\n')}`);
    chunk = [];
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
      if (key in parsed.report) totals[key] += parsed.report[key as keyof ImportReport] as number;
    }
    if (!symbol) symbol = parsed.symbol;
    if (!calendar) {
      calendarId = defaultExchangeFor(symbol, [], specs);
      calendar = new Calendar(specs.find(s => s.id === calendarId)!);
    }
    const v = parsed.bars.v;
    for (let i = 0; i < v.length; i++) {
      if (v[i]! < 0) {
        v[i] = 0;
        totals.zeroedVolume++;
      }
    }
    WINDOWS.forEach((w, i) => {
      // Skip a chunk that ends well before the window (a month of slack covers the trading
      // day that starts on the evening before the window's first date).
      if (w.months !== null && chunkMonth * 100 + 31 < monthStart(starts[i]!, 1)) return;
      const result = resample(parsed.bars, calendar!, w.timeframe);
      if (w.months === null) outsideSession += result.outsideSession;
      append(outputs[i]!, result.bars, starts[i]!);
    });
  };

  const lines = createInterface({input: createReadStream(file), crlfDelay: Infinity});
  for await (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (!header) {
      header = line;
      continue;
    }
    if (line === '') continue;
    // Chunk on the month in the date field; the importer handles anything malformed.
    const month = Number(line.split(',', 2)[1]?.slice(0, 6));
    if (Number.isFinite(month) && month !== chunkMonth) {
      if (month < chunkMonth) {
        totals.lateRows++; // a row for a month already written; dropped and counted
        continue;
      }
      flush();
      chunkMonth = month;
    }
    chunk.push(line);
  }
  flush();

  console.log(`${path.basename(file)}: ${symbol}, calendar ${calendarId}, last trading day ${endDay}`);
  console.log(`  source ${JSON.stringify(totals)}, bars outside the calendar's session ${outsideSession}`);
  for (const [i, w] of WINDOWS.entries()) {
    const bars = outputs[i]!;
    const first = bars.d[0];
    const last = bars.d[bars.d.length - 1];
    if (first === undefined || last === undefined) continue;
    const name = `${symbol}-${w.timeframe}-${ymdLabel(first)}-to-${ymdLabel(last)}.csv`;
    await writeFile(path.join(outDir, name), toCsv(symbol, bars));
    console.log(`  ${name}: ${bars.t.length} bars, trading days ${first} to ${last}`);
  }
}

await main();
