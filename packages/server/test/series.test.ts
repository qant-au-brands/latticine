import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {send, startServer, type TestServer} from './server.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
}, 30_000);
afterAll(() => server?.stop());

const DATASET = 'AUDUSD-H1-2025-11-to-2026-10';

interface Output {
  key: string;
  pane?: string;
  looksAhead?: string[];
  values: (number | null)[];
}
type Item = {uid: string; pane: string; outputs: Output[]} | {uid: string; error: string};

/** The lines of a chart, as POST /api/series gives them for these expressions. */
async function lines(...exprs: string[]): Promise<Item[]> {
  const reply = await send(server.port, 'POST', '/api/series', {dataset: DATASET, calendar: 'fx-new-york', timeframe: 'D1', items: exprs.map((expr, i) => ({uid: `u${i}`, expr}))});
  expect(reply.status, reply.body).toBe(200);
  return (reply.json() as {items: Item[]}).items;
}
const drawn = (item: Item) => ('error' in item ? item.error : {pane: item.pane, outputs: item.outputs.map(o => [o.key, o.pane ?? 'with the item'])});

describe('the lines of a chart', () => {
  it('say which output reads the next bar, and an event study refuses such a condition', async () => {
    const [curve, built, plain] = await lines('PERFECT_EQUITY()', 'SMA(3, PERFECT_EQUITY().position)', 'RSI(14)');
    const ahead = (item: Item) => (item as {outputs: Output[]}).outputs.map(o => [o.key, o.looksAhead ?? 'no']);
    expect(ahead(curve!)).toEqual([
      ['equity', 'no'],
      ['position', ['PERFECT_EQUITY().position']],
    ]);
    expect(ahead(built!)).toEqual([
      ['value', ['PERFECT_EQUITY().position']],
      ['reading', ['PERFECT_EQUITY().position']],
    ]);
    expect(ahead(plain!).every(([, mark]) => mark === 'no')).toBe(true);

    const study = await send(server.port, 'POST', '/api/event-study', {datasets: [DATASET], calendar: 'fx-new-york', timeframe: 'D1', condition: 'close > open and PERFECT_EQUITY().position > 0', simulations: 19});
    expect(study.status, study.body).toBe(400);
    expect(study.json()).toEqual({error: 'PERFECT_EQUITY().position reads the next bar, so a condition cannot use it: an event study measures what follows a bar', at: 17});
  });

  it('say which output of an indicator over the price has a pane of its own', async () => {
    const [line, slope, bands] = await lines('LINREG(14)', 'LINREG(14).slope', 'BBANDS(20, 2)');
    expect(drawn(line!)).toEqual({
      pane: 'price',
      outputs: [
        ['prediction', 'with the item'],
        ['slope', 'separate'],
        ['intercept', 'with the item'],
        ['reading', 'with the item'],
      ],
    });
    // Read by itself, the slope is an item of a pane of its own.
    expect(drawn(slope!)).toEqual({pane: 'separate', outputs: [['slope', 'separate']]});
    expect(drawn(bands!)).toMatchObject({pane: 'price'});
    expect((bands as {outputs: Output[]}).outputs.every(o => o.pane === undefined)).toBe(true);
  });
});
