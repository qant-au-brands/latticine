import {open, readdir, readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {Calendar, type CalendarSpec, defaultCalendarFor, type ParsedFile, parseBarsCsv} from '@latticine/core';

export interface DatasetInfo {
  id: string;
  symbol: string;
  file: string;
  bytes: number;
  defaultCalendar: string;
}

/** Reads the bar files in the data folders and the calendar files, and keeps parsed files in memory. */
export class DataStore {
  readonly #dataDirs: string[];
  readonly #calendarDir: string;
  readonly #parsed = new Map<string, Promise<ParsedFile>>();
  #calendars: CalendarSpec[] = [];
  #datasets = new Map<string, DatasetInfo & {path: string}>();

  constructor(dataDirs: string[], calendarDir: string) {
    this.#dataDirs = dataDirs;
    this.#calendarDir = calendarDir;
  }

  async load(): Promise<void> {
    const specs: CalendarSpec[] = [];
    for (const name of (await readdir(this.#calendarDir)).filter(n => n.endsWith('.json')).sort()) {
      const spec = JSON.parse(await readFile(path.join(this.#calendarDir, name), 'utf8')) as CalendarSpec;
      new Calendar(spec); // fails early on a bad file
      specs.push(spec);
    }
    this.#calendars = specs;

    const datasets = new Map<string, DatasetInfo & {path: string}>();
    for (const dir of this.#dataDirs) {
      for (const name of (await readdir(dir)).filter(n => /\.(csv|txt)$/i.test(n)).sort()) {
        const file = path.join(dir, name);
        const id = name.replace(/\.(csv|txt)$/i, '');
        if (datasets.has(id)) continue;
        const symbol = await readSymbol(file);
        datasets.set(id, {
          id,
          symbol: symbol || id,
          file: name,
          bytes: (await stat(file)).size,
          defaultCalendar: defaultCalendarFor(symbol || id, specs),
          path: file,
        });
      }
    }
    this.#datasets = datasets;
  }

  datasets(): DatasetInfo[] {
    return [...this.#datasets.values()].map(({path: _path, ...info}) => info);
  }

  calendars(): CalendarSpec[] {
    return this.#calendars;
  }

  calendar(id: string): Calendar | undefined {
    const spec = this.#calendars.find(s => s.id === id);
    return spec && new Calendar(spec);
  }

  dataset(id: string): DatasetInfo | undefined {
    return this.#datasets.get(id);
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

/** The symbol from the first data row, read without loading the whole file. */
async function readSymbol(file: string): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(4096);
    const {bytesRead} = await handle.read(buffer, 0, buffer.length, 0);
    const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
    const header = (lines[0] ?? '').toLowerCase();
    if (!/ticker|symbol/.test(header)) return '';
    const column = header.split(',').findIndex(h => /ticker|symbol/.test(h));
    return (lines[1] ?? '').split(',')[column]?.trim() ?? '';
  } finally {
    await handle.close();
  }
}
