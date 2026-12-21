import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {generateCsv} from '../../../scripts/generate-bars.ts';
import {send, startServer, type TestServer} from './server.ts';

const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-work-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

// 6,000 generated minutes: a distance correlation over 1,000 of them is 18,000 million steps, more than three times what one expression may take.
const BARS = 6000;

describe('work that is too much to ask for', () => {
  const dir = path.join(temp, 'served');
  let server: TestServer;
  beforeAll(async () => {
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'GENWORK-M1.csv'), generateCsv({bars: BARS, seed: 5, symbol: 'GENWORK'}).text);
    server = await startServer(undefined, {LATTICINE_DATA: dir});
  });
  afterAll(() => server.stop());

  it("is refused on a chart as that line's own fault, at once, and the other lines are drawn", async () => {
    const items = [
      {uid: 'a', expr: 'sum(close, 5000)'},
      {uid: 'b', expr: 'close - distCorrel(close, volume, 1000)'},
      {uid: 'c', expr: 'correl(close, volume, 50)'},
    ];
    const started = performance.now();
    const reply = await send(server.port, 'POST', '/api/series', {dataset: 'GENWORK-M1', calendar: 'utc', timeframe: 'M1', items});
    // Worked out, the second line alone is some twenty seconds.
    expect(performance.now() - started).toBeLessThan(3000);
    expect(reply.status, reply.body).toBe(200);
    const drawn = (reply.json() as {items: {uid: string; error?: string; at?: number; outputs?: {values: number[]}[]}[]}).items;
    expect(drawn.map(item => item.uid)).toEqual(['a', 'b', 'c']);
    expect(drawn[0]!.outputs![0]!.values).toHaveLength(BARS);
    expect(drawn[1]).toEqual({
      uid: 'b',
      at: 8,
      error: 'distCorrel over 1000 bars is too much work on 6,000 bars (about 18,000 million steps, where one expression may take 5,000 million); use a period of at most 527, a longer timeframe or fewer dates',
    });
    expect(drawn[2]!.outputs![0]!.values).toHaveLength(BARS);
  });

  it('is refused by an event study that would work a dear condition out again for every simulation', async () => {
    const started = performance.now();
    const reply = await send(server.port, 'POST', '/api/event-study', {datasets: ['GENWORK-M1'], timeframe: 'M1', condition: 'spearman(close, close[1], 60) > 0', simulations: 999});
    // The condition is worked out once, on the prices as they are, and never on a rebuilt series.
    expect(performance.now() - started).toBeLessThan(3000);
    expect(reply.status, reply.body).toBe(400);
    expect(reply.json()).toEqual({
      error: "the condition's functions take about 64 million steps each time it is worked out, too much for 999 simulations; use at most 156 simulations, or a shorter period",
    });
  });
});
