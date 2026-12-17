import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {type Bars, parseBarsCsv} from '@latticine/core';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {DataStore, DEFAULT_RANGE_DAYS} from '../src/data.ts';
import {Markets} from '../src/markets.ts';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const fixtures = path.join(repo, 'fixtures/bars');
const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-data-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

let markets: Markets;
beforeAll(async () => {
  markets = new Markets(repo, path.join(temp, 'home'));
  await markets.load();
});

/** The bars of `whole` whose times fall in [from, to]. */
function within(whole: Bars, from: number, to: number): Bars {
  const keep = whole.t.map(t => t >= from && t <= to);
  const pick = (a: number[]) => a.filter((_, i) => keep[i]);
  return {t: pick(whole.t), o: pick(whole.o), h: pick(whole.h), l: pick(whole.l), c: pick(whole.c), v: pick(whole.v)};
}

describe('reading a large file by range', () => {
  // With the limit set to 1,000 bars, the sample files count as large, so ranges read from
  // them can be checked against the whole file parsed at once.
  const store = () => new DataStore([fixtures], markets, {largeBars: 1000});

  it.each(['AUDUSD-M1-2026-08-to-2026-10', 'XAUUSD-M5-2026-08-to-2026-10', 'AUDUSD-2026-03'])('gives exactly the bars of %s in the range', async id => {
    const data = store();
    await data.load();
    const info = data.dataset(id)!;
    const whole = parseBarsCsv(readFileSync(path.join(fixtures, info.file), 'utf8'));
    expect(info.large).toBe(true);
    expect(info.first).toBe(whole.report.first);
    expect(info.last).toBe(whole.report.last);
    expect(Math.abs(info.estimatedBars / whole.report.rows - 1)).toBeLessThan(0.02);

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

    // An hour in the middle reads at most two index steps of rows, not the file.
    const before = data.bytesRead;
    const middle = whole.bars.t[Math.floor(whole.bars.t.length / 2)]!;
    await data.bars(id, {from: middle, to: middle + 3_600});
    expect(data.bytesRead - before).toBeLessThanOrEqual(2 * 4096 * (info.bytes / whole.report.rows));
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

  it('reads an ordinary file whole, whatever the range', async () => {
    const data = new DataStore([fixtures], markets);
    await data.load();
    const id = 'AUDUSD-M1-2026-08-to-2026-10';
    expect(data.dataset(id)!.large).toBe(false);
    expect(data.rangeFor(id, {from: 0, to: 1})).toEqual({});
    expect((await data.bars(id, {from: 0, to: 1})).bars.t).toHaveLength(91_526);
  });

  it('reads one-second bars, and refuses a file out of time order', async () => {
    const dir = path.join(temp, 'seconds');
    const rows = ['<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>'];
    const start = Date.UTC(2026, 8, 1, 0, 0, 0) / 1000;
    for (let s = 0; s < 30_000; s++) {
      const when = new Date((start + s) * 1000).toISOString();
      const p = (1 + (s % 97) / 10_000).toFixed(5);
      rows.push(['AUDUSD', when.slice(0, 10).replaceAll('-', ''), when.slice(11, 19).replaceAll(':', ''), p, p, p, p, '1'].join(','));
    }
    mkdirSync(dir, {recursive: true});
    writeFileSync(path.join(dir, 'AUDUSD-S1.csv'), `${rows.join('\r\n')}\r\n`);
    const shuffled = [rows[0]!, ...rows.slice(10_001), ...rows.slice(1, 10_001)];
    writeFileSync(path.join(dir, 'AUDUSD-S1-shuffled.csv'), shuffled.join('\n'));

    const data = new DataStore([dir], markets, {largeBars: 1000});
    await data.load();
    const info = data.dataset('AUDUSD-S1')!;
    expect(info).toMatchObject({baseTimeframe: 'S1', large: true, first: start, last: start + 29_999});
    const read = await data.bars('AUDUSD-S1', {from: start + 12_345, to: start + 12_355});
    expect(read.bars.t).toEqual(Array.from({length: 11}, (_, k) => start + 12_345 + k));
    await expect(data.bars('AUDUSD-S1-shuffled', {from: start, to: start + 10})).rejects.toThrow('not in time order');
  });
});
