import {describe, expect, it} from 'vitest';
import {type Bars, Calendar, resample, type SessionBars} from '@latticine/core';
import {type Instruction, parseProfile, type PositionView, Rng, simulate, type SimResult} from '../src/index.ts';
import {readFileSync} from 'node:fs';

// The simulator against a reference that knows the true path.
//
// The price moves one unit a minute. Each minute is a bar from the price before to the price
// after, and fifteen of them make the bar the run is on. The reference below walks the minutes
// one at a time, so it never has to ask which extreme of a bar came first. The simulator sees
// only the fifteen-minute bars (and, in one of the two runs, the minutes as a level of shorter
// bars). Orders sit at half units, so no order is ever at a price a bar opens or closes on.

const UTC = new Calendar({id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00', weekdays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']});
const PLAIN = parseProfile(JSON.parse(readFileSync(new URL('../../../profiles/default.json', import.meta.url), 'utf8')));
const START = Date.UTC(2026, 2, 2) / 1000;
const PER_BAR = 15;

type Side = 'long' | 'short';
type Row = [side: Side, entryBar: number, entryPrice: number, entryReason: string, exitBar: number, exitPrice: number, exitReason: string];

/** The price after each minute: `prices[0]` is where the first minute starts. */
function pathOf(seed: number, bars: number): number[] {
  const rng = Rng.fromSeed(seed);
  const prices = [1000];
  for (let k = 0; k < bars * PER_BAR; k++) prices.push(prices[k]! + (rng.nextF64() < 0.5 ? 1 : -1));
  return prices;
}

function minutes(prices: number[]): Bars {
  const b: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  for (let k = 1; k < prices.length; k++) {
    const [from, to] = [prices[k - 1]!, prices[k]!];
    b.t.push(START + (k - 1) * 60);
    b.o.push(from);
    b.h.push(Math.max(from, to));
    b.l.push(Math.min(from, to));
    b.c.push(to);
    b.v.push(1);
  }
  return b;
}

/**
 * What to do at each bar's close: while flat, about two bars in three place one entry (a
 * market order, or a stop or limit half a unit or a unit and a half from the close) with a
 * stop and a target one to three units from its fill.
 */
function decider(seed: number, closes: number[]) {
  return (bar: number, position: PositionView): Instruction | null => {
    if (position.side !== 'flat') return null;
    const rng = Rng.forStep(seed, bar);
    if (rng.nextF64() < 0.35) return null;
    const side: Side = rng.nextF64() < 0.5 ? 'long' : 'short';
    const type = (['market', 'stop', 'limit'] as const)[Math.floor(rng.nextF64() * 3)]!;
    const stop = {distance: 1 + Math.floor(rng.nextF64() * 3)};
    const target = {distance: 1 + Math.floor(rng.nextF64() * 3)};
    if (type === 'market') return {kind: 'enter', orders: [{side, type, stop, target}]};
    const away = 0.5 + Math.floor(rng.nextF64() * 2);
    // A stop entry is beyond the price in the trade's direction; a limit entry is behind it.
    const above = (type === 'stop') === (side === 'long');
    return {kind: 'enter', orders: [{side, type, price: closes[bar]! + (above ? away : -away), stop, target}], validBars: 1 + Math.floor(rng.nextF64() * 3)};
  };
}

/** The trades a walk of the minutes gives, one unit of price at a time. */
function reference(prices: number[], bars: number, decide: ReturnType<typeof decider>): Row[] {
  const rows: Row[] = [];
  // Assigned inside the functions below, so declared this way to keep their types wide.
  let held = null as {side: Side; bar: number; price: number; reason: string; stop: number; target: number} | null;
  let resting = null as {side: Side; type: 'stop' | 'limit'; price: number; stop: number; target: number; left: number} | null;
  let atOpen = null as {side: Side; stop: number; target: number} | null;
  const enter = (side: Side, bar: number, price: number, reason: string, stop: number, target: number) => {
    const sign = side === 'long' ? 1 : -1;
    held = {side, bar, price, reason, stop: price - sign * stop, target: price + sign * target};
    resting = null;
  };
  const leave = (bar: number, price: number, reason: string) => {
    rows.push([held!.side, held!.bar, held!.price, held!.reason, bar, price, reason]);
    held = null;
  };
  /** Whether a move from `from` to `to` reaches `level`, which the price starts away from. */
  const reaches = (from: number, to: number, level: number) => (to > from ? level > from && level <= to : level < from && level >= to);

  for (let i = 0; i < bars; i++) {
    if (atOpen) {
      enter(atOpen.side, i, prices[i * PER_BAR]!, 'market', atOpen.stop, atOpen.target);
      atOpen = null;
    }
    for (let k = i * PER_BAR + 1; k <= (i + 1) * PER_BAR; k++) {
      let from = prices[k - 1]!;
      const to = prices[k]!;
      if (!held && resting && reaches(from, to, resting.price)) {
        // A stop entry is reached going with the trade, a limit entry going against it.
        const rising = (resting.type === 'stop') === (resting.side === 'long');
        if (rising === to > from) {
          from = resting.price;
          enter(resting.side, i, resting.price, resting.type, resting.stop, resting.target);
        }
      }
      if (held) {
        // One unit holds at most one of the two: they are at least two units apart.
        if (reaches(from, to, held.stop)) leave(i, held.stop, 'stop');
        else if (reaches(from, to, held.target)) leave(i, held.target, 'target');
      }
    }
    if (resting && --resting.left <= 0) resting = null;
    const view: PositionView = held ? {side: held.side, size: 1, price: held.price, stop: held.stop, target: held.target} : {side: 'flat', size: 0, price: null, stop: null, target: null};
    const ins = decide(i, view);
    if (ins?.kind === 'enter') {
      const o = ins.orders[0]!;
      const [stop, target] = [(o.stop as {distance: number}).distance, (o.target as {distance: number}).distance];
      // A new instruction takes the place of whatever was resting.
      resting = null;
      if (o.type === 'market') atOpen = {side: o.side, stop, target};
      else resting = {side: o.side, type: o.type, price: o.price!, stop, target, left: ins.validBars ?? 1};
    }
  }
  if (held) leave(bars - 1, prices[bars * PER_BAR]!, 'end of data');
  return rows;
}

const rowsOf = (r: SimResult): Row[] => r.trades.map(t => [t.side, t.entry.bar, t.entry.price, t.entry.reason, t.exit.bar, t.exit.price, t.exit.reason]);

function both(seed: number, bars = 60) {
  const prices = pathOf(seed, bars);
  const fine = minutes(prices);
  const coarse: SessionBars = resample(fine, UTC, 'M15', 'M1').bars;
  const decide = decider(seed, coarse.c);
  const options = {bars: coarse, calendar: UTC, timeframe: 'M15' as const, symbol: 'TEST', profile: PLAIN, decide};
  return {truth: reference(prices, bars, decide), alone: simulate(options), withMinutes: simulate({...options, levels: [{bars: fine, timeframe: 'M1' as const, source: 'minutes'}]})};
}

describe('the simulator against a walk of the true path', () => {
  const SEEDS = Array.from({length: 300}, (_, k) => k + 1);

  it('the reference itself: a buy stop is filled going up, and its stop a unit below is reached only afterwards', () => {
    // Up two, down three: the entry at 1000.5 fills in the first minute, the stop at 999.5 in the third.
    const prices = [1000, 1001, 1002, 1001, 1000, 999, ...Array.from({length: 2 * PER_BAR - 5}, () => 999)];
    const first: Instruction = {kind: 'enter', orders: [{side: 'long', type: 'stop', price: 1000.5, stop: {distance: 1}, target: {distance: 3}}]};
    // Decided at the close of a bar before these two, so the order rests from the first minute.
    const rows = reference([1000, ...Array.from({length: PER_BAR - 1}, () => 1000), ...prices], 3, bar => (bar === 0 ? first : null));
    expect(rows).toEqual([['long', 1, 1000.5, 'stop', 1, 999.5, 'stop']]);
  });

  it('given the minutes, every trade is the true one and no rule is used', () => {
    let trades = 0;
    for (const seed of SEEDS) {
      const {truth, withMinutes} = both(seed);
      expect(rowsOf(withMinutes), `seed ${seed}`).toEqual(truth);
      expect([withMinutes.counts.byRule, withMinutes.counts.mixed], `seed ${seed}`).toEqual([0, 0]);
      trades += truth.length;
    }
    expect(trades).toBeGreaterThan(5000);
  });

  it('without them, every trade up to the first one a rule decided is the true one', () => {
    // A rule decides a trade early in most runs, and the run is not the true one from there on,
    // so this takes many short runs where the test above takes fewer long ones.
    let compared = 0;
    let resting = 0;
    for (let seed = 1; seed <= 2000; seed++) {
      const {truth, alone} = both(seed, 12);
      const stop = alone.trades.findIndex(t => t.ambiguous);
      const sure = rowsOf(alone).slice(0, stop < 0 ? undefined : stop);
      expect(sure, `seed ${seed}`).toEqual(truth.slice(0, sure.length));
      compared += sure.length;
      resting += sure.filter(row => row[3] !== 'market').length;
    }
    // Enough of them, and enough from stop and limit entries, for the comparison to mean something.
    expect(compared).toBeGreaterThan(2500);
    expect(resting).toBeGreaterThan(1200);
  });
});
