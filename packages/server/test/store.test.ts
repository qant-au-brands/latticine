import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterAll, describe, expect, it} from 'vitest';
import {type Bars, parseBarsCsv} from '@latticine/core';
import {generateCsv, HEADER} from '../../../scripts/generate-bars.ts';
import {BarStore, STORE_FORMAT} from '../src/store.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'latticine-store-'));
afterAll(() => rmSync(dir, {recursive: true, force: true}));

let files = 0;
/** A source file holding `text`, and a store of its own to import it into. */
const source = (text: string): {file: string; store: BarStore} => {
  const folder = path.join(dir, `case-${files++}`);
  mkdirSync(folder);
  const file = path.join(folder, 'bars.csv');
  writeFileSync(file, text);
  return {file, store: new BarStore(path.join(folder, 'store'))};
};

const within = (bars: Bars, from: number, to: number): Bars => {
  const out: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  bars.t.forEach((t, i) => {
    if (t < from || t > to) return;
    for (const key of ['t', 'o', 'h', 'l', 'c', 'v'] as const) out[key].push(bars[key][i]!);
  });
  return out;
};

const minute = (n: number, volume = n): string =>
  `X,20260302,${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')},1.5,2.25,0.5,1.75,${volume}`;

describe('importing into the store', () => {
  // About 6 MB, so the source is read in several blocks, and a refused row of every kind is in it.
  const large = generateCsv({bars: 100_000, timeframe: 'S1', seed: 4, faults: true}).text;
  const cases: [string, string][] = [
    ['a generated file read in several blocks, with every kind of refused row', large],
    ['a file out of time order with times seen twice', `${[HEADER, ...[5, 6, 7, 1, 2, 3, 6, 7, 8, 8].map((n, i) => minute(n, i))].join('\n')}\n`],
    ['two-character line endings and no line ending at the end', [HEADER, minute(1), minute(2), '', minute(3)].join('\r\n')],
    ['a header and nothing else', HEADER],
  ];

  it.each(cases)('stores the bars and the report the importer gives: %s', async (_name, text) => {
    const {file, store} = source(text);
    const whole = parseBarsCsv(text);
    const manifest = await store.import('bars', file);
    expect(manifest.report).toEqual(whole.report);
    expect(manifest).toMatchObject({format: STORE_FORMAT, symbol: whole.symbol, bars: whole.bars.t.length, first: whole.report.first, last: whole.report.last});
    expect(await store.read('bars')).toEqual(whole.bars);
    expect(await store.manifest('bars')).toEqual(manifest);
  });

  it('records where the bars came from: the file, its size, when it was changed and its SHA-256', async () => {
    const {file, store} = source(large);
    utimesSync(file, new Date('2026-03-02T10:00:00Z'), new Date('2026-03-02T10:00:00Z'));
    const {source: from, timeframe} = await store.import('bars', file);
    expect(from).toEqual({
      path: file,
      bytes: Buffer.byteLength(large),
      modified: Date.parse('2026-03-02T10:00:00Z'),
      sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
    });
    expect(timeframe).toBe('S1');
  });

  it('tells how far it has got, ending at the size of the file', async () => {
    const {file, store} = source(large);
    const seen: number[] = [];
    await store.import('bars', file, (done, total) => {
      expect(total).toBe(Buffer.byteLength(large));
      seen.push(done);
    });
    expect(seen.length).toBeGreaterThan(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(Buffer.byteLength(large));
  });

  it('refuses a file with no header, and leaves nothing behind', async () => {
    const {file, store} = source('');
    await expect(store.import('bars', file)).rejects.toThrow('no date column in header');
    expect(await store.manifest('bars')).toBeNull();
    expect(readFileSync(file, 'utf8')).toBe('');
    expect(existsSync(store.folder('bars'))).toBe(false);
  });

  it('puts a second import in place of the first', async () => {
    const {file, store} = source(`${[HEADER, minute(1), minute(2), minute(3)].join('\n')}\n`);
    await store.import('bars', file);
    writeFileSync(file, `${[HEADER, minute(10), minute(11)].join('\n')}\n`);
    const [manifest, during] = await Promise.all([store.import('bars', file), store.read('bars')]);
    expect(manifest.bars).toBe(2);
    // A read asked for while the import runs waits for it.
    expect(during.t).toHaveLength(2);
    expect((await store.read('bars')).t.map(t => new Date(t * 1000).toISOString().slice(11, 16))).toEqual(['00:10', '00:11']);
  });

  it('keeps two data sets whose ids differ only by case apart', async () => {
    const {file, store} = source(`${[HEADER, minute(1)].join('\n')}\n`);
    await store.import('Bars', file);
    writeFileSync(file, `${[HEADER, minute(1), minute(2)].join('\n')}\n`);
    await store.import('bars', file);
    expect((await store.read('Bars')).t).toHaveLength(1);
    expect((await store.read('bars')).t).toHaveLength(2);
  });
});

describe('reading a range from the store', () => {
  const text = generateCsv({bars: 5000, timeframe: 'M1', seed: 9}).text;
  const whole = parseBarsCsv(text).bars;
  const ready = (async () => {
    const {file, store} = source(text);
    await store.import('bars', file);
    return store;
  })();
  const first = whole.t[0]!;
  const last = whole.t.at(-1)!;

  it.each([
    ['a span inside the file, ending on bars', whole.t[1200]!, whole.t[3400]!],
    ['a span whose ends fall between bars', whole.t[1200]! + 7, whole.t[3400]! - 7],
    ['one bar', whole.t[77]!, whole.t[77]!],
    ['a span that starts before the first bar', first - 86_400, whole.t[10]!],
    ['a span that ends after the last bar', whole.t[4990]!, last + 86_400],
    ['a span before the file', first - 7200, first - 60],
    ['a span after the file', last + 60, last + 7200],
    ['a span turned round', whole.t[3400]!, whole.t[1200]!],
  ])('gives the bars of the whole read that fall in it, both ends included: %s', async (_name, from, to) => {
    expect(await (await ready).read('bars', {from, to})).toEqual(within(whole, from, to));
  });

  it('reads to the end with only a start, and from the start with only an end', async () => {
    const store = await ready;
    expect(await store.read('bars', {from: whole.t[4000]!})).toEqual(within(whole, whole.t[4000]!, Infinity));
    expect(await store.read('bars', {to: whole.t[4000]!})).toEqual(within(whole, -Infinity, whole.t[4000]!));
  });

  it('holds every value exactly', async () => {
    const {file, store} = source(`${HEADER}\nX,20260302,00:00,0.1,123456789.123456789,1e-9,0.30000000000000004,-2.5\n`);
    await store.import('bars', file);
    expect(await store.read('bars')).toMatchObject({o: [0.1], h: [123456789.123456789], l: [1e-9], c: [0.30000000000000004], v: [-2.5]});
  });
});

describe('what an unfinished import leaves', () => {
  it('is cleared at start-up, unless another process is still writing it', async () => {
    const {file, store} = source(`${[HEADER, minute(1)].join('\n')}\n`);
    await store.import('bars', file);
    // No process has an id this large, and the process that started this one is still running.
    const dead = path.join(store.root, '.importing-2147483646-abc');
    const own = path.join(store.root, `.importing-${process.pid}-abc`);
    const live = path.join(store.root, `.importing-${process.ppid}-abc`);
    const other = path.join(store.root, 'not-ours');
    for (const folder of [dead, own, live, other]) mkdirSync(folder);
    await store.clean();
    expect([dead, own, live, other].map(folder => existsSync(folder))).toEqual([false, false, true, true]);
    expect((await store.read('bars')).t).toHaveLength(1);
  });

  it('does nothing when there is no store yet', async () => {
    await expect(new BarStore(path.join(dir, 'never-made')).clean()).resolves.toBeUndefined();
  });

  it('counts a data set without its manifest, or written in another layout, as not imported', async () => {
    const {file, store} = source(`${[HEADER, minute(1)].join('\n')}\n`);
    await store.import('bars', file);
    const manifest = path.join(store.folder('bars'), 'manifest.json');
    writeFileSync(manifest, JSON.stringify({...JSON.parse(readFileSync(manifest, 'utf8')), format: STORE_FORMAT + 1}));
    expect(await store.manifest('bars')).toBeNull();
    rmSync(manifest);
    expect(await store.manifest('bars')).toBeNull();
    expect((await store.import('bars', file)).bars).toBe(1);
    expect((await store.manifest('bars'))?.bars).toBe(1);
  });
});
