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
/**
 * One read gives at most this many bars: of a range that holds more, the latest ones, up to its
 * To end. It bounds the memory one request can take, and the reads kept between requests. The
 * figure was settled by measuring (docs/data-store.md): a chart at the file's own timeframe,
 * with indicators and shading, costs the server about 1 GB for each million bars.
 */
export const READ_LIMIT_BARS = 2_000_000;
/** The reads kept between requests are at most this many, however few bars they hold. */
const READS_KEPT = 32;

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

/** What one read of a data file gave, so that an answer can say what it covers. */
export interface ReadInfo {
  /** The first and last bar read, UTC seconds; null when the range holds no bar. */
  first: number | null;
  last: number | null;
  /** The bars read. */
  bars: number;
  /** The bars the range holds, which is more than `bars` when the read was cut. */
  inRange: number;
  /** The range holds more bars than one read gives, so only the latest `bars` of them were read. */
  cut: boolean;
  /** The most bars one read gives. */
  limit: number;
}

/** The bars of one read, the import report of their file, and what the read covers. Shared between requests: never changed. */
export interface FileRead extends ParsedFile {
  read: ReadInfo;
  /** The SHA-256 of the source file these bars were imported from: another import of other bytes has another. */
  hash: string;
}

/** What a study read from one of its files. */
export interface StudyRead extends ReadInfo {
  dataset: string;
  file: string;
}

export interface DataStoreOptions {
  largeBars?: number;
  backgroundBytes?: number;
  /** The most bars one read gives, in place of READ_LIMIT_BARS. */
  readBars?: number;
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
  /**
   * The last reads, the newest last, by data set, the hash of what was imported, and range: a
   * chart, its indicators and its shading ask for the same bars and share one read. Together
   * they hold no more bars than one read gives.
   */
  readonly #reads = new Map<string, {bars: number; read: Promise<FileRead>}>();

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
      // A file whose bars were stored is kept only while the store still holds them: the store may be deleted while the app runs.
      const stored = !same || !known.manifest || (await this.#store.has(id));
      entries.set(id, same && stored ? known : await this.#take(id, name, file, bytes, modified));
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

  /** The most bars one read gives. */
  get readLimit(): number {
    return this.#options.readBars ?? READ_LIMIT_BARS;
  }

  /**
   * A file's bars, from the store. An ordinary file comes whole, whatever the range. A large
   * file comes for the range only, and for the last DEFAULT_RANGE_DAYS days when none is given.
   * No read gives more than `readLimit` bars: of a range that holds more, the latest ones come,
   * and `read` says so. The report is the importer's for the whole file, but for `bars`,
   * `first` and `last`, which count what was read. The answer is kept and shared, so it must
   * not be changed.
   */
  bars(id: string, range: Range = {}): Promise<FileRead> {
    const entry = this.#entries.get(id);
    if (!entry?.manifest) return Promise.reject(new Error(this.absent(id)));
    const {manifest} = entry;
    const span = this.rangeFor(id, range);
    const key = `${id}|${manifest.source.sha256}|${span.from}|${span.to}`;
    const kept = this.#reads.get(key);
    if (kept) {
      // Used again, so it is the newest.
      this.#reads.delete(key);
      this.#reads.set(key, kept);
      return kept.read;
    }
    const limit = this.readLimit;
    const slot = {bars: 0, read: null as unknown as Promise<FileRead>};
    slot.read = this.#store.latest(id, span, limit).then(
      ({bars, inRange}) => {
        const first = bars.t[0] ?? null;
        const last = bars.t.at(-1) ?? null;
        slot.bars = bars.t.length;
        this.#forget();
        return {
          symbol: manifest.symbol || id,
          bars,
          report: {...manifest.report, bars: bars.t.length, first, last},
          read: {first, last, bars: bars.t.length, inRange, cut: inRange > bars.t.length, limit},
          hash: manifest.source.sha256,
        };
      },
      error => {
        if (this.#reads.get(key) === slot) this.#reads.delete(key);
        throw error;
      },
    );
    this.#reads.set(key, slot);
    return slot.read;
  }

  /** Lets go of the oldest reads kept, until what is left holds no more bars than one read gives. The newest is always kept. */
  #forget(): void {
    let total = 0;
    for (const {bars} of this.#reads.values()) total += bars;
    for (const [key, {bars}] of this.#reads) {
      if (this.#reads.size === 1 || (total <= this.readLimit && this.#reads.size <= READS_KEPT)) break;
      this.#reads.delete(key);
      total -= bars;
    }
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
