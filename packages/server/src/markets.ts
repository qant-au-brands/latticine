import {mkdir, readdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {
  Calendar,
  exchangeFaults,
  type ExchangeSpec,
  instrumentFaults,
  type InstrumentSpec,
  parseExchange,
  parseInstrument,
} from '@latticine/core';

/**
 * Where an entry comes from: shipped with the app, a user copy of a shipped one (which wins
 * until it is reset), or made by the user.
 */
export type Source = 'shipped' | 'changed' | 'user';

export interface Entry<T> {
  spec: T;
  source: Source;
}

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export interface Settings {
  theme: Theme;
}

const DEFAULT_SETTINGS: Settings = {theme: 'system'};

export function settingsFaults(x: unknown): string[] {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return ['settings: not an object'];
  const faults: string[] = [];
  for (const k of Object.keys(x)) if (k !== 'theme') faults.push(`settings.${k}: is not a known field`);
  const theme = (x as Record<string, unknown>).theme;
  if (theme !== undefined && !THEMES.includes(theme as Theme)) faults.push(`settings.theme: must be one of ${THEMES.join(', ')}`);
  return faults;
}

interface Kind<T> {
  folder: string;
  idOf: (spec: T) => string;
  parse: (json: unknown) => T;
  faults: (json: unknown) => string[];
  check?: (spec: T) => void;
}

const EXCHANGES: Kind<ExchangeSpec> = {
  folder: 'exchanges',
  idOf: s => s.id,
  parse: parseExchange,
  faults: x => exchangeFaults(x),
  check: s => void new Calendar(s),
};

const INSTRUMENTS: Kind<InstrumentSpec> = {
  folder: 'instruments',
  idOf: s => s.symbol,
  parse: parseInstrument,
  faults: x => instrumentFaults(x),
};

/** A file name for an id: ids are checked by the schema, but a name is never trusted to be a path. */
function fileFor(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || id.includes('..')) throw new Error(`not a usable id: ${id}`);
  return `${id}.json`;
}

async function readFolder<T>(dir: string, kind: Kind<T>): Promise<T[]> {
  const names = await readdir(dir).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [] as string[];
    throw e;
  });
  const specs: T[] = [];
  for (const name of names.filter(n => n.endsWith('.json')).sort()) {
    const where = path.join(dir, name);
    let spec: T;
    try {
      spec = kind.parse(JSON.parse(await readFile(where, 'utf8')));
      kind.check?.(spec);
    } catch (error) {
      throw new Error(`${where}: ${(error as Error).message}`);
    }
    if (fileFor(kind.idOf(spec)) !== name) throw new Error(`${where}: the file must be named ${kind.idOf(spec)}.json`);
    specs.push(spec);
  }
  return specs;
}

/** Writes a file whole or not at all. */
async function writeAtomic(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, text, 'utf8');
  await rename(temporary, file);
}

/**
 * The exchanges and instruments: the shipped files under the app's folder, with the user's own
 * copies in `home` (by default ~/.latticine) laid over them by id. Saving writes a user copy;
 * resetting deletes it, so the shipped file shows again.
 */
export class Markets {
  readonly shippedRoot: string;
  readonly home: string;
  #exchanges: Entry<ExchangeSpec>[] = [];
  #instruments: Entry<InstrumentSpec>[] = [];
  #settings: Settings = DEFAULT_SETTINGS;

  constructor(shippedRoot: string, home: string) {
    this.shippedRoot = shippedRoot;
    this.home = home;
  }

  async load(): Promise<void> {
    this.#exchanges = await this.#merged(EXCHANGES);
    this.#instruments = await this.#merged(INSTRUMENTS);
    const text = await readFile(path.join(this.home, 'settings.json'), 'utf8').catch(() => null);
    if (text !== null) {
      const json = JSON.parse(text) as unknown;
      const faults = settingsFaults(json);
      if (faults.length) throw new Error(`${path.join(this.home, 'settings.json')}: ${faults.join('; ')}`);
      this.#settings = {...DEFAULT_SETTINGS, ...(json as Partial<Settings>)};
    }
  }

  async #merged<T>(kind: Kind<T>): Promise<Entry<T>[]> {
    const shipped = await readFolder(path.join(this.shippedRoot, kind.folder), kind);
    const user = await readFolder(path.join(this.home, kind.folder), kind);
    const entries = new Map<string, Entry<T>>(shipped.map(spec => [kind.idOf(spec), {spec, source: 'shipped'}]));
    for (const spec of user) {
      const id = kind.idOf(spec);
      entries.set(id, {spec, source: entries.has(id) ? 'changed' : 'user'});
    }
    return [...entries.values()].sort((a, b) => kind.idOf(a.spec).localeCompare(kind.idOf(b.spec)));
  }

  exchanges(): Entry<ExchangeSpec>[] {
    return this.#exchanges;
  }

  instruments(): Entry<InstrumentSpec>[] {
    return this.#instruments;
  }

  settings(): Settings {
    return this.#settings;
  }

  /** Saves a user copy. Returns the faults instead when the entry is not sound. */
  async putExchange(id: string, json: unknown): Promise<string[]> {
    return this.#put(EXCHANGES, id, json);
  }

  /** As putExchange, and the exchange the instrument names must be one that is here: nothing else would say so, and its files would fall back to another exchange without a word. */
  async putInstrument(id: string, json: unknown): Promise<string[]> {
    const faults = instrumentFaults(json);
    if (faults.length) return faults;
    const exchange = (json as {exchange: string}).exchange;
    const known = this.#exchanges.map(e => e.spec.id);
    if (!known.includes(exchange)) return [`instrument.exchange: there is no exchange ${exchange} (there are ${known.join(', ')})`];
    return this.#put(INSTRUMENTS, id, json);
  }

  /** Deletes the user copy: a changed shipped entry goes back to the shipped file, a user entry is gone. */
  async resetExchange(id: string): Promise<boolean> {
    return this.#reset(EXCHANGES, id);
  }

  async resetInstrument(id: string): Promise<boolean> {
    return this.#reset(INSTRUMENTS, id);
  }

  async putSettings(json: unknown): Promise<string[]> {
    const faults = settingsFaults(json);
    if (faults.length) return faults;
    const next = {...this.#settings, ...(json as Partial<Settings>)};
    await writeAtomic(path.join(this.home, 'settings.json'), `${JSON.stringify(next, null, 2)}\n`);
    this.#settings = next;
    return [];
  }

  async #put<T>(kind: Kind<T>, id: string, json: unknown): Promise<string[]> {
    const faults = kind.faults(json);
    if (faults.length) return faults;
    const spec = kind.parse(json);
    if (kind.idOf(spec) !== id) return [`the id in the address (${id}) and in the body (${kind.idOf(spec)}) differ`];
    try {
      kind.check?.(spec);
    } catch (error) {
      return [(error as Error).message];
    }
    await writeAtomic(path.join(this.home, kind.folder, fileFor(id)), `${JSON.stringify(spec, null, 2)}\n`);
    await this.#reload(kind);
    return [];
  }

  async #reset<T>(kind: Kind<T>, id: string): Promise<boolean> {
    const file = path.join(this.home, kind.folder, fileFor(id));
    const existed = await rm(file).then(
      () => true,
      (e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return false;
        throw e;
      },
    );
    await this.#reload(kind);
    return existed;
  }

  async #reload<T>(kind: Kind<T>): Promise<void> {
    if (kind === (EXCHANGES as unknown)) this.#exchanges = await this.#merged(EXCHANGES);
    else this.#instruments = await this.#merged(INSTRUMENTS);
  }
}
