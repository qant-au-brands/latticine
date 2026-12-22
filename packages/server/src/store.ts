import {createHash, randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {access, type FileHandle, mkdir, open, readdir, readFile, rename, rm, stat, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {type Bars, BarReader, emptyBars, type ImportReport, inferTimeframe, type Timeframe} from '@latticine/core';

/** The layout this code writes and reads. A data set stored under another number is imported again. */
export const STORE_FORMAT = 1;
const COLUMNS = ['t', 'o', 'h', 'l', 'c', 'v'] as const;
/** A source file is read in blocks of about this many bytes, so an import lets other work in between blocks. */
const BLOCK_BYTES = 1 << 21;
/** One read from a file is at most this many bytes. */
const READ_BYTES = 1 << 30;
const WORKING = '.importing-';

/** A span of UTC seconds, both ends included. A missing end is open. */
export interface Range {
  from?: number;
  to?: number;
}

/** What the store knows about a data set: where it came from and what the importer found. */
export interface Manifest {
  format: number;
  /** The byte order of the column files, which is the byte order of the machine that wrote them. */
  endian: 'LE' | 'BE';
  /** The source file as it was when it was imported. `modified` is in milliseconds. */
  source: {path: string; bytes: number; modified: number; sha256: string};
  symbol: string;
  timeframe: Timeframe;
  bars: number;
  /** The first and last bar, UTC seconds. */
  first: number | null;
  last: number | null;
  report: ImportReport;
  /** When the import finished, as an ISO time. */
  imported: string;
}

/**
 * The binary store: what import writes and analysis reads. Each data set is a folder of six
 * column files, `t o h l c v`, one 8-byte float for each bar in time order, and a
 * `manifest.json`. A source file goes through the importer once, a block at a time, so its
 * size is limited by the disk and not by memory; a range of bars is then found by a binary
 * search on the time column and read with one read for each column.
 *
 * The store holds nothing that the source files do not: it can be deleted at any time and is
 * built again from them.
 */
export class BarStore {
  readonly root: string;
  readonly #writing = new Map<string, Promise<unknown>>();
  readonly #reading = new Map<string, Set<Promise<unknown>>>();

  constructor(root: string) {
    this.root = root;
  }

  /** The folder of a data set. The few characters of a hash keep apart two ids that differ only by case. */
  folder(id: string): string {
    const name = id.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\./, '_');
    return path.join(this.root, `${name}-${createHash('sha256').update(id).digest('hex').slice(0, 8)}`);
  }

  /**
   * Removes what an import that never finished left behind. Call it at start-up. The working
   * folder of an import that another process is still running is left alone.
   */
  async clean(): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch {
      return;
    }
    for (const name of names) {
      const pid = /^\.importing-(\d+)-/.exec(name)?.[1];
      if (pid === undefined || (Number(pid) !== process.pid && running(Number(pid)))) continue;
      await rm(path.join(this.root, name), {recursive: true, force: true});
    }
  }

  /** What is stored for a data set, or null when nothing usable is. */
  async manifest(id: string): Promise<Manifest | null> {
    try {
      const manifest = JSON.parse(await readFile(path.join(this.folder(id), 'manifest.json'), 'utf8')) as Manifest;
      return manifest.format === STORE_FORMAT && manifest.endian === os.endianness() ? manifest : null;
    } catch {
      return null;
    }
  }

  /** Whether the store still holds a data set. The store may be deleted while the app runs. */
  async has(id: string): Promise<boolean> {
    try {
      await access(path.join(this.folder(id), 'manifest.json'));
      return true;
    } catch {
      return false;
    }
  }

  /** What is stored for a data set, when it was imported from this file as it is now (the same path, size and time changed), else null. */
  async current(id: string, file: string, bytes: number, modified: number): Promise<Manifest | null> {
    const manifest = await this.manifest(id);
    if (!manifest) return null;
    const {source} = manifest;
    return source.path === file && source.bytes === bytes && source.modified === modified ? manifest : null;
  }

  /**
   * Imports a source file as the data set `id`, in place of whatever was stored for it.
   * `progress` is told the bytes read so far and the size of the file. Imports of one data set
   * run one after another.
   */
  import(id: string, file: string, progress?: (done: number, total: number) => void): Promise<Manifest> {
    const before = this.#writing.get(id) ?? Promise.resolve();
    const run = before.then(
      () => this.#import(id, file, progress),
      () => this.#import(id, file, progress),
    );
    this.#writing.set(id, run);
    const done = (): void => {
      if (this.#writing.get(id) === run) this.#writing.delete(id);
    };
    run.then(done, done);
    return run;
  }

  async #import(id: string, file: string, progress?: (done: number, total: number) => void): Promise<Manifest> {
    const {size, mtimeMs} = await stat(file);
    await mkdir(this.root, {recursive: true});
    const working = path.join(this.root, `${WORKING}${process.pid}-${randomBytes(6).toString('hex')}`);
    await mkdir(working);
    try {
      const reader = new BarReader();
      const hash = createHash('sha256');
      const handles = await Promise.all(COLUMNS.map(c => open(path.join(working, `${c}.f64`), 'w')));
      try {
        const write = async (bars: Bars): Promise<void> => {
          if (bars.t.length === 0) return;
          await Promise.all(COLUMNS.map((c, i) => handles[i]!.write(bytesOf(new Float64Array(bars[c])))));
        };
        // The start of a line whose end is in the next block.
        let pending: Buffer = Buffer.alloc(0);
        let done = 0;
        let pushed = false;
        for await (const chunk of createReadStream(file, {highWaterMark: BLOCK_BYTES}) as AsyncIterable<Buffer>) {
          hash.update(chunk);
          done += chunk.length;
          const end = chunk.lastIndexOf(10);
          if (end === -1) {
            pending = Buffer.concat([pending, chunk]);
          } else {
            // Joined as bytes and then read as text, so a character cut in two by the block edge is whole again.
            await write(reader.push(Buffer.concat([pending, chunk.subarray(0, end + 1)]).toString('utf8')));
            pushed = true;
            pending = Buffer.from(chunk.subarray(end + 1));
          }
          progress?.(done, size);
        }
        if (pending.length > 0 || !pushed) await write(reader.push(pending.toString('utf8')));
      } finally {
        await Promise.all(handles.map(handle => handle.close()));
      }
      if (reader.report.outOfOrder > 0) await reorder(working, reader);

      const {report} = reader;
      const manifest: Manifest = {
        format: STORE_FORMAT,
        endian: os.endianness(),
        source: {path: file, bytes: size, modified: mtimeMs, sha256: hash.digest('hex')},
        symbol: reader.symbol,
        timeframe: inferTimeframe(Array.from(await head(path.join(working, 't.f64'), 4096))),
        bars: report.bars,
        first: report.first,
        last: report.last,
        report,
        imported: new Date().toISOString(),
      };
      await writeFile(path.join(working, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

      // The manifest is written last and the folder moved into place whole, so a data set is never seen half written.
      const target = this.folder(id);
      await Promise.allSettled([...(this.#reading.get(id) ?? [])]);
      await rm(target, {recursive: true, force: true});
      try {
        await rename(working, target);
      } catch (error) {
        // Another process can have imported the same file in the meantime; its copy is as good.
        const other = await this.manifest(id);
        if (other?.source.sha256 !== manifest.source.sha256) throw error;
        return other;
      }
      return manifest;
    } finally {
      await rm(working, {recursive: true, force: true});
    }
  }

  /**
   * The bars of a data set from `range.from` to `range.to`, both ends included, in time order.
   * A read waits for an import of the same data set to finish, and an import waits for the reads
   * already running before it puts the new columns in place.
   */
  async read(id: string, range: Range = {}): Promise<Bars> {
    return (await this.latest(id, range, Infinity)).bars;
  }

  /**
   * The bars of a range, and how many bars the range holds. When it holds more than `limit`,
   * the latest `limit` of them are given: the ones up to its To end.
   */
  async latest(id: string, range: Range, limit: number): Promise<{bars: Bars; inRange: number}> {
    for (let writing = this.#writing.get(id); writing; writing = this.#writing.get(id)) await writing.catch(() => undefined);
    const reading = this.#read(id, range, limit);
    const set = this.#reading.get(id) ?? new Set();
    this.#reading.set(id, set);
    set.add(reading);
    const done = (): void => {
      set.delete(reading);
      if (set.size === 0 && this.#reading.get(id) === set) this.#reading.delete(id);
    };
    reading.then(done, done);
    return reading;
  }

  async #read(id: string, range: Range, limit: number): Promise<{bars: Bars; inRange: number}> {
    const folder = this.folder(id);
    const times = await open(path.join(folder, 't.f64'), 'r');
    try {
      const count = Math.floor((await times.stat()).size / 8);
      const start = range.from === undefined ? 0 : await firstNotBelow(times, count, range.from, false);
      const to = range.to === undefined ? count : await firstNotBelow(times, count, range.to, true);
      const bars = emptyBars();
      if (to <= start) return {bars, inRange: 0};
      const from = Math.max(start, to - limit);
      for (const c of COLUMNS) {
        const handle = c === 't' ? times : await open(path.join(folder, `${c}.f64`), 'r');
        try {
          bars[c] = listOf(await floats(handle, from, to - from));
        } finally {
          if (handle !== times) await handle.close();
        }
      }
      return {bars, inRange: to - start};
    } finally {
      await times.close();
    }
  }
}

/** Whether a process with this id is running. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Not ours to signal, which still means it is there.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The values as a plain list. A loop, because the built-in conversions are several times slower on millions of values. */
function listOf(values: Float64Array): number[] {
  const list: number[] = [];
  for (let i = 0; i < values.length; i++) list.push(values[i]!);
  return list;
}

function bytesOf(values: Float64Array): Buffer {
  return Buffer.from(values.buffer, values.byteOffset, values.byteLength);
}

/** `count` values from a column file, starting at the value numbered `from`. */
async function floats(handle: FileHandle, from: number, count: number): Promise<Float64Array> {
  const values = new Float64Array(count);
  const bytes = bytesOf(values);
  for (let done = 0; done < bytes.length; ) {
    const {bytesRead} = await handle.read(bytes, done, Math.min(READ_BYTES, bytes.length - done), from * 8 + done);
    if (bytesRead === 0) throw new Error('a column file in the store is shorter than its time column; delete the store folder and it is built again');
    done += bytesRead;
  }
  return values;
}

/** The first `count` values of a column file, or all of them when it holds fewer. */
async function head(file: string, count: number): Promise<Float64Array> {
  const handle = await open(file, 'r');
  try {
    return await floats(handle, 0, Math.min(count, Math.floor((await handle.stat()).size / 8)));
  } finally {
    await handle.close();
  }
}

/**
 * The number of the first value in a time column that is not below `time` (or, with `above`,
 * the first that is above it), by binary search: `count` when there is none.
 */
async function firstNotBelow(times: FileHandle, count: number, time: number, above: boolean): Promise<number> {
  const one = new Float64Array(1);
  const bytes = bytesOf(one);
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    await times.read(bytes, 0, 8, mid * 8);
    if (above ? one[0]! <= time : one[0]! < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Puts the columns of a file that was not in time order into order, and drops the later bars of any time seen twice. */
async function reorder(folder: string, reader: BarReader): Promise<void> {
  const order = reader.order(await head(path.join(folder, 't.f64'), Infinity));
  for (const c of COLUMNS) {
    const file = path.join(folder, `${c}.f64`);
    const values = await head(file, Infinity);
    const sorted = new Float64Array(order.length);
    for (let i = 0; i < order.length; i++) sorted[i] = values[order[i]!]!;
    await writeFile(file, bytesOf(sorted));
  }
}
