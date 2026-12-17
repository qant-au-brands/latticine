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

export interface DatasetInfo {
  id: string;
  symbol: string;
  file: string;
  bytes: number;
  /** The exchange whose hours the file is read with unless another is picked. */
  defaultCalendar: string;
  /** The file's own timeframe; a chart can show this or anything longer. */
  baseTimeframe: Timeframe;
}

type Stored = Omit<DatasetInfo, 'defaultCalendar'> & {path: string};

/**
 * Reads the bar files in the data folders and keeps parsed files in memory. Exchanges come from
 * `markets`, so a change to one there shows here at once.
 */
export class DataStore {
  readonly #dataDirs: string[];
  readonly #markets: Markets;
  readonly #parsed = new Map<string, Promise<ParsedFile>>();
  #datasets = new Map<string, Stored>();

  constructor(dataDirs: string[], markets: Markets) {
    this.#dataDirs = dataDirs;
    this.#markets = markets;
  }

  async load(): Promise<void> {
    const datasets = new Map<string, Stored>();
    for (const dir of this.#dataDirs) {
      for (const name of (await readdir(dir)).filter(n => /\.(csv|txt)$/i.test(n)).sort()) {
        const file = path.join(dir, name);
        const id = name.replace(/\.(csv|txt)$/i, '');
        if (datasets.has(id)) continue;
        const {symbol, baseTimeframe} = await readHead(file);
        datasets.set(id, {
          id,
          symbol: symbol || id,
          file: name,
          bytes: (await stat(file)).size,
          baseTimeframe,
          path: file,
        });
      }
    }
    this.#datasets = datasets;
  }

  #info({path: _path, ...stored}: Stored): DatasetInfo {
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

  parsed(id: string): Promise<ParsedFile> {
    const entry = this.#datasets.get(id);
    if (!entry) return Promise.reject(new Error(`no dataset ${id}`));
    let parsed = this.#parsed.get(id);
    if (!parsed) {
      parsed = readFile(entry.path, 'utf8').then(parseBarsCsv);
      parsed.catch(() => this.#parsed.delete(id));
      this.#parsed.set(id, parsed);
    }
    return parsed;
  }
}

/**
 * The symbol and the timeframe of a bar file, read from its first few kilobytes without
 * loading the whole file.
 */
async function readHead(file: string): Promise<{symbol: string; baseTimeframe: Timeframe}> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(8192);
    const {bytesRead} = await handle.read(buffer, 0, buffer.length, 0);
    const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
    if (bytesRead === buffer.length) lines.pop(); // the last line may be cut short
    let parsed;
    try {
      parsed = parseBarsCsv(lines.join('\n'));
    } catch {
      return {symbol: '', baseTimeframe: 'M1'};
    }
    return {symbol: parsed.symbol, baseTimeframe: inferTimeframe(parsed.bars.t)};
  } finally {
    await handle.close();
  }
}
