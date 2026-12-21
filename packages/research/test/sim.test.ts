import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {type Bars, Calendar, resample, type SessionBars} from '@latticine/core';
import {type CostRow, type EntryOrder, type Instruction, parseProfile, type Profile, Rng, simulate, type SimOptions, type SimResult} from '../src/index.ts';
import {calendar, sample} from './fixtures.ts';

const FX = calendar('fx-new-york');
const METALS = calendar('metals-new-york');
const PLAIN = parseProfile(JSON.parse(readFileSync(new URL('../../../profiles/default.json', import.meta.url), 'utf8')));

type Row = [string, number, number, number, number];

/** UTC seconds for a wall-clock time in the calendar's zone, "2026-03-02 16:00". */
function at(cal: Calendar, text: string): number {
  const wall = Date.parse(`${text.replace(' ', 'T')}:00Z`);
  let u = wall;
  for (let k = 0; k < 3; k++) u = wall - (cal.local(u) - u);
  return u / 1000;
}

/** Bars from rows of [local time, open, high, low, close]. */
function barsOf(cal: Calendar, rows: Row[]): SessionBars {
  const b: SessionBars = {t: [], o: [], h: [], l: [], c: [], v: [], d: []};
  for (const [time, o, h, l, c] of rows) {
    const t = at(cal, time);
    b.t.push(t);
    b.o.push(o);
    b.h.push(h);
    b.l.push(l);
    b.c.push(c);
    b.v.push(1);
    b.d.push(cal.tradingDay(t * 1000));
  }
  return b;
}

function profileWith(patch: Partial<Profile> = {}, cost: Partial<CostRow> = {}): Profile {
  return {...PLAIN, ...patch, costs: [{...PLAIN.costs[0]!, ...cost}]};
}

function run(cal: Calendar, rows: Row[], steps: Record<number, Instruction>, profile: Profile = PLAIN, extra: Partial<SimOptions> = {}): SimResult {
  return simulate({bars: barsOf(cal, rows), calendar: cal, timeframe: 'H1', symbol: 'TEST', profile, decide: i => steps[i], ...extra});
}

const level = (price?: number) => (price === undefined ? undefined : {price});
const market = (side: 'long' | 'short', stop?: number, target?: number): Instruction => ({kind: 'enter', orders: [{side, type: 'market', stop: level(stop), target: level(target)}]});
const resting = (orders: EntryOrder[], validBars = 1): Instruction => ({kind: 'enter', orders, validBars});
const path = (r: SimResult, k = 0) => r.trades[k]!.path.map(p => `${p.bar} ${p.kind} ${p.price}`);

const DAY = '2026-03-02'; // a Monday, New York winter time
const OPEN_ROW: Row = [`${DAY} 10:00`, 100, 100.5, 99.5, 100];

describe('one side reachable', () => {
  it('a long trade whose target is in the bar and whose stop is not exits at the target, and the bar is not ambiguous', () => {
    const r = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 101, 99, 100.75], [`${DAY} 12:00`, 100.75, 102.5, 100.5, 102.25]], {0: market('long', 98, 102)});
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0]!;
    expect(t.entry).toMatchObject({bar: 1, price: 100, reason: 'market', how: 'open', decidedBy: 'path'});
    expect(t.exit).toMatchObject({bar: 2, t: at(FX, `${DAY} 12:00`), price: 102, reason: 'target', how: 'touch', decidedBy: 'path'});
    expect([t.stop, t.target, t.bars, t.gross, t.net, t.ambiguous]).toEqual([98, 102, 2, 2, 2, false]);
    expect(r.counts).toMatchObject({ambiguousBars: 0, byRule: 0, trades: 1, ambiguousTrades: 0});
    // Both bars close above their opens, so the shorter path visits the low first.
    expect(path(r)).toEqual(['1 open 100', '1 entry 100', '1 low 99', '1 high 101', '1 close 100.75', '2 open 100.75', '2 low 100.5', '2 exit 102', '2 high 102.5', '2 close 102.25']);
  });

  it('the reverse exits at the stop, less slippage', () => {
    const r = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 101, 99, 100.75], [`${DAY} 12:00`, 100.75, 101.25, 97.5, 97.75]], {0: market('long', 98, 102)}, profileWith({}, {slippage: 0.25}));
    const t = r.trades[0]!;
    expect(t.entry.price).toBe(100.25);
    expect(t.exit).toMatchObject({price: 97.75, reason: 'stop', how: 'touch', decidedBy: 'path'});
    expect([t.gross, t.slippagePaid, r.counts.ambiguousBars]).toEqual([-2.5, 0.5, 0]);
  });

  it('a buy-stop entry reached in a bar where its own stop is not stays open at the close', () => {
    const order: EntryOrder = {side: 'long', type: 'stop', price: 100.5, stop: {distance: 1}, target: {distance: 2}};
    const r = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 101, 99.75, 100.75]], {0: resting([order], 2)});
    const t = r.trades[0]!;
    expect(t.entry).toMatchObject({bar: 1, price: 100.5, reason: 'stop', how: 'touch', decidedBy: 'path'});
    expect([t.stop, t.target]).toEqual([99.5, 102.5]);
    // Still open when the data ends, so it is closed at the last close.
    expect(t.exit).toMatchObject({bar: 1, price: 100.75, reason: 'end of data', how: 'close'});
    expect(r.counts.ambiguousBars).toBe(0);
  });
});

describe('both sides reachable', () => {
  const BOTH: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 102.5, 97.5, 100.5]];
  const exitOf = (ambiguity: Profile['ambiguity'], rows = BOTH, seed?: number) => run(FX, rows, {0: market('long', 98, 102)}, profileWith({ambiguity}), {seed});

  it('a long trade with its stop and target in one bar: pessimistic gives the stop, optimistic the target, and the bar and trade are counted', () => {
    const worst = exitOf('pessimistic');
    expect(worst.trades[0]!.exit).toMatchObject({bar: 1, price: 98, reason: 'stop', decidedBy: 'rule'});
    expect(worst.counts).toMatchObject({ambiguousBars: 1, byFinerBars: 0, byRule: 1, trades: 1, ambiguousTrades: 1});
    expect(worst.trades[0]!.ambiguous).toBe(true);
    // The path kept is the one the rule took: low first, through the stop.
    expect(path(worst)).toEqual(['1 open 100', '1 entry 100', '1 exit 98', '1 low 97.5', '1 high 102.5', '1 close 100.5']);
    expect(exitOf('optimistic').trades[0]!.exit).toMatchObject({price: 102, reason: 'target', decidedBy: 'rule'});
  });

  it('shortest takes high first when the bar closes below its open, low first when above', () => {
    expect(exitOf('shortest').trades[0]!.exit.reason).toBe('stop');
    const down: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 102.5, 97.5, 99.5]];
    expect(exitOf('shortest', down).trades[0]!.exit.reason).toBe('target');
  });

  it('random gives the same answer for the same seed, and both answers across seeds', () => {
    const reasons = Array.from({length: 40}, (_, s) => exitOf('random', BOTH, s + 1).trades[0]!.exit.reason);
    expect(new Set(reasons)).toEqual(new Set(['stop', 'target']));
    expect(Array.from({length: 40}, (_, s) => exitOf('random', BOTH, s + 1).trades[0]!.exit.reason)).toEqual(reasons);
  });

  it('finer bars that show the high first give the target, decided by the finer bars, not the rule', () => {
    const minutes: Row[] = [
      [`${DAY} 11:00`, 100, 102.5, 99.75, 102.25],
      [`${DAY} 11:01`, 102.25, 102.25, 97.5, 99],
      [`${DAY} 11:02`, 99, 100.75, 98.75, 100.5],
    ];
    const levels = [{bars: barsOf(FX, minutes) as Bars, timeframe: 'M1' as const, source: 'minutes'}];
    const r = run(FX, BOTH, {0: market('long', 98, 102)}, PLAIN, {levels});
    const t = r.trades[0]!;
    // The market entry fills at the hour's own open, which no ordering of the hour decides.
    expect(t.entry).toMatchObject({bar: 1, price: 100, decidedBy: 'path', timeframe: 'H1'});
    expect(t.exit).toMatchObject({bar: 1, t: at(FX, `${DAY} 11:00`), price: 102, reason: 'target', decidedBy: 'finer bars', timeframe: 'M1'});
    expect(t.ambiguous).toBe(false);
    expect(r.counts).toMatchObject({ambiguousBars: 1, byFinerBars: 1, mixed: 0, byRule: 0, byLevel: {M1: 1}, ambiguousTrades: 0});

    // Not when the profile turns them off, nor when they miss the bar's own high.
    expect(run(FX, BOTH, {0: market('long', 98, 102)}, profileWith({finerBars: false}), {levels}).counts.byRule).toBe(1);
    const short: Row[] = minutes.map(([t, o, h, l, c], k) => [t, o, k === 0 ? 102.25 : h, l, c]);
    expect(run(FX, BOTH, {0: market('long', 98, 102)}, PLAIN, {levels: [{bars: barsOf(FX, short), timeframe: 'M1', source: 'minutes'}]}).counts.byRule).toBe(1);
  });

  it('an entry and its own stop in one bar: pessimistic takes the worse of stopped and held to the close', () => {
    const rows: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 102, 98.5, 101.5]];
    const steps = {0: resting([{side: 'long', type: 'stop', price: 101, stop: {price: 99}}])};
    const worst = run(FX, rows, steps);
    expect(worst.trades[0]!.entry).toMatchObject({price: 101, decidedBy: 'rule'});
    expect(worst.trades[0]!.exit).toMatchObject({price: 99, reason: 'stop', decidedBy: 'rule'});
    const best = run(FX, rows, steps, profileWith({ambiguity: 'optimistic'}));
    expect(best.trades[0]!.exit).toMatchObject({price: 101.5, reason: 'end of data'});
    expect([worst.counts.ambiguousBars, best.counts.ambiguousTrades]).toEqual([1, 1]);
  });

  it('a buy stop above and a sell stop below, both reached, give an ambiguous entry', () => {
    const rows: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 102, 98, 100.5]];
    const steps = {
      0: resting([
        {side: 'long', type: 'stop', price: 101},
        {side: 'short', type: 'stop', price: 99},
      ]),
    };
    const worst = run(FX, rows, steps);
    // Short from 99 ends 1.5 down at the close; long from 101 ends 0.5 down.
    expect(worst.trades.map(t => [t.side, t.entry.price])).toEqual([['short', 99]]);
    expect(run(FX, rows, steps, profileWith({ambiguity: 'optimistic'})).trades.map(t => [t.side, t.entry.price])).toEqual([['long', 101]]);
    expect(worst.counts.ambiguousBars).toBe(1);
  });
});

describe('a resting entry with its stop and its target both in the bar that fills it', () => {
  // After the entry fills, the rest of the bar can run either way from the entry's price.
  // The bar of the simulator page: up through 101 to 102, and down to 98.5.
  const UP: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 102, 98.5, 101.5]];
  const stopEntry = {0: resting([{side: 'long', type: 'stop', price: 101, stop: {price: 99}, target: {price: 101.75}}])};
  // Its mirror for a limit: down through 99 to 98, and up to 101.5.
  const DOWN: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 101.5, 98, 98.5]];
  const limitEntry = {0: resting([{side: 'long', type: 'limit', price: 99, stop: {price: 98.25}, target: {price: 101}}])};
  const minutesOf = (rows: Row[]) => [{bars: barsOf(FX, rows) as Bars, timeframe: 'M1' as const, source: 'minutes'}];

  it('a buy stop: the bar is ambiguous, pessimistic takes the stop and optimistic the target', () => {
    const worst = run(FX, UP, stopEntry);
    expect(worst.trades[0]!.entry).toMatchObject({bar: 1, price: 101, reason: 'stop', decidedBy: 'rule'});
    expect(worst.trades[0]!.exit).toMatchObject({bar: 1, price: 99, reason: 'stop', decidedBy: 'rule'});
    expect([worst.trades[0]!.gross, worst.trades[0]!.ambiguous]).toEqual([-2, true]);
    expect(worst.counts).toMatchObject({ambiguousBars: 1, byRule: 1, ambiguousTrades: 1});
    // The path kept is the one the rule took: up to the entry, then down through the stop.
    expect(path(worst)).toEqual(['1 open 100', '1 entry 101', '1 exit 99', '1 low 98.5', '1 high 102', '1 close 101.5']);
    const best = run(FX, UP, stopEntry, profileWith({ambiguity: 'optimistic'}));
    expect(best.trades[0]!.exit).toMatchObject({price: 101.75, reason: 'target', decidedBy: 'rule'});
    expect(best.counts.ambiguousBars).toBe(1);
  });

  it('shortest and nearest keep to the two plain walks, which agree here, and the bar is still counted', () => {
    for (const ambiguity of ['shortest', 'nearest'] as const) {
      const r = run(FX, UP, stopEntry, profileWith({ambiguity}));
      expect(r.trades[0]!.exit).toMatchObject({price: 101.75, reason: 'target', decidedBy: 'rule'});
      expect(r.counts).toMatchObject({ambiguousBars: 1, byRule: 1});
    }
  });

  it('random draws among all the walks, so both answers come up across seeds and a seed repeats', () => {
    const reasonOf = (seed: number) => run(FX, UP, stopEntry, profileWith({ambiguity: 'random'}), {seed}).trades[0]!.exit.reason;
    const reasons = Array.from({length: 40}, (_, s) => reasonOf(s + 1));
    // Two of the three walks reach the target and one the stop.
    expect(new Set(reasons)).toEqual(new Set(['stop', 'target']));
    expect(Array.from({length: 40}, (_, s) => reasonOf(s + 1))).toEqual(reasons);
  });

  it('minute bars decide it either way, with no rule', () => {
    const stopFirst: Row[] = [
      [`${DAY} 11:00`, 100, 101.25, 99.75, 101],
      [`${DAY} 11:01`, 101, 101.25, 98.5, 98.75],
      [`${DAY} 11:02`, 98.75, 102, 98.75, 101.5],
    ];
    const down = run(FX, UP, stopEntry, PLAIN, {levels: minutesOf(stopFirst)});
    expect(down.trades[0]!.entry).toMatchObject({price: 101, decidedBy: 'finer bars', timeframe: 'M1'});
    expect(down.trades[0]!.exit).toMatchObject({bar: 1, t: at(FX, `${DAY} 11:01`), price: 99, reason: 'stop', decidedBy: 'finer bars', timeframe: 'M1'});
    expect(down.counts).toMatchObject({ambiguousBars: 1, byFinerBars: 1, mixed: 0, byRule: 0, ambiguousTrades: 0});
    const targetFirst: Row[] = [
      [`${DAY} 11:00`, 100, 102, 99.75, 101.9],
      [`${DAY} 11:01`, 101.9, 101.9, 98.5, 98.75],
      [`${DAY} 11:02`, 98.75, 101.5, 98.75, 101.5],
    ];
    const up = run(FX, UP, stopEntry, PLAIN, {levels: minutesOf(targetFirst)});
    expect(up.trades[0]!.exit).toMatchObject({t: at(FX, `${DAY} 11:00`), price: 101.75, reason: 'target', decidedBy: 'finer bars'});
    expect(up.counts).toMatchObject({ambiguousBars: 1, byFinerBars: 1, byRule: 0});
  });

  it('a minute that fills the entry and holds both its exits is ambiguous itself, and the rule decides that minute', () => {
    const oneMinute: Row[] = [
      [`${DAY} 11:00`, 100, 100.75, 99.75, 100.5],
      [`${DAY} 11:01`, 100.5, 102, 98.5, 101.5],
      [`${DAY} 11:02`, 101.5, 101.75, 101.25, 101.5],
    ];
    const worst = run(FX, UP, stopEntry, PLAIN, {levels: minutesOf(oneMinute)});
    expect(worst.trades[0]!.entry).toMatchObject({t: at(FX, `${DAY} 11:01`), price: 101, decidedBy: 'rule', timeframe: 'M1'});
    expect(worst.trades[0]!.exit).toMatchObject({t: at(FX, `${DAY} 11:01`), price: 99, reason: 'stop', decidedBy: 'rule', timeframe: 'M1'});
    expect(worst.counts).toMatchObject({ambiguousBars: 1, byFinerBars: 0, mixed: 1, byRule: 0, ambiguousTrades: 1});
    const best = run(FX, UP, stopEntry, profileWith({ambiguity: 'optimistic'}), {levels: minutesOf(oneMinute)});
    expect(best.trades[0]!.exit).toMatchObject({price: 101.75, reason: 'target', decidedBy: 'rule', timeframe: 'M1'});
  });

  it('a buy limit is the mirror: stopped under pessimistic, at its target under optimistic', () => {
    const worst = run(FX, DOWN, limitEntry);
    expect(worst.trades[0]!.entry).toMatchObject({bar: 1, price: 99, reason: 'limit', decidedBy: 'rule'});
    expect(worst.trades[0]!.exit).toMatchObject({price: 98.25, reason: 'stop', decidedBy: 'rule'});
    expect(worst.counts).toMatchObject({ambiguousBars: 1, byRule: 1, ambiguousTrades: 1});
    const best = run(FX, DOWN, limitEntry, profileWith({ambiguity: 'optimistic'}));
    expect(best.trades[0]!.exit).toMatchObject({price: 101, reason: 'target', decidedBy: 'rule'});
    expect(best.trades[0]!.gross).toBe(2);
  });

  it('a short stop entry and a short limit entry are settled the same way', () => {
    // The first bar turned over: a sell stop at 99 with its stop at 101 and its target at 98.25.
    const sellStop = {0: resting([{side: 'short', type: 'stop', price: 99, stop: {price: 101}, target: {price: 98.25}}])};
    expect(run(FX, DOWN, sellStop).trades[0]!.exit).toMatchObject({price: 101, reason: 'stop', decidedBy: 'rule'});
    expect(run(FX, DOWN, sellStop, profileWith({ambiguity: 'optimistic'})).trades[0]!.exit).toMatchObject({price: 98.25, reason: 'target'});
    // A sell limit at 101 with its stop at 101.75 and its target at 99.
    const sellLimit = {0: resting([{side: 'short', type: 'limit', price: 101, stop: {price: 101.75}, target: {price: 99}}])};
    expect(run(FX, UP, sellLimit).trades[0]!.exit).toMatchObject({price: 101.75, reason: 'stop', decidedBy: 'rule'});
    expect(run(FX, UP, sellLimit, profileWith({ambiguity: 'optimistic'})).trades[0]!.exit).toMatchObject({price: 99, reason: 'target'});
  });

  it('with only one of the two in the bar, nothing is ambiguous', () => {
    // The target is in the bar and the stop is below its low.
    const r = run(FX, UP, {0: resting([{side: 'long', type: 'stop', price: 101, stop: {price: 98}, target: {price: 101.75}}])});
    expect(r.trades[0]!.exit).toMatchObject({price: 101.75, reason: 'target', decidedBy: 'path'});
    expect(r.counts.ambiguousBars).toBe(0);
  });
});

describe('a gap through a stop', () => {
  const SLIP = profileWith({}, {slippage: 0.25});
  const held = (next: Row) => run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 100.5, 99.5, 100.25], next], {0: market('long', 98, 102)}, SLIP);

  it('a long trade whose next open is below its stop exits at the open less slippage, worse than the stop', () => {
    const t = held([`${DAY} 12:00`, 97, 97.5, 96.5, 97.25]).trades[0]!;
    expect(t.exit).toMatchObject({bar: 2, price: 96.75, reason: 'stop', how: 'gap', decidedBy: 'path'});
  });

  it('a gap through a target fills at the open, better than the target, with no slippage', () => {
    const t = held([`${DAY} 12:00`, 103, 103.5, 102.75, 103.25]).trades[0]!;
    expect(t.exit).toMatchObject({bar: 2, price: 103, reason: 'target', how: 'gap'});
  });

  it('a gap through an entry stop enters at the open', () => {
    const r = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 101.5, 101.75, 101.25, 101.5]], {0: resting([{side: 'long', type: 'stop', price: 101}])}, SLIP);
    expect(r.trades[0]!.entry).toMatchObject({bar: 1, price: 101.75, reason: 'stop', how: 'gap'});
  });

  it('a short trade on bid data is stopped when the ask reaches the stop, though the bid stays below it', () => {
    const rows: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 100.25, 99.75, 100], [`${DAY} 12:00`, 100, 100.5, 99.75, 100.25]];
    const bid = run(FX, rows, {0: market('short', 101)}, profileWith({}, {spread: 0.5}));
    const t = bid.trades[0]!;
    expect(t.entry.price).toBe(100);
    expect(t.exit).toMatchObject({bar: 2, price: 101, reason: 'stop', how: 'touch'});
    expect([t.gross, t.spreadPaid]).toEqual([-1, 0.5]);
    // On mid data only half the spread is on the ask side, which the bar does not reach.
    const mid = run(FX, rows, {0: market('short', 101)}, profileWith({prices: 'mid'}, {spread: 0.5}));
    expect(mid.trades[0]!.entry.price).toBe(99.75);
    expect(mid.trades[0]!.exit.reason).toBe('end of data');
  });
});

describe('a gap in the shorter bars of a replay', () => {
  // The hour is replayed through its minutes, and a minute is missing. An order between the
  // close before the gap and the open after it fills at its own price, as it does in an hour
  // that needs no replay; the rule for a gap is for the opens of the run's own bars.
  const minutesOf = (rows: Row[]) => [{bars: barsOf(FX, rows) as Bars, timeframe: 'M1' as const, source: 'minutes'}];
  const HOUR: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 102.5, 98.75, 102.25]];

  it('a target across a missing minute fills at the target, in an hour that is replayed and in one that is not', () => {
    // 11:01 closes at 101.5, there is no 11:02, and 11:03 opens at 102.5, past the target at 102.
    const minutes: Row[] = [
      [`${DAY} 11:00`, 100, 100.5, 99.5, 100.25],
      [`${DAY} 11:01`, 100.25, 101.5, 100.25, 101.5],
      [`${DAY} 11:03`, 102.5, 102.5, 102, 102.25],
      [`${DAY} 11:04`, 102.25, 102.25, 98.75, 99],
      [`${DAY} 11:05`, 99, 102.25, 99, 102.25],
    ];
    // The stop at 99 is in the hour too, so the hour is ambiguous and is replayed.
    const replayed = run(FX, HOUR, {0: market('long', 99, 102)}, PLAIN, {levels: minutesOf(minutes)});
    expect(replayed.counts).toMatchObject({ambiguousBars: 1, byFinerBars: 1, byRule: 0});
    expect(replayed.trades[0]!.exit).toMatchObject({t: at(FX, `${DAY} 11:03`), price: 102, reason: 'target', how: 'touch', decidedBy: 'finer bars', timeframe: 'M1'});
    // With the stop out of the hour's reach, the hour is decided by its path: the same fill.
    const plain = run(FX, HOUR, {0: market('long', 98, 102)}, PLAIN, {levels: minutesOf(minutes)});
    expect(plain.counts.ambiguousBars).toBe(0);
    expect(plain.trades[0]!.exit).toMatchObject({price: 102, reason: 'target', how: 'touch', decidedBy: 'path'});
  });

  it('a stop across a missing minute fills at the stop less slippage, not at the open after the gap', () => {
    // 11:00 closes at 99.5, there is no 11:01, and 11:02 opens at 98.75, past the stop at 99.
    const minutes: Row[] = [
      [`${DAY} 11:00`, 100, 100.5, 99.5, 99.5],
      [`${DAY} 11:02`, 98.75, 99, 98.75, 99],
      [`${DAY} 11:03`, 99, 102.5, 99, 102.25],
    ];
    const r = run(FX, HOUR, {0: market('long', 99, 102)}, profileWith({}, {slippage: 0.25}), {levels: minutesOf(minutes)});
    expect(r.trades[0]!.entry.price).toBe(100.25);
    expect(r.trades[0]!.exit).toMatchObject({t: at(FX, `${DAY} 11:02`), price: 98.75, reason: 'stop', how: 'touch', decidedBy: 'finer bars'});
  });

  it('a resting entry across a missing minute fills at its own price, and its exits follow from there', () => {
    // 11:00 closes at 100.75, there is no 11:01, and 11:02 opens at 101.5, past the buy stop at 101.
    const hour: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 102.5, 99.5, 102]];
    const minutes: Row[] = [
      [`${DAY} 11:00`, 100, 100.75, 99.5, 100.75],
      [`${DAY} 11:02`, 101.5, 102.5, 101.25, 102],
    ];
    const order = resting([{side: 'long', type: 'stop', price: 101, stop: {distance: 0.75}, target: {distance: 1.25}}]);
    const r = run(FX, hour, {0: order}, PLAIN, {levels: minutesOf(minutes)});
    expect(r.counts).toMatchObject({ambiguousBars: 1, byFinerBars: 1, byRule: 0});
    // The stop and the target are measured from 101, not from the open after the gap.
    expect(r.trades[0]!.entry).toMatchObject({t: at(FX, `${DAY} 11:02`), price: 101, reason: 'stop', how: 'touch', decidedBy: 'finer bars'});
    expect([r.trades[0]!.stop, r.trades[0]!.target]).toEqual([100.25, 102.25]);
    expect(r.trades[0]!.exit).toMatchObject({price: 102.25, reason: 'target', how: 'touch'});
  });

  it('a gap at the hour’s own open still fills at that open, whatever the first minute there is', () => {
    // The hour opens at 101.5, past the buy stop at 101. Its first minute is missing.
    const hour: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 101.5, 103, 100, 102]];
    const minutes: Row[] = [
      [`${DAY} 11:01`, 101.75, 103, 101.75, 102.75],
      [`${DAY} 11:02`, 102.75, 102.75, 100, 100.25],
      [`${DAY} 11:03`, 100.25, 102, 100.25, 102],
    ];
    const order = resting([{side: 'long', type: 'stop', price: 101, stop: {price: 100.5}, target: {price: 102.5}}]);
    const r = run(FX, hour, {0: order}, profileWith({}, {slippage: 0.25}), {levels: minutesOf(minutes)});
    expect(r.trades[0]!.entry).toMatchObject({t: at(FX, `${DAY} 11:00`), price: 101.75, reason: 'stop', how: 'gap', decidedBy: 'path', timeframe: 'H1'});
    expect(r.trades[0]!.exit).toMatchObject({t: at(FX, `${DAY} 11:01`), price: 102.5, reason: 'target', how: 'touch', decidedBy: 'finer bars'});
  });

  it('a run on the minutes themselves applies the rule for a gap at each of their opens', () => {
    // The same minutes as the first case, as the bars of the run: 11:03 is one of its own opens.
    const minutes: Row[] = [
      [`${DAY} 11:00`, 100, 100.5, 99.5, 100.25],
      [`${DAY} 11:01`, 100.25, 101.5, 100.25, 101.5],
      [`${DAY} 11:03`, 102.5, 102.5, 102, 102.25],
    ];
    const r = run(FX, minutes, {0: market('long', 99, 102)}, PLAIN, {timeframe: 'M1'});
    expect(r.trades[0]!.exit).toMatchObject({price: 102.5, reason: 'target', how: 'gap'});
  });
});

describe('an exit at the end of the session', () => {
  const ROWS: Row[] = [
    [`${DAY} 13:00`, 100, 100.5, 99.5, 100],
    [`${DAY} 14:00`, 100, 100.75, 99.75, 100.5],
    [`${DAY} 15:00`, 100.5, 101, 100.25, 100.75],
    [`${DAY} 16:00`, 100.75, 105.5, 100.5, 101],
    ['2026-03-02 17:00', 101, 105.5, 100.75, 101.25], // Tuesday's first bar
    ['2026-03-02 18:00', 101.25, 101.5, 101, 101.25],
  ];
  const DAY_END = profileWith({flat: 'dayEnd'}, {slippage: 0.25});

  it('with flat at the day end, the trade closes at the close of the 16:00 bar', () => {
    const t = run(FX, ROWS, {0: market('long')}, DAY_END).trades[0]!;
    expect(t.exit).toMatchObject({bar: 3, t: at(FX, `${DAY} 17:00`), price: 100.75, reason: 'forced', how: 'close'});
  });

  it('an hour before, it closes at the 15:00 bar, and a resting entry is cancelled with it', () => {
    const early = profileWith({flat: 'dayEnd', flatMinutesBefore: 60});
    expect(run(FX, ROWS, {0: market('long')}, early).trades[0]!.exit).toMatchObject({bar: 2, price: 100.75, reason: 'forced'});
    // Resting from 14:00 for five bars at 105, which the 16:00 and 17:00 bars reach.
    expect(run(FX, ROWS, {1: resting([{side: 'long', type: 'stop', price: 105}], 5)}, early).trades).toEqual([]);
    expect(run(FX, ROWS, {1: resting([{side: 'long', type: 'stop', price: 105}], 5)}, PLAIN).trades[0]!.entry.bar).toBe(3);
  });

  it('an entry decided on the last bar fills at the next day’s first open', () => {
    const t = run(FX, ROWS, {3: market('long')}, profileWith({flat: 'dayEnd'})).trades[0]!;
    expect(t.entry).toMatchObject({bar: 4, price: 101, reason: 'market'});
  });

  it('held through, financing is charged one day overnight and three over a weekend', () => {
    const cost = profileWith({}, {financing: {long: 0.125, short: 0.0625}});
    expect(run(FX, ROWS, {0: market('long')}, cost).trades[0]!.financing).toBe(0.125);
    const weekend: Row[] = [
      ['2026-03-06 15:00', 100, 100.5, 99.5, 100],
      ['2026-03-06 16:00', 100, 100.5, 99.5, 100],
      ['2026-03-08 17:00', 100, 100.5, 99.5, 100],
      ['2026-03-08 18:00', 100, 100.5, 99.5, 100],
    ];
    const t = run(FX, weekend, {0: market('long')}, cost).trades[0]!;
    expect([t.financing, t.net]).toEqual([0.375, -0.375]);
    expect(run(FX, weekend, {0: market('short')}, cost).trades[0]!.financing).toBe(0.1875);
  });
});

describe('a holiday', () => {
  // Gold stops at 13:45 New York on 24 December; 25 December does not trade; the 26 December
  // trading day opens at 18:00 on the 25th.
  const ROWS: Row[] = [
    ['2025-12-24 11:00', 100, 100.5, 99.5, 100],
    ['2025-12-24 12:00', 100, 100.5, 99.5, 99.5],
    ['2025-12-24 13:00', 99.5, 99.75, 98.75, 99],
    ['2025-12-24 15:00', 99, 99, 97, 98], // a stray quote after the early close
    ['2025-12-25 10:00', 98, 98, 96, 97], // a stray quote on the holiday
    ['2025-12-25 18:00', 97.5, 98.5, 97.25, 98.25],
    ['2025-12-25 19:00', 98.25, 98.5, 98, 98.25],
  ];

  it('with flat at the day end, the trade closes at the 13:00 bar’s close, because of the 13:45 early close', () => {
    const t = run(METALS, ROWS, {0: market('long', 98)}, profileWith({flat: 'dayEnd'})).trades[0]!;
    expect(t.exit).toMatchObject({bar: 2, t: at(METALS, '2025-12-24 14:00'), price: 99, reason: 'forced', how: 'close'});
  });

  it('flat before a day that does not trade closes there too', () => {
    expect(run(METALS, ROWS, {0: market('long', 98)}, profileWith({flat: 'weekEnd'})).trades[0]!.exit).toMatchObject({bar: 2, reason: 'forced'});
  });

  it('held through, the stray quotes fill nothing, the stop fills at the first open after, and financing is two days', () => {
    const r = run(METALS, ROWS, {0: market('long', 98)}, profileWith({}, {financing: {long: 0.125, short: 0}}));
    const t = r.trades[0]!;
    expect(t.exit).toMatchObject({bar: 5, price: 97.5, reason: 'stop', how: 'gap'});
    expect(t.financing).toBe(0.25);
    expect(r.counts.closedBars).toBe(2);
  });

  it('when the data ends on a stray quote, the trade closes at the last bar the exchange was open for', () => {
    // The rows cut after the 15:00 quote, which comes after the early close.
    const r = run(METALS, ROWS.slice(0, 4), {0: market('long')});
    expect(r.trades[0]!.exit).toMatchObject({bar: 2, t: at(METALS, '2025-12-24 14:00'), price: 99, reason: 'end of data', how: 'close'});
    expect([r.trades[0]!.bars, r.counts.closedBars]).toEqual([2, 1]);
    expect(path(r).slice(-3)).toEqual(['2 open 99.5', '2 close 99', '2 exit 99']);
  });

  it('a market order decided on the last bar before the holiday fills at the first open after it', () => {
    expect(run(METALS, ROWS, {2: market('long')}).trades[0]!.entry).toMatchObject({bar: 5, t: at(METALS, '2025-12-25 18:00'), price: 97.5});
  });
});

describe('the gold daily break', () => {
  const ROWS: Row[] = [
    ['2026-03-03 15:00', 100, 100.5, 99.5, 100],
    ['2026-03-03 16:00', 100, 100.25, 98.25, 98.5],
    ['2026-03-03 17:00', 98.5, 98.5, 97, 97.75], // a stray quote in the pause
    ['2026-03-03 18:00', 97.75, 98.25, 97.5, 98],
    ['2026-03-03 19:00', 98, 98.5, 97.75, 98.25],
  ];

  it('a market order decided at the 16:00 close fills at the 18:00 open, skipping the stray 17:00 quote', () => {
    const r = run(METALS, ROWS, {1: market('long')});
    expect(r.trades[0]!.entry).toMatchObject({bar: 3, price: 97.75});
    expect(r.counts.closedBars).toBe(1);
  });

  it('a stop gapped through across the pause fills at the 18:00 open', () => {
    expect(run(METALS, ROWS, {0: market('long', 98)}).trades[0]!.exit).toMatchObject({bar: 3, price: 97.75, reason: 'stop', how: 'gap'});
  });

  it('with flat at the day end, the trade closes at the 16:00 close', () => {
    expect(run(METALS, ROWS, {0: market('long', 98)}, profileWith({flat: 'dayEnd'})).trades[0]!.exit).toMatchObject({bar: 1, t: at(METALS, '2026-03-03 17:00'), price: 98.5, reason: 'forced'});
  });

  it('on the FX calendar, which has no pause, the 17:00 bar fills', () => {
    expect(run(FX, ROWS, {1: market('long')}).trades[0]!.entry).toMatchObject({bar: 2, price: 98.5});
    expect(run(FX, ROWS, {0: market('long', 98)}).trades[0]!.exit).toMatchObject({bar: 2, price: 98, reason: 'stop', how: 'touch'});
  });
});

describe('a limit entry', () => {
  const SLIP = profileWith({}, {slippage: 0.25});
  const limit = (side: 'long' | 'short', price: number, stop?: number, target?: number): Instruction => resting([{side, type: 'limit', price, stop: level(stop), target: level(target)}]);

  it('a buy limit below the open fills at its own price when the bar falls to it, with no slippage', () => {
    const r = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 100.25, 99.25, 99.75]], {0: limit('long', 99.5)}, SLIP);
    const t = r.trades[0]!;
    expect(t.entry).toMatchObject({bar: 1, price: 99.5, reason: 'limit', how: 'touch', decidedBy: 'path'});
    // The only slippage is on the close at the end of the data: 99.75 less 0.25.
    expect(t.exit).toMatchObject({price: 99.5, reason: 'end of data'});
    expect([t.slippagePaid, r.counts.ambiguousBars]).toEqual([0.25, 0]);
  });

  it('it does not fill when the bar stays above it', () => {
    expect(run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 100.25, 99.75, 100]], {0: limit('long', 99.5)}).trades).toEqual([]);
  });

  it('a sell limit above the open fills at its own price when the bar rises to it', () => {
    const t = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 100.75, 99.75, 100.25]], {0: limit('short', 100.5)}, SLIP).trades[0]!;
    expect(t.side).toBe('short');
    expect(t.entry).toMatchObject({bar: 1, price: 100.5, reason: 'limit', how: 'touch'});
    expect(run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 100.25, 99.75, 100]], {0: limit('short', 100.5)}).trades).toEqual([]);
  });

  it('a limit the open is already past fills at the open, better than its level', () => {
    const long = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 99, 99.25, 98.75, 99]], {0: limit('long', 99.5)}, SLIP).trades[0]!;
    expect(long.entry).toMatchObject({price: 99, reason: 'limit', how: 'gap'});
    const short = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 101, 101.25, 100.75, 101]], {0: limit('short', 100.5)}, SLIP).trades[0]!;
    expect(short.entry).toMatchObject({price: 101, reason: 'limit', how: 'gap'});
  });

  it('on bid data a buy limit waits for the ask, so the bid must fall a spread below it; a sell limit fills on the bid', () => {
    const spread = profileWith({}, {spread: 0.5});
    const rows = (low: number): Row[] => [OPEN_ROW, [`${DAY} 11:00`, 100, 100.25, low, 99.75]];
    expect(run(FX, rows(99.25), {0: limit('long', 99.5)}, spread).trades).toEqual([]);
    expect(run(FX, rows(99), {0: limit('long', 99.5)}, spread).trades[0]!.entry).toMatchObject({price: 99.5, how: 'touch'});
    expect(run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 100.5, 99.75, 100.25]], {0: limit('short', 100.5)}, spread).trades[0]!.entry.price).toBe(100.5);
  });

  it('a buy limit whose stop is further down the same bar is stopped, and no rule is needed', () => {
    const r = run(FX, [OPEN_ROW, [`${DAY} 11:00`, 100, 100.25, 98.25, 99]], {0: limit('long', 99.5, 98.5)});
    expect(r.trades[0]!.entry).toMatchObject({price: 99.5, decidedBy: 'path'});
    expect(r.trades[0]!.exit).toMatchObject({bar: 1, price: 98.5, reason: 'stop', how: 'touch', decidedBy: 'path'});
    expect(r.counts.ambiguousBars).toBe(0);
  });
});

describe('instructions', () => {
  const ROWS: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 100.5, 99.75, 100.25], [`${DAY} 12:00`, 100.5, 101.25, 100.25, 101], [`${DAY} 13:00`, 101, 101.5, 100.75, 101.25]];

  it('exit closes the position at the next open, as a market fill with slippage', () => {
    const r = run(FX, ROWS, {0: market('long'), 1: {kind: 'exit'}}, profileWith({}, {slippage: 0.25}));
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0]!.entry).toMatchObject({bar: 1, price: 100.25});
    expect(r.trades[0]!.exit).toMatchObject({bar: 2, price: 100.25, reason: 'market', how: 'open', decidedBy: 'path'});
    expect(r.trades[0]!.slippagePaid).toBe(0.5);
  });

  it('exit while flat does nothing, and a later entry still fills', () => {
    const r = run(FX, ROWS, {0: {kind: 'exit'}, 1: market('long')});
    expect(r.trades.map(t => [t.entry.bar, t.exit.reason])).toEqual([[2, 'end of data']]);
  });

  it('cancel drops a resting entry before the bar that would have filled it', () => {
    const order = resting([{side: 'long', type: 'stop', price: 101}], 5);
    expect(run(FX, ROWS, {0: order}).trades[0]!.entry).toMatchObject({bar: 2, price: 101});
    expect(run(FX, ROWS, {0: order, 1: {kind: 'cancel'}}).trades).toEqual([]);
  });

  it('cancel leaves an open position alone', () => {
    const r = run(FX, ROWS, {0: market('long'), 1: {kind: 'cancel'}});
    expect(r.trades.map(t => [t.entry.bar, t.exit.bar, t.exit.reason])).toEqual([[1, 3, 'end of data']]);
  });
});

describe('a commission', () => {
  it('is charged on each fill for each unit, and comes off the net result, not the gross', () => {
    const rows: Row[] = [OPEN_ROW, [`${DAY} 11:00`, 100, 102.5, 99.75, 102.25]];
    const order: Instruction = {kind: 'enter', orders: [{side: 'long', type: 'market', target: {price: 102}, size: 2}]};
    const t = run(FX, rows, {0: order}, profileWith({}, {commission: 0.125})).trades[0]!;
    expect([t.gross, t.commission, t.net]).toEqual([4, 0.5, 3.5]);
  });
});

describe('flat at every stop', () => {
  // An exchange that pauses from 12:00 to 13:00 each day, which none of the shipped ones does in mid-day.
  const PAUSE = new Calendar({id: 'pause', name: 'A midday pause', timezone: 'UTC', dayStart: '00:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], breaks: [{from: '12:00', to: '13:00'}]});
  const ROWS: Row[] = [
    [`${DAY} 09:00`, 100, 100.5, 99.5, 100],
    [`${DAY} 10:00`, 100, 100.75, 99.75, 100.5],
    [`${DAY} 11:00`, 100.5, 101, 100.25, 100.75],
    [`${DAY} 13:00`, 101, 101.5, 100.75, 101.25],
    [`${DAY} 14:00`, 101.25, 101.75, 101, 101.5],
    [`${DAY} 15:00`, 101.5, 102, 101.25, 101.75],
  ];
  const steps = {0: market('long'), 3: market('long')};
  const trades = (r: SimResult) => r.trades.map(t => [t.entry.bar, t.exit.bar, t.exit.price, t.exit.reason]);

  it('everyStop closes at the last bar before the pause, where dayEnd holds through it', () => {
    const every = run(PAUSE, ROWS, steps, profileWith({flat: 'everyStop'}));
    // Out at the 11:00 bar's close, timed 12:00; the entry decided at the 13:00 close is a new trade.
    expect(trades(every)).toEqual([
      [1, 2, 100.75, 'forced'],
      [4, 5, 101.75, 'end of data'],
    ]);
    expect(every.trades[0]!.exit).toMatchObject({t: at(PAUSE, `${DAY} 12:00`), how: 'close'});
    // With dayEnd the first trade is still open at 13:00, so the second entry is ignored.
    expect(trades(run(PAUSE, ROWS, steps, profileWith({flat: 'dayEnd'})))).toEqual([[1, 5, 101.75, 'end of data']]);
  });

  it('a resting entry is cancelled at the pause too', () => {
    const order = resting([{side: 'long', type: 'stop', price: 101.25}], 5);
    expect(run(PAUSE, ROWS, {1: order}, profileWith({flat: 'everyStop'})).trades).toEqual([]);
    expect(run(PAUSE, ROWS, {1: order}, profileWith({flat: 'dayEnd'})).trades[0]!.entry).toMatchObject({bar: 3, price: 101.25});
  });
});

describe('the sample data', () => {
  // Gold's H1 bars over the months its M1 file covers.
  const m1 = sample('XAUUSD-M1-2026-08-to-2026-10');
  const h1 = sample('XAUUSD-H1-2025-11-to-2026-10');
  const all = resample(h1.bars, METALS, 'H1', 'H1').bars;
  const from = all.t.findIndex(t => t >= m1.bars.t[0]!);
  const bars: SessionBars = {t: all.t.slice(from), o: all.o.slice(from), h: all.h.slice(from), l: all.l.slice(from), c: all.c.slice(from), v: all.v.slice(from), d: all.d.slice(from)};

  it('M1 bars settle most ambiguous bars of gold H1, leaving the rule only minutes that span both levels, and the run repeats exactly', () => {
    // Random entries on about one bar in seven while flat, with a stop and target 0.4 of a bar's range away.
    const decide: SimOptions['decide'] = (i, position) => {
      if (position.side !== 'flat') return null;
      const rng = Rng.forStep(7, i);
      if (rng.nextF64() >= 0.15) return null;
      const distance = Math.max(0.4 * (bars.h[i]! - bars.l[i]!), 0.5);
      return {kind: 'enter', orders: [{side: rng.nextF64() < 0.5 ? 'long' : 'short', type: 'market', stop: {distance}, target: {distance}}]};
    };
    const options: SimOptions = {bars, calendar: METALS, timeframe: 'H1', symbol: 'XAUUSD', profile: PLAIN, decide};
    let started = performance.now();
    const alone = simulate(options);
    const aloneMs = performance.now() - started;
    started = performance.now();
    const withM1 = simulate({...options, levels: [{bars: m1.bars, timeframe: 'M1', source: 'XAUUSD-M1'}], tickSize: 0.01});
    const withMs = performance.now() - started;
    console.log(`XAUUSD H1 ${bars.t.length} bars: alone ${JSON.stringify(alone.counts)} in ${aloneMs.toFixed(0)} ms; with M1 ${JSON.stringify(withM1.counts)} in ${withMs.toFixed(0)} ms`);

    // The figures docs/simulator.md gives for this run.
    expect(alone.counts).toMatchObject({bars: 1493, ambiguousBars: 36, byFinerBars: 0, mixed: 0, byRule: 36, byLevel: {}});
    expect(withM1.counts).toMatchObject({bars: 1493, ambiguousBars: 36, byFinerBars: 31, mixed: 5, byRule: 0, byLevel: {M1: 36}});
    // Bars the rule still has a hand in: those M1 did not cover, and those with a minute inside that the rule decided.
    expect(withM1.counts.byRule + withM1.counts.mixed).toBeLessThan(alone.counts.byRule / 5);
    // What the rule still decides are minutes that reach both the stop and the target.
    const minute = new Map(m1.bars.t.map((t, j) => [t, j]));
    for (const t of withM1.trades.filter(x => x.ambiguous)) {
      for (const f of [t.entry, t.exit].filter(x => x.decidedBy === 'rule')) {
        expect(f.timeframe).toBe('M1');
        const j = minute.get(f.t)!;
        expect(m1.bars.h[j]!).toBeGreaterThanOrEqual(Math.max(t.stop!, t.target!));
        expect(m1.bars.l[j]!).toBeLessThanOrEqual(Math.min(t.stop!, t.target!));
      }
    }
    // Up to the first trade the rule decided, the two runs are the same trade for trade.
    const first = alone.trades.findIndex(t => t.ambiguous);
    expect(first).toBeGreaterThan(0);
    expect(withM1.trades.slice(0, first)).toEqual(alone.trades.slice(0, first));
    expect(simulate(options)).toEqual(alone);
  });

  it('with stop and limit entries, a bar that fills an entry and reaches both its exits is never decided by its path', () => {
    // As above, but a third of the entries each are market, stop and limit orders. A resting
    // entry sits a quarter of the bar's range from its close and waits two bars.
    const decide: SimOptions['decide'] = (i, position) => {
      if (position.side !== 'flat') return null;
      const rng = Rng.forStep(11, i);
      if (rng.nextF64() >= 0.15) return null;
      const range = Math.max(bars.h[i]! - bars.l[i]!, 1.25);
      const distance = 0.4 * range;
      const side = rng.nextF64() < 0.5 ? 'long' : 'short';
      const type = (['market', 'stop', 'limit'] as const)[Math.floor(rng.nextF64() * 3)]!;
      if (type === 'market') return {kind: 'enter', orders: [{side, type, stop: {distance}, target: {distance}}]};
      // A stop entry is beyond the close in the trade's direction; a limit entry is behind it.
      const above = (type === 'stop') === (side === 'long');
      const price = Math.round((bars.c[i]! + (above ? 0.25 : -0.25) * range) * 100) / 100;
      return {kind: 'enter', orders: [{side, type, price, stop: {distance}, target: {distance}}], validBars: 2};
    };
    const options: SimOptions = {bars, calendar: METALS, timeframe: 'H1', symbol: 'XAUUSD', profile: PLAIN, decide};
    const alone = simulate(options);
    const withM1 = simulate({...options, levels: [{bars: m1.bars, timeframe: 'M1', source: 'XAUUSD-M1'}], tickSize: 0.01});

    // An entry filled at its level inside a bar that also reaches its stop and its target.
    const both = (r: SimResult) =>
      r.trades.filter(t => t.entry.reason !== 'market' && t.entry.how === 'touch' && bars.h[t.entry.bar]! >= Math.max(t.stop!, t.target!) && bars.l[t.entry.bar]! <= Math.min(t.stop!, t.target!));
    expect(both(alone).map(t => t.entry.decidedBy)).toEqual(both(alone).map(() => 'rule'));
    expect(both(withM1).filter(t => t.entry.decidedBy === 'path')).toEqual([]);
    expect([both(alone).length, alone.trades.filter(t => t.entry.reason !== 'market').length, alone.trades.length]).toEqual([31, 112, 192]);

    // The figures docs/simulator.md gives for this run.
    expect(alone.counts).toMatchObject({ambiguousBars: 77, byFinerBars: 0, mixed: 0, byRule: 77, byLevel: {}, trades: 192, ambiguousTrades: 76});
    expect(withM1.counts).toMatchObject({ambiguousBars: 78, byFinerBars: 77, mixed: 1, byRule: 0, byLevel: {M1: 78}, trades: 189, ambiguousTrades: 1});
    expect(simulate(options)).toEqual(alone);
  });
});
