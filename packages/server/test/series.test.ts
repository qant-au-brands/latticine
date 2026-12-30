import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {request, send, startServer, type TestServer} from './server.ts';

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
    // The other way: the average of the Elder Ray Index is a price, drawn over the bars from a pane of its own.
    const [ray, average] = await lines('ELDER_RAY(13)', 'ELDER_RAY(13).average');
    expect(drawn(ray!)).toEqual({
      pane: 'separate',
      outputs: [
        ['bullPower', 'with the item'],
        ['bearPower', 'with the item'],
        ['average', 'price'],
        ['reading', 'with the item'],
      ],
    });
    expect(drawn(average!)).toEqual({pane: 'price', outputs: [['average', 'price']]});
  });
});

describe('the list of indicators', () => {
  it('gives each indicator with its settings and outputs, and the levels drawn in its pane', async () => {
    const reply = await request(server.port, 'GET', '/api/indicators');
    expect(reply.status, reply.body).toBe(200);
    const list = reply.json() as {id: string; pane: string; params: {key: string}[]; outputs: {key: string}[]; levels?: {value: number | string; label?: string}[]; fills?: {between: string[]}[]}[];
    expect(list).toHaveLength(165);
    const of = (id: string) => list.find(d => d.id === id)!;
    expect(of('rsi')).toMatchObject({pane: 'separate', params: [{key: 'period'}, {key: 'overbought'}, {key: 'oversold'}], outputs: [{key: 'value'}, {key: 'reading'}]});
    // A level is at a setting, which the chart works out from the item. RSI, Stochastic and CCI
    // drew fixed levels until theirs were settings, as they are for the rest.
    for (const id of ['rsi', 'stoch', 'cci']) {
      expect(of(id).levels, id).toEqual([{value: '$overbought', label: 'Overbought'}, {value: '$oversold', label: 'Oversold'}]);
      expect(of(id).params.map(p => p.key).slice(-2), id).toEqual(['overbought', 'oversold']);
    }
    expect(of('mfi').levels).toEqual([{value: '$overbought', label: 'Overbought'}, {value: '$oversold', label: 'Oversold'}]);
    expect(of('sma').levels).toBeUndefined();
    // The two lines a band is shaded between.
    expect(of('bbands').fills).toEqual([{between: ['upper', 'lower']}]);
    expect(of('sma').fills).toBeUndefined();
    // The Ichimoku Cloud: its spans drawn ahead of their bar and its lagging span behind it, by
    // its displacement, the cloud under the bar kept off the chart, and the cloud in two tones.
    expect(of('ichimoku').params.map(p => p.key)).toEqual(['conversion', 'base', 'spanB', 'displacement']);
    expect(of('ichimoku').outputs).toEqual([
      {key: 'conversion', label: 'Conversion', kind: 'number'},
      {key: 'base', label: 'Base', kind: 'number'},
      {key: 'spanA', label: 'Span A', kind: 'number', ahead: '$displacement'},
      {key: 'spanB', label: 'Span B', kind: 'number', ahead: '$displacement'},
      {key: 'lagging', label: 'Lagging', kind: 'number', behind: '$displacement'},
      {key: 'cloudA', label: 'Cloud A', kind: 'number', hidden: true},
      {key: 'cloudB', label: 'Cloud B', kind: 'number', hidden: true},
      {key: 'reading', label: 'Reading', kind: 'reading'},
    ]);
    expect(of('ichimoku').fills).toEqual([{between: ['spanA', 'spanB'], tones: ['up', 'down']}]);
    // The anchored VWAP: its anchor is one of a list, its moment a date and time, and its first pair of bands is shaded.
    expect(of('anchored-vwap').params).toEqual([
      {key: 'anchor', label: 'Anchor', type: 'choice', default: 'session', options: ['time', 'session', 'week', 'month', 'highest', 'lowest']},
      {key: 'time', label: 'Time', type: 'time', default: '2026-01-01 00:00'},
      {key: 'bars', label: 'Bars', type: 'integer', default: 20, min: 1, max: 1000},
      {key: 'band1', label: 'Band 1', type: 'number', default: 1, min: 0, max: 10, step: 0.1},
      {key: 'band2', label: 'Band 2', type: 'number', default: 2, min: 0, max: 10, step: 0.1},
    ]);
    expect(of('anchored-vwap').outputs.map(o => o.key)).toEqual(['value', 'upper1', 'lower1', 'upper2', 'lower2']);
    expect(of('anchored-vwap').fills).toEqual([{between: ['upper1', 'lower1']}]);
  });
});
