import {appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {type Bars, parseBarsCsv, resample} from '@latticine/core';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {generateCsv} from '../../../scripts/generate-bars.ts';
import {DataStore, type DataStoreOptions, READ_LIMIT_BARS} from '../src/data.ts';
import {Markets} from '../src/markets.ts';
import {runCoverage} from '../src/path.ts';
import {series} from '../src/series.ts';
import {BarStore} from '../src/store.ts';
import {request, send, startServer, type TestServer} from './server.ts';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-limit-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));
afterEach(() => vi.restoreAllMocks());

const BARS = 5000;
const LIMIT = 2000;
const text = generateCsv({bars: BARS, seed: 11, symbol: 'GENCAP'}).text;
const whole = parseBarsCsv(text).bars;
const WIDE = {from: 0, to: 99_999_999_999};

/** The bars of `bars` from index `from` up to, not including, index `to`. */
const part = (bars: Bars, from: number, to: number): Bars => ({t: bars.t.slice(from, to), o: bars.o.slice(from, to), h: bars.h.slice(from, to), l: bars.l.slice(from, to), c: bars.c.slice(from, to), v: bars.v.slice(from, to)});

let markets: Markets;
let folders = 0;
/** A data folder of this test's own holding the generated file, and a store beside it. */
async function open(options: DataStoreOptions = {}): Promise<{data: DataStore; dir: string}> {
  const dir = path.join(temp, `folder-${folders++}`);
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'GENCAP-M1.csv'), text);
  const data = new DataStore([dir], markets, path.join(dir, 'store'), {readBars: LIMIT, ...options});
  await data.load();
  return {data, dir};
}

beforeAll(async () => {
  markets = new Markets(repo, path.join(temp, 'home'));
  await markets.load();
});

describe('the most bars one read gives', () => {
  it('is two million unless it is set', () => {
    expect(READ_LIMIT_BARS).toBe(2_000_000);
  });

  it('gives the latest bars of a range that holds more, and says so', async () => {
    // With the file read by range and with it read whole: the limit holds for both.
    for (const largeBars of [1000, undefined]) {
      const {data} = await open({largeBars});
      const got = await data.bars('GENCAP-M1', WIDE);
      expect(got.bars).toEqual(part(whole, BARS - LIMIT, BARS));
      expect(got.read).toEqual({first: whole.t[BARS - LIMIT], last: whole.t[BARS - 1], bars: LIMIT, inRange: BARS, cut: true, limit: LIMIT});
      expect(got.report).toMatchObject({bars: LIMIT, first: whole.t[BARS - LIMIT], last: whole.t[BARS - 1]});
    }
  });

  it('cuts from the To end of the range', async () => {
    const {data} = await open({largeBars: 1000});
    const to = whole.t[3499]!;
    const got = await data.bars('GENCAP-M1', {from: 0, to});
    expect(got.bars).toEqual(part(whole, 3500 - LIMIT, 3500));
    expect(got.read).toEqual({first: whole.t[1500], last: to, bars: LIMIT, inRange: 3500, cut: true, limit: LIMIT});
  });

  it('leaves a range within the limit as it is, and says that too', async () => {
    const {data} = await open({largeBars: 1000});
    const got = await data.bars('GENCAP-M1', {from: whole.t[100]!, to: whole.t[2099]!});
    expect(got.bars).toEqual(part(whole, 100, 2100));
    expect(got.read).toEqual({first: whole.t[100], last: whole.t[2099], bars: LIMIT, inRange: LIMIT, cut: false, limit: LIMIT});
    const none = await data.bars('GENCAP-M1', {from: 5, to: 6});
    expect(none.read).toEqual({first: null, last: null, bars: 0, inRange: 0, cut: false, limit: LIMIT});
  });
});

describe('the reads that are kept', () => {
  it('reads the store once for the same range, and again for another', async () => {
    const {data} = await open({largeBars: 1000});
    const reads = vi.spyOn(BarStore.prototype, 'latest');
    const range = {from: whole.t[0]!, to: whole.t[499]!};
    const first = await data.bars('GENCAP-M1', range);
    const [second, third] = await Promise.all([data.bars('GENCAP-M1', range), data.bars('GENCAP-M1', {...range})]);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    await data.bars('GENCAP-M1', {from: whole.t[0]!, to: whole.t[500]!});
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('holds no more bars than one read gives, the oldest read going first', async () => {
    const {data} = await open({largeBars: 1000});
    const reads = vi.spyOn(BarStore.prototype, 'latest');
    const range = (from: number, bars: number) => ({from: whole.t[from]!, to: whole.t[from + bars - 1]!});
    await data.bars('GENCAP-M1', range(0, 900));
    await data.bars('GENCAP-M1', range(1000, 900));
    await data.bars('GENCAP-M1', range(2000, 900));
    expect(reads).toHaveBeenCalledTimes(3);
    // 2,700 bars is over the 2,000 one read gives, so the first read has gone and the other two are kept.
    await data.bars('GENCAP-M1', range(2000, 900));
    await data.bars('GENCAP-M1', range(1000, 900));
    expect(reads).toHaveBeenCalledTimes(3);
    await data.bars('GENCAP-M1', range(0, 900));
    expect(reads).toHaveBeenCalledTimes(4);
  });

  it('never gives the bars of a file as it was before it changed', async () => {
    const {data, dir} = await open();
    expect((await data.bars('GENCAP-M1')).read).toMatchObject({last: whole.t[BARS - 1], inRange: BARS});
    const next = new Date((whole.t[BARS - 1]! + 60) * 1000).toISOString();
    appendFileSync(path.join(dir, 'GENCAP-M1.csv'), `GENCAP,${next.slice(0, 10).replaceAll('-', '')},${next.slice(11, 19).replaceAll(':', '')},1,2,0.5,1.5,7\n`);
    await data.refresh();
    const got = await data.bars('GENCAP-M1');
    expect(got.read).toMatchObject({last: whole.t[BARS - 1]! + 60, inRange: BARS + 1});
    expect(got.bars.c.at(-1)).toBe(1.5);
  });

  it('serves a chart, its indicators and its shading from one read, and leaves that read as it was', async () => {
    const {data} = await open({largeBars: 1000});
    const reads = vi.spyOn(BarStore.prototype, 'latest');
    const calendar = data.calendar('utc')!;
    // What GET /api/bars does, then the two requests the chart sends with it.
    const chart = await data.bars('GENCAP-M1', data.rangeFor('GENCAP-M1', WIDE));
    const before = structuredClone(chart);
    const shown = resample(chart.bars, calendar, 'M5', 'M1').bars;
    const lines = await series(data, {dataset: 'GENCAP-M1', calendar: 'utc', timeframe: 'M5', items: [{uid: 'a', expr: 'SMA(close, 20)'}], ...WIDE});
    const shading = await runCoverage(data, markets, {dataset: 'GENCAP-M1', calendar: 'utc', timeframe: 'M5', ...WIDE});
    expect(reads).toHaveBeenCalledTimes(1);
    if ('error' in lines || 'error' in shading) throw new Error('the series or the shading was refused');
    // All three are of the same bars, and each says the read was cut.
    const item = lines.items[0]!;
    expect('outputs' in item && item.outputs[0]!.values).toHaveLength(shown.t.length);
    expect(shading.classes).toHaveLength(shown.t.length);
    expect(lines.read).toEqual(chart.read);
    expect(shading.read).toEqual(chart.read);
    expect(chart.read.cut).toBe(true);
    expect(await data.bars('GENCAP-M1', data.rangeFor('GENCAP-M1', WIDE))).toEqual(before);
  });
});

describe('the server, with the limit set by LATTICINE_READ_BARS', () => {
  const dir = path.join(temp, 'served');
  let server: TestServer;
  beforeAll(async () => {
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'GENCAP-M1.csv'), text);
    server = await startServer(undefined, {LATTICINE_DATA: dir, LATTICINE_READ_BARS: String(LIMIT)});
  });
  afterAll(() => server.stop());

  // The review's reproduction: the widest range there is, on a file of more bars than one read gives.
  it('answers the widest range within the limit, with the latest bars, and says what it covers', async () => {
    const reply = await request(server.port, 'GET', `/api/bars?dataset=GENCAP-M1&calendar=utc&timeframe=M1&from=${WIDE.from}&to=${WIDE.to}`);
    expect(reply.status, reply.body).toBe(200);
    const chart = reply.json() as {bars: {t: number[]}; read: unknown};
    const read = {first: whole.t[BARS - LIMIT], last: whole.t[BARS - 1], bars: LIMIT, inRange: BARS, cut: true, limit: LIMIT};
    expect(chart.bars.t).toEqual(whole.t.slice(BARS - LIMIT));
    expect(chart.read).toEqual(read);

    const lines = await send(server.port, 'POST', '/api/series', {dataset: 'GENCAP-M1', calendar: 'utc', timeframe: 'M1', items: [{uid: 'a', expr: 'close'}], ...WIDE});
    const {items, read: seriesRead} = lines.json() as {items: {outputs: {values: number[]}[]}[]; read: unknown};
    expect(items[0]!.outputs[0]!.values).toEqual(whole.c.slice(BARS - LIMIT));
    expect(seriesRead).toEqual(read);

    const shading = await send(server.port, 'POST', '/api/path-coverage', {dataset: 'GENCAP-M1', calendar: 'utc', timeframe: 'M1', ...WIDE});
    const coverage = shading.json() as {classes: string; read: unknown};
    expect(coverage.classes).toHaveLength(LIMIT);
    expect(coverage.read).toEqual(read);
  });

  it('shows the limit in the settings', async () => {
    expect((await request(server.port, 'GET', '/api/settings')).json()).toMatchObject({readBars: LIMIT});
  });
});
