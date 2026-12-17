import {createReadStream} from 'node:fs';
import {open, readdir, readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {
  Calendar,
  type CalendarSpec,
  defaultExchangeFor,
  inferTimeframe,
  type ParsedFile,
  parseBarsCsv,
  type Timeframe,
} from '@latticine/core';
import type {Markets} from './markets.ts';

/** A file estimated to hold more bars than this is read by date range, never whole. */
export const LARGE_FILE_BARS = 1_000_000;
/** A large file opened with no dates shows this many days back from its last bar (about 30 trading days). */
export const DEFAULT_RANGE_DAYS = 42;
/** One index point every this many rows. */
const INDEX_EVERY = 4096;

export interface DatasetInfo {
  id: string;
  symbol: string;
  file: string;
  bytes: number;
  /** The exchange whose hours the file is read with unless another is picked. */
  defaultCalendar: string;
  /** The file's own timeframe; a chart can show this or anything longer. */
  baseTimeframe: Timeframe;
  /** The first and last bar, UTC seconds, read from the file's head and tail (null when unreadable). */
  first: number | null;
  last: number | null;
  /** Bars in the file, estimated from its size and the length of its first rows. */
  estimatedBars: number;
  /** Over LARGE_FILE_BARS: charts and studies read it by date range. */
  large: boolean;
}

/** A span of UTC seconds, both ends included. A missing end is open. */
export interface Range {
  from?: number;
  to?: number;
}

type Stored = Omit<DatasetInfo, 'defaultCalendar'> & {path: string; header: string};

interface Index {
  /** Byte offset of every INDEX_EVERY-th data row, and that row's time. */
  offsets: number[];
  times: number[];
  /** Byte length of the file when indexed. */
  end: number;
}

/**
 * Reads the bar files in the data folders. A file of ordinary size is parsed whole once and
 * kept in memory; a large one is indexed on first use (a byte offset every 4,096 rows) and
 * then read by date range, only the bytes the range needs. Exchanges come from `markets`, so a
 * change to one there shows here at once.
 */
export class DataStore {
  readonly #dataDirs: string[];
  readonly #markets: Markets;
  readonly #largeBars: number;
  readonly #parsed = new Map<string, Promise<ParsedFile>>();
  readonly #indexes = new Map<string, Promise<Index>>();
  #datasets = new Map<string, Stored>();
  /** Bytes read by range so far, so a test can see a range read only what it needs. */
  bytesRead = 0;

  constructor(dataDirs: string[], markets: Markets, options: {largeBars?: number} = {}) {
    this.#dataDirs = dataDirs;
    this.#markets = markets;
    this.#largeBars = options.largeBars ?? LARGE_FILE_BARS;
  }

  async load(): Promise<void> {
    const datasets = new Map<string, Stored>();
    for (const dir of this.#dataDirs) {
      for (const name of (await readdir(dir)).filter(n => /\.(csv|txt)$/i.test(n)).sort()) {
        const file = path.join(dir, name);
        const id = name.replace(/\.(csv|txt)$/i, '');
        if (datasets.has(id)) continue;
        const bytes = (await stat(file)).size;
        const head = await readHead(file, bytes);
        const estimatedBars = Math.round(Math.max(0, bytes - head.headerBytes) / head.rowBytes);
        datasets.set(id, {
          id,
          symbol: head.symbol || id,
          file: name,
          bytes,
          baseTimeframe: head.baseTimeframe,
          first: head.first,
          last: head.last,
          estimatedBars,
          large: estimatedBars > this.#largeBars,
          path: file,
          header: head.header,
        });
      }
    }
    this.#datasets = datasets;
  }

  #info({path: _path, header: _header, ...stored}: Stored): DatasetInfo {
    const instruments = this.#markets.instruments().map(e => e.spec);
    return {...stored, defaultCalendar: defaultExchangeFor(stored.symbol, instruments, this.calendars())};
  }

  datasets(): DatasetInfo[] {
    return [...this.#datasets.values()].map(d => this.#info(d));
  }

  calendars(): CalendarSpec[] {
    return this.#markets.exchanges().map(e => e.spec);
  }

  calendar(id: string): Calendar | undefined {
    const spec = this.calendars().find(s => s.id === id);
    return spec && new Calendar(spec);
  }

  dataset(id: string): DatasetInfo | undefined {
    const stored = this.#datasets.get(id);
    return stored && this.#info(stored);
  }

  /**
   * A file's bars. An ordinary file comes whole, whatever the range. A large file comes for the
   * range only, and for the last DEFAULT_RANGE_DAYS days when none is given; its report then
   * counts the rows read, not the whole file.
   */
  bars(id: string, range: Range = {}): Promise<ParsedFile> {
    const entry = this.#datasets.get(id);
    if (!entry) return Promise.reject(new Error(`no dataset ${id}`));
    if (!entry.large) return this.#whole(entry);
    return this.#range(entry, this.rangeFor(id, range));
  }

  /** The range a request reads from a large file: the one given, or the last DEFAULT_RANGE_DAYS days. */
  rangeFor(id: string, range: Range = {}): Range {
    const entry = this.#datasets.get(id);
    if (!entry?.large) return {};
    if (range.from !== undefined || range.to !== undefined) return range;
    const last = entry.last ?? 0;
    return {from: last - DEFAULT_RANGE_DAYS * 86_400, to: last};
  }

  #whole(entry: Stored): Promise<ParsedFile> {
    let parsed = this.#parsed.get(entry.id);
    if (!parsed) {
      parsed = readFile(entry.path, 'utf8').then(parseBarsCsv);
      parsed.catch(() => this.#parsed.delete(entry.id));
      this.#parsed.set(entry.id, parsed);
    }
    return parsed;
  }

  async #range(entry: Stored, range: Range): Promise<ParsedFile> {
    let index = this.#indexes.get(entry.id);
    if (!index) {
      index = buildIndex(entry);
      index.catch(() => this.#indexes.delete(entry.id));
      this.#indexes.set(entry.id, index);
    }
    const {offsets, times, end} = await index;
    const from = range.from ?? -Infinity;
    const to = range.to ?? Infinity;
    // The last index point at or before `from`, and the first after `to`.
    let lo = 0;
    while (lo + 1 < times.length && times[lo + 1]! <= from) lo++;
    let hi = lo;
    while (hi < times.length && times[hi]! <= to) hi++;
    const start = offsets[lo] ?? end;
    const stop = hi < offsets.length ? offsets[hi]! : end;
    const text = await readSpan(entry.path, start, stop);
    this.bytesRead += stop - start;
    const parsed = parseBarsCsv(`${entry.header}\n${text}`);
    const keep = parsed.bars.t.map(t => t >= from && t <= to);
    const bars = {t: [] as number[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], v: [] as number[]};
    for (let i = 0; i < keep.length; i++) {
      if (!keep[i]) continue;
      for (const k of ['t', 'o', 'h', 'l', 'c', 'v'] as const) bars[k].push(parsed.bars[k][i]!);
    }
    return {
      symbol: parsed.symbol || entry.symbol,
      bars,
      report: {...parsed.report, bars: bars.t.length, first: bars.t[0] ?? null, last: bars.t.at(-1) ?? null},
    };
  }
}

async function readSpan(file: string, start: number, stop: number): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(Math.max(0, stop - start));
    await handle.read(buffer, 0, buffer.length, start);
    return buffer.toString('utf8');
  } finally {
    await handle.close();
  }
}

/** One pass over the file, noting where every INDEX_EVERY-th data row starts and its time. */
async function buildIndex(entry: Stored): Promise<Index> {
  const offsets: number[] = [];
  const times: number[] = [];
  let position = 0; // byte offset of the start of `pending`
  let pending: Buffer = Buffer.alloc(0);
  let row = -1; // the header is row -1
  for await (const chunk of createReadStream(entry.path, {highWaterMark: 1 << 20}) as AsyncIterable<Buffer>) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    let lineStart = 0;
    for (let nl = pending.indexOf(10, lineStart); nl !== -1; nl = pending.indexOf(10, lineStart)) {
      if (row >= 0 && row % INDEX_EVERY === 0) {
        const t = rowTime(entry.header, pending.subarray(lineStart, nl).toString('utf8'));
        if (t !== null) {
          if (times.length && t < times.at(-1)!) throw new Error(`${entry.file} is not in time order near byte ${position + lineStart}, so it cannot be read by range`);
          offsets.push(position + lineStart);
          times.push(t);
        }
      }
      if (nl > lineStart || row < 0) row++;
      lineStart = nl + 1;
    }
    position += lineStart;
    pending = pending.subarray(lineStart);
  }
  return {offsets, times, end: position + pending.length};
}

function rowTime(header: string, line: string): number | null {
  try {
    return parseBarsCsv(`${header}\n${line}`).bars.t[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * What the start and end of a bar file say about it, read without loading it: the header, the
 * symbol, the timeframe, the first and last bar, and the average length of a row.
 */
async function readHead(
  file: string,
  bytes: number,
): Promise<{header: string; headerBytes: number; rowBytes: number; symbol: string; baseTimeframe: Timeframe; first: number | null; last: number | null}> {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(Math.min(8192, bytes));
    await handle.read(head, 0, head.length, 0);
    const lines = head.toString('utf8').split('\n');
    if (head.length < bytes) lines.pop(); // the last line may be cut short
    const header = (lines[0] ?? '').replace(/\r$/, '');
    const headerBytes = Buffer.byteLength(lines[0] ?? '') + 1;
    const dataLines = lines.slice(1).filter(l => l.trim() !== '');
    const rowBytes = dataLines.length ? (Buffer.byteLength(dataLines.join('\n')) + 1) / dataLines.length : 64;
    let parsed;
    try {
      parsed = parseBarsCsv(lines.join('\n'));
    } catch {
      return {header, headerBytes, rowBytes, symbol: '', baseTimeframe: 'M1', first: null, last: null};
    }
    const tail = Buffer.alloc(Math.min(8192, bytes));
    await handle.read(tail, 0, tail.length, bytes - tail.length);
    const tailLines = tail.toString('utf8').split('\n');
    if (tail.length < bytes) tailLines.shift(); // the first line may be cut short
    let last: number | null = null;
    try {
      last = parseBarsCsv([header, ...tailLines].join('\n')).report.last;
    } catch {
      last = null;
    }
    return {header, headerBytes, rowBytes, symbol: parsed.symbol, baseTimeframe: inferTimeframe(parsed.bars.t), first: parsed.report.first, last};
  } finally {
    await handle.close();
  }
}
