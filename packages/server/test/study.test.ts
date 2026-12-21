import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseBarsCsv} from '@latticine/core';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {generateCsv} from '../../../scripts/generate-bars.ts';
import {DataStore, DEFAULT_RANGE_DAYS, type DataStoreOptions} from '../src/data.ts';
import {runEventStudy} from '../src/event.ts';
import {Markets} from '../src/markets.ts';
import {runSeasonality} from '../src/season.ts';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-study-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

// Ninety trading days of generated minutes (the generator leaves weekends out), and a second, short file read whole.
const BARS = 129_600;
const big = generateCsv({bars: BARS, seed: 21, symbol: 'GENBIG'}).text;
const whole = parseBarsCsv(big).bars;
const last = whole.t[BARS - 1]!;
const DAY = 86_400;
const between = (from: number, to: number) => whole.t.filter(t => t >= from && t <= to);
const utc = (text: string) => Date.parse(`${text}Z`) / 1000;

let markets: Markets;
let folders = 0;
async function open(options: DataStoreOptions = {}): Promise<DataStore> {
  const dir = path.join(temp, `folder-${folders++}`);
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'GENBIG-M1.csv'), big);
  writeFileSync(path.join(dir, 'GENSMALL-M1.csv'), generateCsv({bars: 3000, seed: 22, symbol: 'GENSMALL'}).text);
  const data = new DataStore([dir], markets, path.join(dir, 'store'), {largeBars: 10_000, ...options});
  await data.load();
  return data;
}

beforeAll(async () => {
  markets = new Markets(repo, path.join(temp, 'home'));
  await markets.load();
});

const study = {timeframe: 'H1' as const, condition: 'close > close[1]', horizons: [1], simulations: 19, seed: 1};

describe('the span an event study states', () => {
  it('is the last weeks of a large file when no dates are given, and all of any other file', async () => {
    const data = await open();
    const result = await runEventStudy(data, {...study, datasets: ['GENBIG-M1', 'GENSMALL-M1']});
    if ('error' in result) throw new Error(result.error);
    const read = between(last - DEFAULT_RANGE_DAYS * DAY, last);
    expect(read.length).toBeLessThan(BARS);
    expect(result.reads).toEqual([
      {dataset: 'GENBIG-M1', file: 'GENBIG-M1.csv', first: read[0], last, bars: read.length, inRange: read.length, cut: false, limit: 2_000_000},
      {dataset: 'GENSMALL-M1', file: 'GENSMALL-M1.csv', first: expect.any(Number), last: expect.any(Number), bars: 3000, inRange: 3000, cut: false, limit: 2_000_000},
    ]);
  });

  it('follows From and To, which change what the study is of', async () => {
    const data = await open();
    const from = utc('2020-02-01T00:00:00');
    const to = utc('2020-02-10T23:59:59');
    const result = await runEventStudy(data, {...study, datasets: ['GENBIG-M1'], from, to});
    const all = await runEventStudy(data, {...study, datasets: ['GENBIG-M1'], from: 0, to: last});
    if ('error' in result || 'error' in all) throw new Error('the study was refused');
    const read = between(from, to);
    expect(result.reads).toEqual([{dataset: 'GENBIG-M1', file: 'GENBIG-M1.csv', first: read[0], last: read.at(-1), bars: read.length, inRange: read.length, cut: false, limit: 2_000_000}]);
    expect(read.length).toBeGreaterThan(1440);
    expect(all.reads[0]).toMatchObject({first: whole.t[0], last, bars: BARS, cut: false});
    // An hour of minutes to each bar of the study: it is of the bars that were read, and of no others.
    expect(result.instruments[0]!.bars).toBe(read.length / 60);
    expect(all.instruments[0]!.bars).toBe(BARS / 60);
  });

  it('says when its dates hold more bars than one read gives', async () => {
    const data = await open({readBars: 20_000});
    const result = await runEventStudy(data, {...study, datasets: ['GENBIG-M1'], from: 0, to: last});
    if ('error' in result) throw new Error(result.error);
    expect(result.reads).toEqual([{dataset: 'GENBIG-M1', file: 'GENBIG-M1.csv', first: whole.t[BARS - 20_000], last, bars: 20_000, inRange: BARS, cut: true, limit: 20_000}]);
  });
});

describe('the span a seasonality grid states', () => {
  it('is the last weeks of a large file when no dates are given', async () => {
    const data = await open();
    const result = await runSeasonality(data, {dataset: 'GENBIG-M1', timeframe: 'H1', simulations: 999, seed: 1});
    if ('error' in result) throw new Error(result.error);
    const read = between(last - DEFAULT_RANGE_DAYS * DAY, last);
    expect(result.reads).toEqual([{dataset: 'GENBIG-M1', file: 'GENBIG-M1.csv', first: read[0], last, bars: read.length, inRange: read.length, cut: false, limit: 2_000_000}]);
  });

  it('follows From and To, read a day wider on each side so that a trading day is whole', async () => {
    const data = await open();
    const result = await runSeasonality(data, {dataset: 'GENBIG-M1', timeframe: 'H1', from: 20200201, to: 20200228, simulations: 999, seed: 1});
    if ('error' in result) throw new Error(result.error);
    const read = between(utc('2020-01-31T00:00:00'), utc('2020-03-01T00:00:00'));
    expect(result.reads).toEqual([{dataset: 'GENBIG-M1', file: 'GENBIG-M1.csv', first: read[0], last: read.at(-1), bars: read.length, inRange: read.length, cut: false, limit: 2_000_000}]);
    // The grid is of the trading days asked for that the file has: February began on a weekend.
    expect(result).toMatchObject({from: 20200203, to: 20200228});
  });
});
