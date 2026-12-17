import {describe, expect, it} from 'vitest';
import {type Bars, type Calendar, resample, type SessionBars, type Timeframe} from '@latticine/core';
import {
  barPath,
  coverOf,
  type Instruction,
  levelsWithin,
  nearestHighFirst,
  type PathLevel,
  pathClasses,
  type Profile,
  parseProfile,
  ruleTakesHighFirst,
  simulate,
  type SimResult,
  toleranceFor,
  type Walk,
} from '../src/index.ts';
import {calendar, sample} from './fixtures.ts';
import {readFileSync} from 'node:fs';

const FX = calendar('fx-new-york');
const METALS = calendar('metals-new-york');
const PLAIN = parseProfile(JSON.parse(readFileSync(new URL('../../../profiles/default.json', import.meta.url), 'utf8')));
const DAY = '2026-03-02'; // a Monday, New York winter time

type Row = [string, number, number, number, number];

/** UTC seconds for a wall-clock time in the calendar's zone, "2026-03-02 11:01:30". */
function at(cal: Calendar, text: string): number {
  const wall = Date.parse(`${text.replace(' ', 'T')}${text.length > 16 ? '' : ':00'}Z`);
  let u = wall;
  for (let k = 0; k < 3; k++) u = wall - (cal.local(u) - u);
  return u / 1000;
}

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

const level = (timeframe: Timeframe, rows: Row[]): PathLevel => ({timeframe, bars: barsOf(FX, rows) as Bars, source: `${timeframe} rows`});
const market = (stop: number, target: number): Instruction => ({kind: 'enter', orders: [{side: 'long', type: 'market', stop: {price: stop}, target: {price: target}}]});
const withRule = (ambiguity: Profile['ambiguity']): Profile => ({...PLAIN, ambiguity});

// The hour 11:00 spans both a stop at 98 and a target at 102, and so does its minute 11:01.
const HOURS: Row[] = [
  [`${DAY} 10:00`, 100, 100.5, 99.5, 100],
  [`${DAY} 11:00`, 100, 102.5, 97.5, 100.5],
];
const MINUTES: Row[] = [
  [`${DAY} 11:00`, 100, 101, 99.5, 100.5],
  [`${DAY} 11:01`, 100.5, 102.5, 97.5, 100],
  [`${DAY} 11:02`, 100, 100.75, 99.75, 100.5],
];
// Inside 11:01, the seconds reach the target first.
const SECONDS: Row[] = [
  [`${DAY} 11:01:00`, 100.5, 102.5, 100.5, 102.25],
  [`${DAY} 11:01:01`, 102.25, 102.25, 97.5, 98],
  [`${DAY} 11:01:02`, 98, 100, 98, 100],
];

function run(levels: PathLevel[], profile: Profile = PLAIN, tickSize?: number): SimResult {
  return simulate({bars: barsOf(FX, HOURS), calendar: FX, timeframe: 'H1', symbol: 'TEST', profile, decide: i => (i === 0 ? market(98, 102) : null), levels, tickSize});
}

describe('settling a bar through levels of shorter bars', () => {
  it('reads an ambiguous minute through its seconds', () => {
    const r = run([level('M1', MINUTES), level('S1', SECONDS)]);
    expect(r.trades[0]!.exit).toMatchObject({price: 102, reason: 'target', decidedBy: 'finer bars', timeframe: 'S1', t: at(FX, `${DAY} 11:01:00`)});
    expect(r.trades[0]!.ambiguous).toBe(false);
    expect(r.counts).toMatchObject({ambiguousBars: 1, byFinerBars: 1, mixed: 0, byRule: 0, byLevel: {M1: 1}});
    // The order the levels are given in does not matter.
    expect(run([level('S1', SECONDS), level('M1', MINUTES)])).toEqual(r);
  });

  it('leaves a minute with no seconds to the rule, and calls the bar mixed', () => {
    const r = run([level('M1', MINUTES)]);
    expect(r.trades[0]!.exit).toMatchObject({price: 98, reason: 'stop', decidedBy: 'rule', timeframe: 'M1', t: at(FX, `${DAY} 11:01`)});
    expect(r.trades[0]!.ambiguous).toBe(true);
    expect(r.counts).toMatchObject({byFinerBars: 0, mixed: 1, byRule: 0, byLevel: {M1: 1}});
    // Seconds that miss the minute's high do not cover it either.
    const short = SECONDS.map(([t, o, h, l, c], k): Row => [t, o, k === 0 ? 102.25 : h, l, c]);
    expect(run([level('M1', MINUTES), level('S1', short)]).counts).toMatchObject({mixed: 1});
    // Nor do seconds that miss its low.
    const shallow = SECONDS.map(([t, o, h, l, c], k): Row => [t, o, h, k === 1 ? 97.75 : l, c]);
    expect(run([level('M1', MINUTES), level('S1', shallow)]).counts).toMatchObject({mixed: 1});
  });

  it('allows a gap when the extremes are still there', () => {
    const r = run([level('M1', [MINUTES[1]!, MINUTES[2]!]), level('S1', SECONDS)]);
    expect(r.counts).toMatchObject({byFinerBars: 1, byLevel: {M1: 1}});
  });

  it('goes to the next level down when the extremes fall in a gap', () => {
    // No 11:01 minute, so the minutes miss the hour's high and low; the seconds reach both.
    const r = run([level('M1', [MINUTES[0]!, MINUTES[2]!]), level('S1', SECONDS)]);
    expect(r.counts).toMatchObject({byFinerBars: 1, byLevel: {S1: 1}});
    expect(r.trades[0]!.exit).toMatchObject({reason: 'target', timeframe: 'S1'});
    // And to the rule when no level reaches them.
    expect(run([level('M1', [MINUTES[0]!, MINUTES[2]!])]).counts).toMatchObject({byRule: 1, mixed: 0, byLevel: {}});
  });

  it('counts a level as covering within half a tick, and not beyond', () => {
    const nudged = (h: number) => MINUTES.map(([t, o, hi, l, c], k): Row => [t, o, k === 1 ? h : hi, l, c]);
    expect(run([level('M1', nudged(102.495))], PLAIN, 0.01).counts).toMatchObject({mixed: 1, byRule: 0});
    expect(run([level('M1', nudged(102.494))], PLAIN, 0.01).counts).toMatchObject({mixed: 0, byRule: 1});
    // Exactly, when the tick is not known.
    expect(run([level('M1', nudged(102.499))]).counts).toMatchObject({byRule: 1});
    expect(toleranceFor(undefined)).toBeLessThan(1e-9);
  });

  it('finds the coarsest level that covers', () => {
    const levels = [level('M1', MINUTES), level('S1', SECONDS)];
    const [t, close] = [at(FX, `${DAY} 11:00`), at(FX, `${DAY} 12:00`)];
    expect(coverOf(levels, 0, t, close, 102.5, 97.5, 1e-12)).toEqual({level: 0, lo: 0, hi: 3});
    expect(coverOf(levels, 1, t, close, 102.5, 97.5, 1e-12)).toEqual({level: 1, lo: 0, hi: 3});
    expect(coverOf(levels, 0, t, close, 102.6, 97.5, 1e-12)).toBeNull();
    expect(coverOf(levels, 0, t, close, 102.5, 97.4, 1e-12)).toBeNull();
  });
});

describe('the nearest rule', () => {
  it('takes the extreme nearer the open first, and on a tie goes by the close', () => {
    expect(nearestHighFirst(100, 101, 97, 100)).toBe(true);
    expect(nearestHighFirst(100, 103, 99, 100)).toBe(false);
    expect(nearestHighFirst(100, 101, 99, 99.5)).toBe(true);
    expect(nearestHighFirst(100, 101, 99, 100.5)).toBe(false);
    const walk = {value: 0} as Walk;
    expect(ruleTakesHighFirst('nearest', walk, walk, 100, 101, 97, 100, () => 0)).toBe(true);
  });

  it('decides an ambiguous bar in a run', () => {
    // The hour opens at 100; its low, 97.5, is as far as its high, 102.5, and it closes above the open: low first.
    expect(run([], withRule('nearest')).trades[0]!.exit).toMatchObject({reason: 'stop', decidedBy: 'rule'});
    const nearHigh: Row[] = [HOURS[0]!, [`${DAY} 11:00`, 100, 102.5, 97, 100.5]];
    const r = simulate({bars: barsOf(FX, nearHigh), calendar: FX, timeframe: 'H1', symbol: 'TEST', profile: withRule('nearest'), decide: i => (i === 0 ? market(98, 102) : null)});
    expect(r.trades[0]!.exit).toMatchObject({reason: 'target', decidedBy: 'rule'});
  });
});

describe('the path of one bar, for the view', () => {
  const HOUR = {t: at(FX, `${DAY} 11:00`), close: at(FX, `${DAY} 12:00`), o: 100, h: 102.5, l: 97.5, c: 100.5, timeframe: 'H1' as const};

  it('with no shorter bars, is the rule alone, spaced evenly', () => {
    const p = barPath(HOUR, [], 'shortest', 1e-12);
    expect(p.class).toBe('rule');
    expect(p.waypoints.map(w => [w.kind, w.price, w.from, w.estimated, w.t - HOUR.t])).toEqual([
      ['open', 100, 'data', false, 0],
      ['low', 97.5, 'rule', true, 1200],
      ['high', 102.5, 'rule', true, 2400],
      ['close', 100.5, 'data', false, 3600],
    ]);
    expect(p).toMatchObject({levels: [], finest: 'H1', ruled: 1, highFirst: false, highFirstFrom: 'rule'});
    expect(barPath(HOUR, [], 'highFirst', 1e-12).waypoints[1]!.kind).toBe('high');
  });

  it('through minutes and seconds, with the seconds deciding the order', () => {
    const allSeconds: Row[] = [
      [`${DAY} 11:00:00`, 100, 101, 99.5, 100.5],
      ...SECONDS,
      [`${DAY} 11:02:00`, 100, 100.75, 99.75, 100.5],
    ];
    const p = barPath(HOUR, [level('S1', allSeconds), level('M1', MINUTES)], 'shortest', 1e-12, FX);
    expect(p.class).toBe('data');
    expect(p.levels).toEqual([
      {timeframe: 'M1', source: 'M1 rows', bars: 3, covered: 3, missing: 57},
      {timeframe: 'S1', source: 'S1 rows', bars: 5, covered: 0, missing: 175},
    ]);
    expect(p.finest).toBe('S1');
    // The high is in the first second of 11:01 and the low in the next: high first, from the data.
    expect(p).toMatchObject({highFirst: true, highFirstFrom: 'data'});
    // Each second gives its open, two extremes and close.
    expect(p.waypoints).toHaveLength(20);
    expect(p.waypoints[4]).toMatchObject({t: at(FX, `${DAY} 11:01:00`), kind: 'open', price: 100.5, from: 'data', estimated: false, timeframe: 'S1'});
    // That second opens at its low, so its order is known; the next opens at its high.
    expect(p.waypoints.slice(4, 12).map(w => `${w.kind} ${w.price} ${w.from}`)).toEqual([
      'open 100.5 data', 'low 100.5 data', 'high 102.5 data', 'close 102.25 data',
      'open 102.25 data', 'high 102.25 data', 'low 97.5 data', 'close 98 data',
    ]);
    expect(p.ruled).toBe(2); // the first and last seconds, which open between their extremes
  });

  it('is mixed where some minutes have no seconds', () => {
    const p = barPath(HOUR, [level('M1', MINUTES), level('S1', SECONDS)], 'shortest', 1e-12);
    expect(p.class).toBe('mixed');
    expect(p.levels.map(u => [u.timeframe, u.bars, u.covered])).toEqual([
      ['M1', 3, 1],
      ['S1', 3, 0],
    ]);
    expect(pathClasses(barsOf(FX, HOURS), [at(FX, `${DAY} 11:00`), HOUR.close], 'H1', [level('M1', MINUTES), level('S1', SECONDS)], 1e-12)).toEqual(['rule', 'mixed']);
    expect(pathClasses(barsOf(FX, HOURS), [at(FX, `${DAY} 11:00`), HOUR.close], 'H1', [level('M1', MINUTES)], 1e-12)).toEqual(['rule', 'data']);
  });

  it('counts a level as inside a bar from its open up to, not including, its close', () => {
    const one = (time: string) => level('S1', [[time, 1, 1, 1, 1]]);
    expect(levelsWithin([one(`${DAY} 11:00:00`)], HOUR.t, HOUR.close)).toHaveLength(1);
    expect(levelsWithin([one(`${DAY} 11:59:59`)], HOUR.t, HOUR.close)).toHaveLength(1);
    expect(levelsWithin([one(`${DAY} 12:00:00`)], HOUR.t, HOUR.close)).toHaveLength(0);
    expect(levelsWithin([one(`${DAY} 10:59:59`)], HOUR.t, HOUR.close)).toHaveLength(0);
  });

  it('is data when the level below has no bars anywhere in the bar', () => {
    const elsewhere = SECONDS.map(([time, ...ohlc]): Row => [time.replace(DAY, '2026-03-03'), ...ohlc]);
    const p = barPath(HOUR, [level('M1', MINUTES), level('S1', elsewhere)], 'shortest', 1e-12);
    expect(p.class).toBe('data');
    expect(p.finest).toBe('M1');
    expect(p.levels.map(u => u.timeframe)).toEqual(['M1']);
    expect(pathClasses(barsOf(FX, HOURS), [at(FX, `${DAY} 11:00`), HOUR.close], 'H1', [level('M1', MINUTES), level('S1', elsewhere)], 1e-12)).toEqual(['rule', 'data']);
  });

  it('matches the simulator step for step when the rule is shortest', () => {
    // Held through the hour, with only the last minute reaching both levels.
    const minutes: Row[] = [
      [`${DAY} 11:00`, 100, 101, 99, 100.5],
      [`${DAY} 11:01`, 100.5, 101.5, 99.5, 100],
      [`${DAY} 11:02`, 100, 102.5, 97.5, 100.5],
    ];
    const r = run([level('M1', minutes)], withRule('shortest'));
    const sim = r.trades[0]!.path.filter(p => p.bar === 1 && p.kind !== 'entry' && p.kind !== 'exit').map(p => `${p.kind} ${p.price}`);
    const view = barPath(HOUR, [level('M1', minutes)], 'shortest', 1e-12).waypoints.map(w => `${w.kind} ${w.price}`);
    expect(sim).toEqual(view);
  });
});

describe('the sample data', () => {
  it('classes gold H1 through M5 and M1, and AUDUSD M5 through its own M1', () => {
    const xau = {
      h1: sample('XAUUSD-H1-2025-11-to-2026-10'),
      m5: sample('XAUUSD-M5-2026-08-to-2026-10'),
      m1: sample('XAUUSD-M1-2026-08-to-2026-10'),
    };
    const h1 = resample(xau.h1.bars, METALS, 'H1', 'H1').bars;
    const from = h1.t.findIndex(t => t >= xau.m1.bars.t[0]!);
    const bars = {t: h1.t.slice(from), o: h1.o.slice(from), h: h1.h.slice(from), l: h1.l.slice(from), c: h1.c.slice(from), v: h1.v.slice(from)};
    const closes = bars.t.map(t => t + 3600);
    const levels: PathLevel[] = [
      {timeframe: 'M5', bars: xau.m5.bars, source: 'XAUUSD-M5'},
      {timeframe: 'M1', bars: xau.m1.bars, source: 'XAUUSD-M1'},
    ];
    let started = performance.now();
    const classes = pathClasses(bars, closes, 'H1', levels, toleranceFor(0.01));
    const ms = performance.now() - started;
    const count = (c: string) => classes.filter(x => x === c).length;
    console.log(`XAUUSD H1 ${bars.t.length} bars through M5 and M1: data ${count('data')}, mixed ${count('mixed')}, rule ${count('rule')} in ${ms.toFixed(0)} ms`);
    // The files are built from the same minutes, so every hour is covered all the way down.
    expect(count('data')).toBe(bars.t.length);

    const aud = {m5: sample('AUDUSD-M5-2026-08-to-2026-10'), m1: sample('AUDUSD-M1-2026-08-to-2026-10')};
    started = performance.now();
    const audClasses = pathClasses(aud.m5.bars, aud.m5.bars.t.map(t => t + 300), 'M5', [{timeframe: 'M1', bars: aud.m1.bars, source: 'AUDUSD-M1'}], toleranceFor(0.00001));
    const audMs = performance.now() - started;
    const audCount = (c: string) => audClasses.filter(x => x === c).length;
    console.log(`AUDUSD M5 ${aud.m5.bars.t.length} bars through M1: data ${audCount('data')}, mixed ${audCount('mixed')}, rule ${audCount('rule')} in ${audMs.toFixed(0)} ms`);
    expect(audCount('rule')).toBe(0);

    // One hour in full.
    const k = Math.floor(bars.t.length / 2);
    const p = barPath({t: bars.t[k]!, close: closes[k]!, o: bars.o[k]!, h: bars.h[k]!, l: bars.l[k]!, c: bars.c[k]!, timeframe: 'H1'}, levels, 'shortest', toleranceFor(0.01), METALS);
    expect(p.class).toBe('data');
    expect(p.finest).toBe('M1');
    expect(p.levels.map(u => [u.timeframe, u.bars])).toEqual([
      ['M5', 12],
      ['M1', 60],
    ]);
    expect(p.waypoints).toHaveLength(240);
  });
});
