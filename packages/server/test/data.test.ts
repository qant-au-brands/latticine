import {createHash} from 'node:crypto';
import {appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {type Bars, parseBarsCsv} from '@latticine/core';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {generateCsv} from '../../../scripts/generate-bars.ts';
import {DataStore, type DataStoreOptions, DEFAULT_RANGE_DAYS} from '../src/data.ts';
import {Markets} from '../src/markets.ts';
import {BarStore} from '../src/store.ts';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const fixtures = path.join(repo, 'fixtures/bars');
const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-data-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

let markets: Markets;
beforeAll(async () => {
  markets = new Markets(repo, path.join(temp, 'home'));
  await markets.load();
});

let folders = 0;
/** An empty folder of this test's own. */
const folder = (): string => {
  const dir = path.join(temp, `folder-${folders++}`);
  mkdirSync(dir);
  return dir;
};

/** The bars of `whole` whose times fall in [from, to]. */
function within(whole: Bars, from: number, to: number): Bars {
  const keep = whole.t.map(t => t >= from && t <= to);
  const pick = (a: number[]) => a.filter((_, i) => keep[i]);
  return {t: pick(whole.t), o: pick(whole.o), h: pick(whole.h), l: pick(whole.l), c: pick(whole.c), v: pick(whole.v)};
}

describe('reading a large file by range', () => {
  // With the limit set to 1,000 bars, the sample files count as large, so ranges read from
  // them can be checked against the whole file parsed at once. One store serves every test here.
  const storeDir = path.join(temp, 'store-fixtures');
  const store = (options: DataStoreOptions = {largeBars: 1000}) => new DataStore([fixtures], markets, storeDir, options);

  it.each(['AUDUSD-M1-2026-08-to-2026-10', 'XAUUSD-M5-2026-08-to-2026-10', 'AUDUSD-2026-03'])('gives exactly the bars of %s in the range', async id => {
    const data = store();
    await data.load();
    const info = data.dataset(id)!;
    const whole = parseBarsCsv(readFileSync(path.join(fixtures, info.file), 'utf8'));
    expect(info.large).toBe(true);
    expect(info.first).toBe(whole.report.first);
    expect(info.last).toBe(whole.report.last);
    expect(info.bars).toBe(whole.report.bars);

    const first = whole.bars.t[0]!;
    const last = whole.bars.t.at(-1)!;
    const spans: [number, number][] = [
      [first, last],
      [first - 86_400, first + 3_600], // starts before the file
      [last - 3_600, last + 86_400], // ends after it
      [first + 7_777, first + 7_777], // one instant
    ];
    // Spans that start and end at arbitrary points, from a fixed seed.
    let seed = 7;
    const next = () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647) * (last - first) + first;
    for (let k = 0; k < 12; k++) {
      const a = Math.round(next());
      const b = Math.round(next());
      spans.push([Math.min(a, b), Math.max(a, b)]);
    }
    for (const [from, to] of spans) {
      const read = await data.bars(id, {from, to});
      expect(read.bars, `${from} to ${to}`).toEqual(within(whole.bars, from, to));
      expect(read.report.bars).toBe(read.bars.t.length);
    }
    expect((await data.bars(id, {from: last + 1})).bars.t).toEqual([]);
    expect((await data.bars(id, {to: first - 1})).bars.t).toEqual([]);
    expect((await data.bars(id, {from: last - 600})).bars).toEqual(within(whole.bars, last - 600, Infinity));
  });

  it('reads the last few weeks when no range is given', async () => {
    const data = store();
    await data.load();
    const id = 'AUDUSD-M1-2026-08-to-2026-10';
    const whole = parseBarsCsv(readFileSync(path.join(fixtures, `${id}.csv`), 'utf8'));
    const last = whole.bars.t.at(-1)!;
    expect(data.rangeFor(id)).toEqual({from: last - DEFAULT_RANGE_DAYS * 86_400, to: last});
    expect((await data.bars(id)).bars).toEqual(within(whole.bars, last - DEFAULT_RANGE_DAYS * 86_400, last));
  });

  it('reads an ordinary file whole, whatever the range, with the report the importer gave', async () => {
    const data = store({});
    await data.load();
    const id = 'AUDUSD-M1-2026-08-to-2026-10';
    const whole = parseBarsCsv(readFileSync(path.join(fixtures, `${id}.csv`), 'utf8'));
    expect(data.dataset(id)!.large).toBe(false);
    expect(data.rangeFor(id, {from: 0, to: 1})).toEqual({});
    const read = {first: whole.report.first, last: whole.report.last, bars: 91_526, inRange: 91_526, cut: false, limit: 2_000_000};
    expect(await data.bars(id, {from: 0, to: 1})).toEqual({symbol: 'AUDUSD', bars: whole.bars, report: whole.report, read, hash: createHash('sha256').update(readFileSync(path.join(fixtures, `${id}.csv`))).digest('hex')});
    expect(whole.bars.t).toHaveLength(91_526);
  });

  it('reads one-second bars, and puts a file out of time order into order', async () => {
    const dir = folder();
    const rows = ['<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>'];
    const start = Date.UTC(2026, 8, 1, 0, 0, 0) / 1000;
    for (let s = 0; s < 30_000; s++) {
      const when = new Date((start + s) * 1000).toISOString();
      const p = (1 + (s % 97) / 10_000).toFixed(5);
      rows.push(['AUDUSD', when.slice(0, 10).replaceAll('-', ''), when.slice(11, 19).replaceAll(':', ''), p, p, p, p, '1'].join(','));
    }
    writeFileSync(path.join(dir, 'AUDUSD-S1.csv'), `${rows.join('\r\n')}\r\n`);
    const shuffled = [rows[0]!, ...rows.slice(10_001), ...rows.slice(1, 10_001)];
    writeFileSync(path.join(dir, 'AUDUSD-S1-shuffled.csv'), shuffled.join('\n'));

    const data = new DataStore([dir], markets, path.join(dir, 'store'), {largeBars: 1000});
    await data.load();
    const info = data.dataset('AUDUSD-S1')!;
    expect(info).toMatchObject({baseTimeframe: 'S1', large: true, first: start, last: start + 29_999, bars: 30_000});
    const read = await data.bars('AUDUSD-S1', {from: start + 12_345, to: start + 12_355});
    expect(read.bars.t).toEqual(Array.from({length: 11}, (_, k) => start + 12_345 + k));
    // The same bars with the first third moved to the end: counted as out of order, and read the same.
    expect(data.dataset('AUDUSD-S1-shuffled')).toMatchObject({first: start, last: start + 29_999, bars: 30_000});
    const sorted = await data.bars('AUDUSD-S1-shuffled', {from: start + 9_995, to: start + 10_005});
    expect(sorted.bars).toEqual((await data.bars('AUDUSD-S1', {from: start + 9_995, to: start + 10_005})).bars);
    expect(sorted.report.outOfOrder).toBe(1);
  });
});

describe('taking files into the store', () => {
  const file = (dir: string, name: string, bars: number, seed: number): string => {
    const at = path.join(dir, name);
    writeFileSync(at, generateCsv({bars, seed, symbol: name.split('-')[0]}).text);
    return at;
  };

  it('imports a file once: a second start, and a second look, read what is stored', async () => {
    const dir = folder();
    file(dir, 'GENA-M1.csv', 200, 1);
    file(dir, 'GENB-M1.txt', 300, 2);
    const imported: string[] = [];
    const start = () => new DataStore([dir], markets, path.join(dir, 'store'), {imported: name => imported.push(name)});
    const first = start();
    await first.load();
    expect(imported).toEqual(['GENA-M1.csv', 'GENB-M1.txt']);
    expect(first.datasets()).toMatchObject([{id: 'GENA-M1', symbol: 'GENA', file: 'GENA-M1.csv', bars: 200, baseTimeframe: 'M1', large: false}, {id: 'GENB-M1', symbol: 'GENB', bars: 300}]);
    await first.refresh();
    const second = start();
    await second.load();
    expect(imported).toHaveLength(2);
    expect(second.datasets()).toEqual(first.datasets());
    expect((await second.bars('GENB-M1')).bars.t).toHaveLength(300);
  });

  it('sees a changed file, a new one and one taken away at the next look', async () => {
    const dir = folder();
    const a = file(dir, 'GENA-M1.csv', 200, 1);
    const b = file(dir, 'GENB-M1.csv', 300, 2);
    const imported: string[] = [];
    const data = new DataStore([dir], markets, path.join(dir, 'store'), {imported: name => imported.push(name)});
    await data.load();
    const last = data.dataset('GENA-M1')!.last!;
    const next = new Date((last + 60) * 1000).toISOString();
    appendFileSync(a, `GENA,${next.slice(0, 10).replaceAll('-', '')},${next.slice(11, 19).replaceAll(':', '')},1,2,0.5,1.5,7\n`);
    file(dir, 'GENC-M1.csv', 50, 3);
    rmSync(b);
    // Until the folder is looked at again, the list is as it was.
    expect(data.datasets().map(d => [d.id, d.bars])).toEqual([['GENA-M1', 200], ['GENB-M1', 300]]);
    await data.refresh();
    expect(data.datasets().map(d => [d.id, d.bars])).toEqual([['GENA-M1', 201], ['GENC-M1', 50]]);
    expect(data.dataset('GENA-M1')!.last).toBe(last + 60);
    expect((await data.bars('GENA-M1')).bars.t.at(-1)).toBe(last + 60);
    expect(imported).toEqual(['GENA-M1.csv', 'GENB-M1.csv', 'GENA-M1.csv', 'GENC-M1.csv']);
    await expect(data.bars('GENB-M1')).rejects.toThrow('no dataset GENB-M1');
  });

  it('builds again what was deleted from the store while it runs, at the next look', async () => {
    // The store may be deleted at any time. A file the app already knew was taken as stored
    // without a look at the store, so its bars could not be read until a restart.
    const dir = folder();
    file(dir, 'GENA-M1.csv', 200, 1);
    file(dir, 'GENB-M1.csv', 300, 2);
    const storeDir = path.join(dir, 'store');
    const imported: string[] = [];
    const data = new DataStore([dir], markets, storeDir, {imported: name => imported.push(name)});
    await data.load();
    const before = data.datasets();

    // One data set taken out of the store: it alone is imported again.
    rmSync(new BarStore(storeDir).folder('GENB-M1'), {recursive: true});
    await data.refresh();
    expect(imported).toEqual(['GENA-M1.csv', 'GENB-M1.csv', 'GENB-M1.csv']);
    expect((await data.bars('GENB-M1')).bars.t).toHaveLength(300);

    // The whole store deleted: every file is imported again, and reads as before.
    rmSync(storeDir, {recursive: true});
    await data.refresh();
    expect(imported).toEqual(['GENA-M1.csv', 'GENB-M1.csv', 'GENB-M1.csv', 'GENA-M1.csv', 'GENB-M1.csv']);
    expect(data.datasets()).toEqual(before);
    expect((await data.bars('GENA-M1')).bars.t).toHaveLength(200);
    expect((await data.bars('GENB-M1')).bars.t).toHaveLength(300);

    // And a look with nothing deleted imports nothing.
    await data.refresh();
    expect(imported).toHaveLength(5);
  });

  it('imports a file over the size limit in the background, and says how far it has got', async () => {
    const dir = folder();
    // The small file is listed first, so the large one is queued last and is still importing when the look returns.
    file(dir, 'GENAAA-M1.csv', 10, 5);
    file(dir, 'GENBIG-M1.csv', 60_000, 4);
    const seen: number[] = [];
    const data = new DataStore([dir], markets, path.join(dir, 'store'), {backgroundBytes: 100_000, progress: (_name, done, total) => seen.push(done / total)});
    await data.load();
    // The small file is ready; the large one is listed as importing and cannot be read yet.
    expect(data.datasets().map(d => d.id)).toEqual(['GENAAA-M1']);
    expect(data.imports()).toMatchObject([{id: 'GENBIG-M1', file: 'GENBIG-M1.csv', state: 'importing'}]);
    expect(data.dataset('GENBIG-M1')).toBeUndefined();
    await expect(data.bars('GENBIG-M1')).rejects.toThrow(/^GENBIG-M1\.csv is being imported \(\d+%\)/);
    // Looking again while it runs does not start it again.
    await data.refresh();
    await data.idle();
    expect(data.imports()).toEqual([]);
    expect(data.dataset('GENBIG-M1')).toMatchObject({bars: 60_000, symbol: 'GENBIG'});
    expect((await data.bars('GENBIG-M1')).bars.t).toHaveLength(60_000);
    expect(seen.filter(part => part === 1)).toHaveLength(2);
  });

  it('leaves an import that is running to finish when its file changes under it, and takes the change in afterwards', async () => {
    const dir = folder();
    const big = file(dir, 'GENBIG-M1.csv', 300_000, 4);
    const imported: string[] = [];
    // The file gains a row, and the folder is looked at again, when the first block of the first import has been read.
    let during: Promise<void> | null = null;
    const data: DataStore = new DataStore([dir], markets, path.join(dir, 'store'), {
      backgroundBytes: 100_000,
      imported: name => imported.push(name),
      progress: () => {
        if (during) return;
        appendFileSync(big, 'GENBIG,20300101,00:01,1,2,0.5,1.5,7\n');
        during = data.refresh();
      },
    });
    await data.load();
    await data.idle();
    await during;
    // Looking again while the import ran did not start another.
    expect(imported).toEqual(['GENBIG-M1.csv']);
    // The next look sees that the file is not the size it was when that import began, and imports it again.
    await data.refresh();
    await data.idle();
    expect(imported).toEqual(['GENBIG-M1.csv', 'GENBIG-M1.csv']);
    await data.refresh();
    expect(data.dataset('GENBIG-M1')).toMatchObject({bars: 300_001, last: Date.parse('2030-01-01T00:01:00Z') / 1000});
  });

  it('lists a file it cannot import with the reason, and tries again only when the file changes', async () => {
    const dir = folder();
    const bad = path.join(dir, 'NOTBARS.csv');
    writeFileSync(bad, 'these are not bars\n');
    file(dir, 'GENA-M1.csv', 20, 1);
    const results: string[] = [];
    const data = new DataStore([dir], markets, path.join(dir, 'store'), {imported: (name, result) => results.push(`${name}: ${result instanceof Error ? 'failed' : 'stored'}`)});
    await data.load();
    expect(data.datasets().map(d => d.id)).toEqual(['GENA-M1']);
    expect(data.imports()).toEqual([{id: 'NOTBARS', file: 'NOTBARS.csv', bytes: 19, state: 'failed', reason: 'no date column in header: these are not bars'}]);
    expect(data.absent('NOTBARS')).toBe('NOTBARS.csv could not be imported: no date column in header: these are not bars');
    expect(data.absent('NOWHERE')).toBe('no dataset NOWHERE');
    await data.refresh();
    expect(results).toEqual(['GENA-M1.csv: stored', 'NOTBARS.csv: failed']);
    writeFileSync(bad, generateCsv({bars: 5, seed: 9, symbol: 'GENFIX'}).text);
    await data.refresh();
    expect(results).toEqual(['GENA-M1.csv: stored', 'NOTBARS.csv: failed', 'NOTBARS.csv: stored']);
    expect(data.imports()).toEqual([]);
    expect(data.dataset('NOTBARS')).toMatchObject({symbol: 'GENFIX', bars: 5});
  });

  it('takes the first of two files of one name in two folders', async () => {
    const one = folder();
    const two = folder();
    file(one, 'GENA-M1.csv', 20, 1);
    file(two, 'GENA-M1.csv', 30, 2);
    file(two, 'GENB-M1.csv', 40, 3);
    const data = new DataStore([one, two], markets, path.join(one, 'store'));
    await data.load();
    expect(data.datasets().map(d => [d.id, d.bars])).toEqual([['GENA-M1', 20], ['GENB-M1', 40]]);
  });
});
