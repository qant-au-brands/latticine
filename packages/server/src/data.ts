import {readdir, stat} from 'node:fs/promises';
import path from 'node:path';
import {Calendar, type CalendarSpec, defaultExchangeFor, type ParsedFile, type Timeframe} from '@latticine/core';
import type {Markets} from './markets.ts';
import {BarStore, type Manifest, type Range} from './store.ts';

export type {Range} from './store.ts';

/** A file of more bars than this is read by date range, never whole. */
export const LARGE_FILE_BARS = 1_000_000;
/** A large file opened with no dates shows this many days back from its last bar (about 30 trading days). */
export const DEFAULT_RANGE_DAYS = 42;
/** A new or changed file smaller than this is imported at once (under a second); a larger one in the background. */
export const BACKGROUND_BYTES = 64 * 1024 * 1024;

/** A data file whose bars are in the store, ready to be read. */
export interface DatasetInfo {
  id: string;
  symbol: string;
  file: string;
  bytes: number;
  /** The exchange whose hours the file is read with unless another is picked. */
  defaultCalendar: string;
  /** The file's own timeframe; a chart can show this or anything longer. */
  baseTimeframe: Timeframe;
  /** The first and last bar, UTC seconds (null for a file with no bars). */
  first: number | null;
  last: number | null;
  /** The bars the importer kept. Zero when none of the file's rows could be read. */
  bars: number;
  /** Over LARGE_FILE_BARS: charts and studies read it by date range. */
  large: boolean;
}

/** A data file whose bars cannot be read yet: its import is running or waiting, or it failed. */
export interface ImportState {
  id: string;
  file: string;
  bytes: number;
  state: 'importing' | 'failed';
  /** While importing: the part of the file read so far, 0 to 1. */
  progress?: number;
  /** When the import failed: why. */
  reason?: string;
}

export interface DataStoreOptions {
  largeBars?: number;
  backgroundBytes?: number;
  /** Told as an import reads its file: the bytes read and the size of the file. */
  progress?: (file: string, done: number, total: number) => void;
  /** Told when an import ends, with what was stored or why it failed. */
  imported?: (file: string, result: Manifest | Error) => void;
}

/** A bar file in a data folder: its id (the file name without its ending), where it is, its size and when it was changed (milliseconds). */
export interface SourceFile {
  id: string;
  name: string;
  path: string;
  bytes: number;
  modified: number;
}

/** The bar files in the data folders, in the order they are listed. Of two files with one id, the one in the earlier folder is taken. */
export async function sourceFiles(dataDirs: string[]): Promise<SourceFile[]> {
  const files = new Map<string, SourceFile>();
  for (const dir of dataDirs) {
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names.filter(n => /\.(csv|txt)$/i.test(n)).sort()) {
      const id = name.replace(/\.(csv|txt)$/i, '');
      if (files.has(id)) continue;
      const file = path.join(dir, name);
      const info = await stat(file).catch(() => null);
      if (info?.isFile()) files.set(id, {id, name, path: file, bytes: info.size, modified: info.mtimeMs});
    }
  }
  return [...files.values()];
}

interface Entry {
  id: string;
  file: string;
  path: string;
  /** The size of the source file and when it was changed (milliseconds), as last seen. */
  bytes: number;
  modified: number;
  /** What the store holds for it, once it has been imported. */
  manifest: Manifest | null;
  /** Its import is running or waiting to run. */
  importing: boolean;
  progress: number;
  /** Why its import failed. */
  reason: string | null;
}

/**
 * The data files, read through the binary store. A source file is imported into the store the
 * first time it is seen and again whenever its size or the time it was changed is different;
 * charts and studies read the store, never the source. `refresh` looks at the data folders (one
 * `stat` for each file), so a new, changed or removed file is taken in without a restart.
 * Exchanges come from `markets`, so a change to one there shows here at once.
 */
export class DataStore {
  readonly #dataDirs: string[];
  readonly #markets: Markets;
  readonly #store: BarStore;
  readonly #options: DataStoreOptions;
  #entries = new Map<string, Entry>();
  #refreshing: Promise<void> | null = null;
  /** The imports that run in the background, one after another. */
  #queue: Promise<void> = Promise.resolve();

  constructor(dataDirs: string[], markets: Markets, storeDir: string, options: DataStoreOptions = {}) {
    this.#dataDirs = dataDirs;
    this.#markets = markets;
    this.#store = new BarStore(storeDir);
    this.#options = options;
  }

  /** At start-up: clears what an unfinished import left, then takes in the data folders. */
  async load(): Promise<void> {
    await this.#store.clean();
    await this.refresh();
  }

  /**
   * Looks at the data folders again. When it resolves every file is listed, and every new or
   * changed file under BACKGROUND_BYTES has been imported; a larger one is importing in the
   * background. Calls made while one is running share it.
   */
  refresh(): Promise<void> {
    this.#refreshing ??= this.#refresh().finally(() => (this.#refreshing = null));
    return this.#refreshing;
  }

  async #refresh(): Promise<void> {
    const entries = new Map<string, Entry>();
    for (const {id, name, path: file, bytes, modified} of await sourceFiles(this.#dataDirs)) {
      const known = this.#entries.get(id);
      // An import already under way is left to finish; a file that changed under it is seen the next time.
      const same = known?.path === file && (known.importing || (known.bytes === bytes && known.modified === modified));
      entries.set(id, same ? known : await this.#take(id, name, file, bytes, modified));
    }
    this.#entries = entries;
  }

  /** A file seen for the first time, or changed: listed from the store when the store has it as it is now, else imported. */
  async #take(id: string, name: string, file: string, bytes: number, modified: number): Promise<Entry> {
    const entry: Entry = {id, file: name, path: file, bytes, modified, manifest: await this.#store.current(id, file, bytes, modified), importing: false, progress: 0, reason: null};
    if (entry.manifest) return entry;
    entry.importing = true;
    const run = async (): Promise<void> => {
      try {
        entry.manifest = await this.#store.import(id, file, (done, total) => {
          entry.progress = total > 0 ? done / total : 1;
          this.#options.progress?.(name, done, total);
        });
        this.#options.imported?.(name, entry.manifest);
      } catch (error) {
        entry.reason = (error as Error).message;
        this.#options.imported?.(name, error as Error);
      }
      entry.importing = false;
    };
    if (bytes < (this.#options.backgroundBytes ?? BACKGROUND_BYTES)) await run();
    else this.#queue = this.#queue.then(run);
    return entry;
  }

  /** Resolves once no import is running or waiting to run. */
  async idle(): Promise<void> {
    for (let queue = this.#queue; ; queue = this.#queue) {
      await queue;
      if (queue === this.#queue) return;
    }
  }

  #info(entry: Entry, manifest: Manifest): DatasetInfo {
    const symbol = manifest.symbol || entry.id;
    const instruments = this.#markets.instruments().map(e => e.spec);
    return {
      id: entry.id,
      symbol,
      file: entry.file,
      bytes: entry.bytes,
      defaultCalendar: defaultExchangeFor(symbol, instruments, this.calendars()),
      baseTimeframe: manifest.timeframe,
      first: manifest.first,
      last: manifest.last,
      bars: manifest.bars,
      large: manifest.bars > (this.#options.largeBars ?? LARGE_FILE_BARS),
    };
  }

  /** The data files whose bars can be read, as of the last `refresh`. */
  datasets(): DatasetInfo[] {
    return [...this.#entries.values()].flatMap(entry => (entry.manifest ? [this.#info(entry, entry.manifest)] : []));
  }

  dataset(id: string): DatasetInfo | undefined {
    const entry = this.#entries.get(id);
    return entry?.manifest ? this.#info(entry, entry.manifest) : undefined;
  }

  /** The data files whose bars cannot be read yet, as of the last `refresh`. */
  imports(): ImportState[] {
    return [...this.#entries.values()].flatMap(({id, file, bytes, manifest, progress, reason}): ImportState[] => {
      if (manifest) return [];
      return [reason === null ? {id, file, bytes, state: 'importing', progress} : {id, file, bytes, state: 'failed', reason}];
    });
  }

  /** Why `dataset(id)` gave nothing: there is no such file, it is still being imported, or its import failed. */
  absent(id: string): string {
    const entry = this.#entries.get(id);
    if (!entry) return `no dataset ${id}`;
    if (entry.reason !== null) return `${entry.file} could not be imported: ${entry.reason}`;
    return `${entry.file} is being imported (${Math.floor(entry.progress * 100)}%). It can be opened when that is done.`;
  }

  calendars(): CalendarSpec[] {
    return this.#markets.exchanges().map(e => e.spec);
  }

  calendar(id: string): Calendar | undefined {
    const spec = this.calendars().find(s => s.id === id);
    return spec && new Calendar(spec);
  }

  /**
   * A file's bars, from the store. An ordinary file comes whole, whatever the range. A large
   * file comes for the range only, and for the last DEFAULT_RANGE_DAYS days when none is given.
   * The report is the importer's for the whole file, but for `bars`, `first` and `last`, which
   * count what was read.
   */
  async bars(id: string, range: Range = {}): Promise<ParsedFile> {
    const entry = this.#entries.get(id);
    if (!entry?.manifest) throw new Error(this.absent(id));
    const {manifest} = entry;
    const bars = await this.#store.read(id, this.rangeFor(id, range));
    return {symbol: manifest.symbol || id, bars, report: {...manifest.report, bars: bars.t.length, first: bars.t[0] ?? null, last: bars.t.at(-1) ?? null}};
  }

  /** The range a request reads: for a large file the one given, or the last DEFAULT_RANGE_DAYS days; for any other, all of it. */
  rangeFor(id: string, range: Range = {}): Range {
    const info = this.dataset(id);
    if (!info?.large) return {};
    if (range.from !== undefined || range.to !== undefined) return range;
    const last = info.last ?? 0;
    return {from: last - DEFAULT_RANGE_DAYS * 86_400, to: last};
  }
}
