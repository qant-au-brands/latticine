import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {request, send, startServer, type TestServer} from './server.ts';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const shipped = JSON.parse(readFileSync(path.join(repo, 'exchanges/fx-new-york.json'), 'utf8')) as Record<string, unknown>;

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.stop());

const DATASET = 'AUDUSD-H1-2025-11-to-2026-10';
/** The D1 chart of the AUDUSD hours on the New York exchange: its bars, as GET /api/bars gives them. */
async function chart(): Promise<{t: number[]; c: number[]}> {
  const reply = await request(server.port, 'GET', `/api/bars?dataset=${DATASET}&calendar=fx-new-york&timeframe=D1`);
  expect(reply.status, reply.body).toBe(200);
  return (reply.json() as {bars: {t: number[]; c: number[]}}).bars;
}
/** The close and a three-bar mean of it on the same chart, as POST /api/series gives them. */
async function lines(): Promise<(number | null)[][]> {
  const reply = await send(server.port, 'POST', '/api/series', {dataset: DATASET, calendar: 'fx-new-york', timeframe: 'D1', items: [{uid: 'a', expr: 'close'}, {uid: 'b', expr: 'SMA(close, 3)'}]});
  expect(reply.status, reply.body).toBe(200);
  return (reply.json() as {items: {outputs: {values: (number | null)[]}[]}[]}).items.map(item => item.outputs[0]!.values);
}

// The review's reproduction: the frame an indicator is worked out on was kept by the id of the exchange alone.
describe('an exchange that is edited while a chart is open', () => {
  it('gives the indicators the bars of the new hours, and the old ones again when it is reset', async () => {
    const before = await chart();
    const [close, mean] = await lines();
    expect(before.t).toHaveLength(259);
    expect(close).toEqual(before.c);
    expect(mean).toHaveLength(259);

    // The same exchange, moved to Tokyo with a day that starts at midnight.
    const saved = await send(server.port, 'PUT', '/api/exchanges/fx-new-york', {...shipped, $schema: undefined, timezone: 'Asia/Tokyo', dayStart: '00:00'});
    expect(saved.status, saved.body).toBe(200);
    const moved = await chart();
    expect(moved.t).toHaveLength(312);
    expect(moved.t[0]).not.toBe(before.t[0]);
    const [movedClose, movedMean] = await lines();
    expect(movedClose).toEqual(moved.c);
    expect(movedMean).toHaveLength(312);

    const reset = await request(server.port, 'DELETE', '/api/exchanges/fx-new-york', {'content-type': 'application/json'});
    expect(reset.status, reset.body).toBe(200);
    expect(await chart()).toEqual(before);
    expect(await lines()).toEqual([close, mean]);
  });
});
