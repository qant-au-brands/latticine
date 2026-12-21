import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {DataStore} from '../src/data.ts';
import {Markets} from '../src/markets.ts';
import {type BarPathResult, type CoverageResult, pathLevels, runBarPath, runCoverage} from '../src/path.ts';
import {request, send, startServer} from './server.ts';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const fixtures = path.join(repo, 'fixtures/bars');
const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-path-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

let markets: Markets;
let store: DataStore;
beforeAll(async () => {
  markets = new Markets(repo, path.join(temp, 'home'));
  await markets.load();
  store = new DataStore([fixtures], markets, path.join(temp, 'store'));
  await store.load();
});

const ok = <T>(r: T | {error: string}): T => {
  if (r && typeof r === 'object' && 'error' in r) throw new Error(r.error);
  return r as T;
};
const utc = (text: string) => Date.parse(`${text}Z`) / 1000;

describe('the levels of shorter bars for a chart', () => {
  it('takes every file of the symbol with shorter bars that has bars in the span', async () => {
    const h1 = store.dataset('XAUUSD-H1-2025-11-to-2026-10')!;
    const march = await pathLevels(store, h1, 'H1', utc('2026-03-02T15:00:00'), utc('2026-03-02T16:00:00'));
    expect(march.map(l => [l.timeframe, l.source, l.bars.t.length])).toEqual([['M1', 'XAUUSD-2026-03.csv', 60]]);
    const september = await pathLevels(store, h1, 'H1', utc('2026-09-01T15:00:00'), utc('2026-09-01T16:00:00'));
    expect(september.map(l => [l.timeframe, l.bars.t.length])).toEqual([
      ['M30', 2],
      ['M15', 4],
      ['M5', 12],
      ['M1', 60],
    ]);
    // Never the chart's own timeframe or a longer one, and never another symbol.
    expect(september.every(l => l.source.startsWith('XAUUSD'))).toBe(true);
  });

  it("uses the chart's own file when its bars are shorter than the chart's", async () => {
    const m1 = store.dataset('AUDUSD-M1-2026-08-to-2026-10')!;
    const levels = await pathLevels(store, m1, 'M5', utc('2026-09-01T15:00:00'), utc('2026-09-01T15:05:00'));
    expect(levels.map(l => [l.timeframe, l.source, l.bars.t.length])).toEqual([['M1', 'AUDUSD-M1-2026-08-to-2026-10.csv', 5]]);
  });
});

describe('the path of one bar', () => {
  it('reads an AUDUSD M5 bar through its five minutes', async () => {
    const r = ok<BarPathResult>(await runBarPath(store, markets, {dataset: 'AUDUSD-M1-2026-08-to-2026-10', timeframe: 'M5', t: utc('2026-09-01T15:00:00')}));
    expect(r).toMatchObject({symbol: 'AUDUSD', calendar: 'fx-new-york', timezone: 'America/New_York', rule: 'shortest', tickSize: 0.00001, digits: 5});
    expect(r.bar.close - r.bar.t).toBe(300);
    const m1 = r.levels[0]!.bars;
    expect(r.levels.map(l => [l.timeframe, l.bars.t.length])).toEqual([['M1', 5]]);
    expect(r.bar).toMatchObject({o: m1.o[0], c: m1.c[4], h: Math.max(...m1.h), l: Math.min(...m1.l)});
    expect(r.path).toMatchObject({class: 'data', finest: 'M1', highFirstFrom: 'data'});
    expect(r.path.levels).toEqual([{timeframe: 'M1', source: 'AUDUSD-M1-2026-08-to-2026-10.csv', bars: 5, covered: 0, missing: 0}]);
    expect(r.path.waypoints).toHaveLength(20);
    expect(r.path.waypoints[0]).toMatchObject({t: r.bar.t, price: r.bar.o, kind: 'open'});
    expect(r.path.waypoints.at(-1)).toMatchObject({t: r.bar.close, price: r.bar.c, kind: 'close'});
  });

  it('falls to the rule where no shorter bars cover the bar, and takes the rule asked for', async () => {
    const t = utc('2025-11-03T15:00:00'); // before any XAUUSD minute file
    const shortest = ok<BarPathResult>(await runBarPath(store, markets, {dataset: 'XAUUSD-H1-2025-11-to-2026-10', timeframe: 'H1', t}));
    expect(shortest.path).toMatchObject({class: 'rule', finest: 'H1', ruled: 1, levels: []});
    expect(shortest.levels).toEqual([]);
    for (const [rule, first] of [['highFirst', 'high'], ['lowFirst', 'low']] as const) {
      const r = ok<BarPathResult>(await runBarPath(store, markets, {dataset: 'XAUUSD-H1-2025-11-to-2026-10', timeframe: 'H1', t, rule}));
      expect(r.path.waypoints[1]!.kind, rule).toBe(first);
    }
  });

  it('says what is wrong with a request', async () => {
    const base = {dataset: 'AUDUSD-M5-2026-08-to-2026-10', timeframe: 'M5' as const, t: utc('2026-09-01T15:00:00')};
    expect(await runBarPath(store, markets, {...base, dataset: 'nope'})).toEqual({error: 'no dataset nope'});
    expect(await runBarPath(store, markets, {...base, timeframe: 'M1'})).toEqual({error: 'AUDUSD-M5-2026-08-to-2026-10.csv holds M5 bars, so it cannot be shown as M1'});
    expect(await runBarPath(store, markets, {...base, rule: 'pessimistic' as never})).toEqual({error: 'rule must be one of shortest, nearest, highFirst, lowFirst'});
    expect(await runBarPath(store, markets, {...base, t: base.t + 60})).toEqual({error: 'no M5 bar opens at 2026-09-01T15:01:00.000Z'});
  });
});

describe('the class of every bar on a chart', () => {
  it('reads AUDUSD M5 through its own minutes, every bar from the data', async () => {
    const r = ok<CoverageResult>(await runCoverage(store, markets, {dataset: 'AUDUSD-M1-2026-08-to-2026-10', timeframe: 'M5'}));
    expect(r.classes).toHaveLength(r.counts.data + r.counts.mixed + r.counts.rule);
    expect(r.counts).toEqual({data: r.classes.length, mixed: 0, rule: 0});
    expect(r.levels).toEqual([{timeframe: 'M1', source: 'AUDUSD-M1-2026-08-to-2026-10.csv', cut: false}]);
    expect(r.read).toMatchObject({bars: 91_526, inRange: 91_526, cut: false});
  });

  it('marks gold hours outside the minute files as ruled', async () => {
    const r = ok<CoverageResult>(await runCoverage(store, markets, {dataset: 'XAUUSD-H1-2025-11-to-2026-10', timeframe: 'H1'}));
    const bars = await store.bars('XAUUSD-H1-2025-11-to-2026-10');
    expect(r.classes).toHaveLength(bars.bars.t.length);
    expect(r.counts.data).toBeGreaterThan(1500);
    expect(r.counts.rule).toBeGreaterThan(3000);
    // Every hour in November 2025 is before the shortest bars begin.
    const november = bars.bars.t.filter(t => t < utc('2025-12-01T00:00:00')).length;
    expect(r.classes.slice(0, november)).toMatch(/^r+$/);
  });
});

describe('a large file of seconds, read by range', () => {
  const start = utc('2026-09-01T00:00:00');
  const price = (s: number) => 1 + ((s * 7919) % 101) / 10_000;
  const row = (symbol: string, t: number, o: number, h: number, l: number, c: number) => {
    const when = new Date(t * 1000).toISOString();
    return [symbol, when.slice(0, 10).replaceAll('-', ''), when.slice(11, 19).replaceAll(':', ''), o.toFixed(5), h.toFixed(5), l.toFixed(5), c.toFixed(5), '1'].join(',');
  };
  const header = '<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>';
  let seconds: DataStore;

  beforeAll(async () => {
    // An hour of minutes, and seconds for the first half hour only, less minute 7.
    const dir = path.join(temp, 'seconds');
    mkdirSync(dir, {recursive: true});
    const minutes = [header];
    const s1 = [header];
    for (let m = 0; m < 60; m++) {
      const ps = Array.from({length: 60}, (_, k) => price(m * 60 + k));
      minutes.push(row('TESTFX', start + m * 60, ps[0]!, Math.max(...ps), Math.min(...ps), ps[59]!));
      if (m < 30 && m !== 7) ps.forEach((p, k) => s1.push(row('TESTFX', start + m * 60 + k, p, p, p, p)));
    }
    writeFileSync(path.join(dir, 'TESTFX-M1.csv'), `${minutes.join('\n')}\n`);
    writeFileSync(path.join(dir, 'TESTFX-S1.csv'), `${s1.join('\n')}\n`);
    // Another feed's minutes for the first ten, a hundredth higher.
    const other = [header, ...minutes.slice(1, 11).map(line => line.replace(/(\d\.\d{5})/g, v => (Number(v) + 0.01).toFixed(5)))];
    writeFileSync(path.join(dir, 'TESTFX-M1-other.csv'), `${other.join('\n')}\n`);
    seconds = new DataStore([dir], markets, path.join(temp, 'store-seconds'), {largeBars: 1000});
    await seconds.load();
  });

  it('classes M5 bars as data, and mixed only where a minute inside has no seconds', async () => {
    expect(seconds.dataset('TESTFX-S1')!.large).toBe(true);
    const r = ok<CoverageResult>(await runCoverage(seconds, markets, {dataset: 'TESTFX-M1', timeframe: 'M5'}));
    expect(r.classes).toBe('dmdddddddddd');
    expect(r.levels.map(l => l.timeframe)).toEqual(['M1', 'S1']);
    expect(r.levels.map(l => l.cut)).toEqual([false, false]);
  });

  it('says when a level holds more bars across the chart than one read gives', async () => {
    // The seconds file has 1,740 bars inside the hour, and one read gives 600: the last ten minutes of them.
    const limited = new DataStore([path.join(temp, 'seconds')], markets, path.join(temp, 'store-seconds-limited'), {largeBars: 1000, readBars: 600});
    await limited.load();
    const r = ok<CoverageResult>(await runCoverage(limited, markets, {dataset: 'TESTFX-M1', timeframe: 'M5'}));
    expect(r.levels.map(l => [l.timeframe, l.cut])).toEqual([
      ['M1', false],
      ['S1', true],
    ]);
    // The chart's own read is whole, and every bar is still classed.
    expect(r.read).toMatchObject({bars: 60, cut: false});
    expect(r.classes).toHaveLength(12);
  });

  it("merges two files of one timeframe, the chart's own bars first where both have one", async () => {
    const own = (await seconds.bars('TESTFX-M1')).bars;
    const otherInfo = seconds.dataset('TESTFX-M1-other')!;
    const [m1] = await pathLevels(seconds, otherInfo, 'M5', start, start + 900);
    expect(m1!.source).toBe('TESTFX-M1-other.csv, TESTFX-M1.csv');
    expect(m1!.bars.t).toEqual(own.t.slice(0, 15));
    expect(m1!.bars.o.slice(0, 10)).toEqual(own.o.slice(0, 10).map(v => Number((v + 0.01).toFixed(5))));
    expect(m1!.bars.o.slice(10)).toEqual(own.o.slice(10, 15));
    const [ownFirst] = await pathLevels(seconds, seconds.dataset('TESTFX-M1')!, 'M5', start, start + 900);
    expect(ownFirst!.source).toBe('TESTFX-M1.csv, TESTFX-M1-other.csv');
    expect(ownFirst!.bars.o).toEqual(own.o.slice(0, 15));
  });

  it('reads a minute through its seconds', async () => {
    const r = ok<CoverageResult>(await runCoverage(seconds, markets, {dataset: 'TESTFX-M1', timeframe: 'M1'}));
    expect(r.counts).toEqual({data: 29, mixed: 0, rule: 31});
    const one = ok<BarPathResult>(await runBarPath(seconds, markets, {dataset: 'TESTFX-M1', timeframe: 'M1', t: start + 60}));
    expect(one.path).toMatchObject({class: 'data', finest: 'S1', ruled: 0});
    expect(one.levels.map(l => [l.timeframe, l.bars.t.length])).toEqual([['S1', 60]]);
    expect(one.tickSize).toBeNull();
  });
});

describe('the tick size', () => {
  it("counts shorter bars as covering within half the instrument's tick, and not beyond", async () => {
    const dir = path.join(temp, 'tick');
    mkdirSync(dir, {recursive: true});
    const start = utc('2026-09-01T00:00:00'); // Monday evening in New York, the FX market open
    const header = '<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>';
    const line = (t: number, o: number, h: number, l: number, c: number) =>
      ['AUDUSD', '20260901', new Date(t * 1000).toISOString().slice(11, 19).replaceAll(':', ''), o, h.toFixed(6), l, c, 1].join(',');
    const s1 = [header];
    for (let k = 0; k < 120; k++) s1.push(line(start + k, 0.65, 0.65 + (k % 60 === 30 ? 0.0001 : 0), 0.649, 0.65));
    // Each minute's high is off its seconds' high by 0.4 of a tick, then 0.6.
    const m1 = [header, line(start, 0.65, 0.6501 + 0.000004, 0.649, 0.65), line(start + 60, 0.65, 0.6501 + 0.000006, 0.649, 0.65)];
    writeFileSync(path.join(dir, 'AUDUSD-S1-tick.csv'), `${s1.join('\n')}\n`);
    writeFileSync(path.join(dir, 'AUDUSD-M1-tick.csv'), `${m1.join('\n')}\n`);
    const ticks = new DataStore([dir], markets, path.join(temp, 'store-ticks'));
    await ticks.load();
    const r = ok<CoverageResult>(await runCoverage(ticks, markets, {dataset: 'AUDUSD-M1-tick', timeframe: 'M1'}));
    expect(r.classes).toBe('dr');
    const one = ok<BarPathResult>(await runBarPath(ticks, markets, {dataset: 'AUDUSD-M1-tick', timeframe: 'M1', t: start}));
    expect(one.path.class).toBe('data');
  });
});

describe('the routes', () => {
  it('take a POST and answer with the path or the reason', async () => {
    const server = await startServer();
    try {
      const body = {dataset: 'AUDUSD-M1-2026-08-to-2026-10', timeframe: 'M5', t: utc('2026-09-01T15:00:00')};
      const path = await send(server.port, 'POST', '/api/bar-path', body);
      expect(path.status).toBe(200);
      expect((path.json() as BarPathResult).path.class).toBe('data');
      expect((await send(server.port, 'POST', '/api/bar-path', {...body, t: 1})).status).toBe(400);
      expect((await request(server.port, 'GET', '/api/bar-path')).status).toBe(405);
      const coverage = await send(server.port, 'POST', '/api/path-coverage', {dataset: body.dataset, timeframe: 'M5'});
      expect(coverage.status).toBe(200);
      expect((coverage.json() as CoverageResult).counts.mixed).toBe(0);
    } finally {
      await server.stop();
    }
  }, 30_000);
});
