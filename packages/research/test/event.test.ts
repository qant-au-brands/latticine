import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {type Bars, Calendar, parseBarsCsv} from '@latticine/core';
import {
  barShapes,
  binomialCdf,
  buildFrame,
  evaluate,
  eventStudy,
  ExprError,
  forwardReturns,
  minimumOffset,
  offsetFor,
  rebuildBars,
  Rng,
  sampleOf,
  shiftedMean,
  shockSign,
  type Source,
} from '../src/index.ts';
import {sample, utc} from './fixtures.ts';

const UTC = new Calendar({id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00', weekdays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']});
const START = utc(2026, 1, 5);
/** The standard deviation of a synthetic bar's log return. */
const SD = 0.001;
const BP = 10_000;
const THREE_UP = 'C > C[1] and C[1] > C[2] and C[2] > C[3]';
const FLAG_ON = 'FLAG.close > 1.5';

/** Hourly bars from log returns, each opening at the last close, with small fixed wicks. */
function fromReturns(returns: number[], symbol = 'TEST'): Source {
  const bars: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  let c = 1;
  returns.forEach((r, i) => {
    const o = c;
    c = o * Math.exp(r);
    bars.t.push(START + i * 3600);
    bars.o.push(o);
    bars.c.push(c);
    bars.h.push(Math.max(o, c) * Math.exp(0.0002));
    bars.l.push(Math.min(o, c) * Math.exp(-0.0002));
    bars.v.push(1);
  });
  return {symbol, bars, timeframe: 'H1', calendar: UTC};
}

/** Runs of on (1) and off (0): on runs average 4 bars and off runs 12, so on about a quarter of the time. */
function flags(n: number, rng: Rng): number[] {
  const out: number[] = [];
  let on = false;
  while (out.length < n) {
    let length = 1;
    while (rng.nextF64() > 1 / (on ? 4 : 12)) length++;
    for (let k = 0; k < length && out.length < n; k++) out.push(on ? 1 : 0);
    on = !on;
  }
  return out;
}

/** A condition from outside the traded instrument: another instrument whose close is 2 when the flag is on, 1 when off. */
function flagSource(f: number[]): Source {
  const bars: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  f.forEach((on, i) => {
    bars.t.push(START + i * 3600);
    for (const k of ['o', 'h', 'l', 'c'] as const) bars[k].push(1 + on);
    bars.v.push(1);
  });
  return {symbol: 'FLAG', bars, timeframe: 'H1', calendar: UTC};
}

const noise = (n: number, rng: Rng) => Array.from({length: n}, () => rng.normal() * SD);

function ar1(n: number, phi: number, rng: Rng): number[] {
  const out: number[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) out.push((x = phi * x + rng.normal() * SD));
  return out;
}

/** The central 99.9% range of a Binomial(n, p) count. */
function binomialRange(n: number, p: number): [number, number] {
  let lo = 0;
  while (binomialCdf(lo, n, p) < 0.0005) lo++;
  let hi = lo;
  while (binomialCdf(hi, n, p) < 0.9995) hi++;
  return [lo, hi];
}

const round = (v: number) => Number(v.toFixed(9));

describe('event study pieces', () => {
  it('takes the sample from the first known value to the last full window, skipping unknown bars', () => {
    const s = sampleOf(Float64Array.from([NaN, NaN, 0, 1, NaN, 1, 0, 0, 1, 0]), 2);
    expect(Array.from(s.index)).toEqual([2, 3, 5, 6, 7]);
    expect(Array.from(s.events)).toEqual([1, 2]);
    expect(s.warmup).toBe(2);
  });

  it('measures forward returns from the close of the event bar, in basis points', () => {
    const closes = [100, 101, 99, 102, 104];
    expect(Array.from(forwardReturns(closes, Int32Array.from([0, 2]), 2), round)).toEqual([Math.log(99 / 100) * BP, Math.log(104 / 99) * BP].map(round));
    expect(Array.from(forwardReturns(closes, Int32Array.from([1]), 1), round)).toEqual([round(Math.log(99 / 101) * BP)]);
  });

  it('moves events at least the longest horizon plus the warm-up, and no further than the sample allows', () => {
    expect(minimumOffset(20, 14)).toBe(35);
    expect(offsetFor(0, 100, 35)).toBe(35);
    expect(offsetFor(0.9999999, 100, 35)).toBe(65);
    const rng = Rng.fromSeed(4);
    for (let k = 0; k < 1000; k++) {
      const offset = offsetFor(rng.nextF64(), 100, 35);
      expect(offset >= 35 && offset <= 65).toBe(true);
    }
    expect(() => offsetFor(0.5, 69, 35)).toThrow('too short');
  });

  it('gives exactly the all-bar mean averaged over every offset: a random filter, on average', () => {
    const rng = Rng.fromSeed(3);
    const values = Float64Array.from({length: 50}, () => rng.normal());
    const events = Int32Array.from([3, 4, 5, 20, 41]);
    let total = 0;
    for (let k = 0; k < 50; k++) total += shiftedMean(values, events, k);
    expect(total / 50).toBeCloseTo(values.reduce((a, b) => a + b, 0) / 50, 12);
  });

  it('rebuilds bars exactly from their own returns and shapes', () => {
    const bars = buildFrame(sample('AUDUSD-H1-2025-11-to-2026-10'), {timeframe: 'H1', session: []}).bars;
    const shapes = barShapes(bars);
    const back = rebuildBars(bars, shapes, shapes.returns);
    for (const k of ['o', 'h', 'l', 'c'] as const) {
      for (let i = 0; i < bars.t.length; i++) expect(back[k][i]).toBeCloseTo(bars[k][i]!, 9);
    }
  });

  it('keeps each high above and each low below the open and close, whatever the returns', () => {
    const rng = Rng.fromSeed(6);
    const bars = fromReturns(noise(500, rng)).bars;
    const frameBars = {...bars, d: bars.t.map(() => 20260105)};
    const shapes = barShapes(frameBars);
    const out = rebuildBars(frameBars, shapes, Float64Array.from({length: 500}, () => rng.normal() * 0.01));
    for (let i = 0; i < 500; i++) {
      expect(out.h[i]!).toBeGreaterThanOrEqual(Math.max(out.o[i]!, out.c[i]!));
      expect(out.l[i]!).toBeLessThanOrEqual(Math.min(out.o[i]!, out.c[i]!));
    }
  });

  it('gives bars at the same time the same sign in a rebuild, and each sign about half the time', () => {
    expect(shockSign(77, START)).toBe(shockSign(77, START));
    let up = 0;
    for (let i = 0; i < 20000; i++) if (shockSign(1234, START + i * 3600) > 0) up++;
    expect(up / 20000).toBeGreaterThan(0.48);
    expect(up / 20000).toBeLessThan(0.52);
    let same = 0;
    for (let i = 0; i < 2000; i++) if (shockSign(1, START + i * 60) === shockSign(2, START + i * 60)) same++;
    expect(same / 2000).toBeGreaterThan(0.45);
    expect(same / 2000).toBeLessThan(0.55);
  });
});

describe('the event study', () => {
  const rng = Rng.fromSeed(31);
  const f = flags(1500, rng);
  const r = noise(1500, rng);
  for (let i = 0; i + 1 < r.length; i++) if (f[i]) r[i + 1]! += 0.1 * SD;
  const test = fromReturns(r);
  const others = new Map([['FLAG', flagSource(f)]]);

  it('refuses a condition that is not true or false, and settings out of range', () => {
    expect(() => eventStudy([test], {condition: 'close', timeframe: 'H1'})).toThrow('must be true or false');
    expect(() => eventStudy([test], {condition: THREE_UP, timeframe: 'H1', horizons: [0]})).toThrow('from 1 to 500');
    expect(() => eventStudy([test], {condition: THREE_UP, timeframe: 'H1', simulations: 5})).toThrow('from 19');
    expect(() => eventStudy([test, test], {condition: THREE_UP, timeframe: 'H1'})).toThrow('once');
  });

  it('refuses a condition that reads a value from the next bar, at its place in the text', () => {
    const refused = (condition: string) => {
      try {
        eventStudy([test], {condition, timeframe: 'H1', simulations: 19});
      } catch (error) {
        return [(error as Error).message, error instanceof ExprError ? error.at : 'no place'];
      }
      return 'taken';
    };
    const why = 'PERFECT_EQUITY().position reads the next bar, so a condition cannot use it: an event study measures what follows a bar';
    expect(refused('PERFECT_EQUITY().position > 0')).toEqual([why, 0]);
    expect(refused('close > close[1] and PERFECT_EQUITY().position > 0')).toEqual([why, 21]);
    // One bar back it reads nothing ahead, and it is refused all the same: close > close[1] says it.
    expect(refused('PERFECT_EQUITY().position[1] > 0')).toEqual([why, 0]);
    expect(refused('SMA(3, PERFECT_EQUITY().position) > 0')).toEqual([why, 7]);
    // The equity of the curve is booked on the bar each move happens, and may be read.
    expect(refused('PERFECT_EQUITY().equity > PERFECT_EQUITY().equity[5]')).toBe('taken');
  });

  it('names the instrument a condition fails on when there are several', () => {
    const copy = {...test, symbol: 'COPY'};
    // COPY.close is another instrument for TEST, and an unknown name on COPY itself.
    expect(() => eventStudy([test, copy], {condition: 'COPY.close > COPY.close[1]', timeframe: 'H1'})).toThrow('on COPY: unknown name COPY');
  });

  it('uses the shift for an outside condition and the rebuilt series for one that reads its own prices', () => {
    const outside = eventStudy([test], {condition: FLAG_ON, timeframe: 'H1', simulations: 99}, others);
    expect(outside.test).toBe('shift');
    expect(outside.rows.every(row => row.pRebuilt === undefined && row.p === row.pShift)).toBe(true);
    const own = eventStudy([test], {condition: THREE_UP, timeframe: 'H1', simulations: 99});
    expect(own.test).toBe('rebuilt');
    expect(own.rows.every(row => row.p === row.pRebuilt && Number.isFinite(row.pShift))).toBe(true);
    // The warm-up is three bars, so events move at least 20 + 3 + 1.
    expect(own.instruments[0]!.warmup).toBe(3);
    expect(own.instruments[0]!.minimumOffset).toBe(24);
  });

  it('gives the same result for the same request, and another for another seed', () => {
    for (const condition of [FLAG_ON, THREE_UP]) {
      const a = eventStudy([test], {condition, timeframe: 'H1', simulations: 99, seed: 5}, others);
      const b = eventStudy([test], {condition, timeframe: 'H1', simulations: 99, seed: 5}, others);
      const c = eventStudy([test], {condition, timeframe: 'H1', simulations: 99, seed: 6}, others);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(c.rows[0]!.band).not.toEqual(a.rows[0]!.band);
    }
  });

  it('pools two copies of one instrument to that instrument’s own p-value and band', () => {
    const copy = {...test, symbol: 'COPY'};
    for (const condition of [FLAG_ON, THREE_UP]) {
      const result = eventStudy([test, copy], {condition, timeframe: 'H1', horizons: [1, 5], simulations: 199}, others);
      const of = (instrument: string, horizon: number) => result.rows.find(row => row.instrument === instrument && row.horizon === horizon)!;
      for (const h of [1, 5]) {
        expect(of('pooled', h).difference).toBeCloseTo(of('TEST', h).difference, 12);
        expect(of('pooled', h).p).toBe(of('TEST', h).p);
        // Equal to the last binary digit or so: the pooled value is a weighted mean of two equal ones.
        of('pooled', h).band.forEach((v, k) => expect(v).toBeCloseTo(of('TEST', h).band[k]!, 12));
      }
    }
  });

  it('corrects over every row of the table', () => {
    const result = eventStudy([test, {...test, symbol: 'COPY'}], {condition: FLAG_ON, timeframe: 'H1', simulations: 99}, others);
    expect(result.rows).toHaveLength(9);
    for (const row of result.rows) expect(row.bonferroni).toBe(Math.min(1, row.p * 9));
  });
});

describe('a planted effect is found', () => {
  it('after an outside condition: the bar after a flag drifts up by 0.3 standard deviations', () => {
    const rng = Rng.fromSeed(21);
    const f = flags(4000, rng);
    const r = noise(4000, rng);
    for (let i = 0; i + 1 < r.length; i++) if (f[i]) r[i + 1]! += 0.3 * SD;
    const result = eventStudy([fromReturns(r)], {condition: FLAG_ON, timeframe: 'H1'}, new Map([['FLAG', flagSource(f)]]));
    const row = result.rows.find(x => x.horizon === 1)!;
    const inst = result.instruments[0]!;
    expect(result.test).toBe('shift');
    expect(row.p).toBeLessThanOrEqual(0.002);
    // The all-bar mean holds the events' drift too, so the difference expected is 0.3 sd times the share of bars that are not events.
    const expected = 0.3 * SD * BP * (1 - inst.events / inst.sample);
    expect(Math.abs(row.difference - expected)).toBeLessThan((3 * SD * BP) / Math.sqrt(inst.events));
  });

  it('after a run of the instrument’s own bars: the bar after three up bars drifts up by 0.3 standard deviations', () => {
    // The drift also gives the series some plain autocorrelation, which the rebuilt series keep
    // and so expect part of the effect; the test asks only for what the run adds beyond that.
    const rng = Rng.fromSeed(22);
    const r = noise(6000, rng);
    for (let i = 3; i < r.length; i++) if (r[i - 1]! > 0 && r[i - 2]! > 0 && r[i - 3]! > 0) r[i]! += 0.3 * SD;
    const result = eventStudy([fromReturns(r)], {condition: THREE_UP, timeframe: 'H1'});
    const row = result.rows.find(x => x.horizon === 1)!;
    expect(result.test).toBe('rebuilt');
    expect(row.pRebuilt).toBeLessThanOrEqual(0.01);
    expect(row.bh).toBeLessThanOrEqual(0.05);
    expect(row.difference).toBeGreaterThan(row.band[1]);
  });
});

describe('noise is significant only at about the expected rate', () => {
  it('for an outside condition on independent noise, over 400 seeds', () => {
    const seeds = 400;
    const rejected = [0, 0, 0];
    for (let s = 0; s < seeds; s++) {
      const rng = Rng.forStep(100, s);
      const f = flags(1500, rng);
      const result = eventStudy([fromReturns(noise(1500, rng))], {condition: FLAG_ON, timeframe: 'H1', simulations: 199, seed: s}, new Map([['FLAG', flagSource(f)]]));
      result.rows.forEach((row, h) => row.p <= 0.05 && rejected[h]!++);
    }
    const [lo, hi] = binomialRange(seeds, 0.05);
    for (const count of rejected) {
      expect(count).toBeGreaterThanOrEqual(lo);
      expect(count).toBeLessThanOrEqual(hi);
    }
  }, 120_000);

  it('for three up bars on autocorrelated noise with no pattern: the shift finds the autocorrelation, the rebuilt series does not', () => {
    // 39 simulations make p <= 0.05 exactly the chance of the measured value being the most extreme of 40.
    const seeds = 300;
    let shiftRejected = 0;
    const rebuiltRejected = [0, 0, 0];
    for (let s = 0; s < seeds; s++) {
      const result = eventStudy([fromReturns(ar1(2000, -0.3, Rng.forStep(200, s)))], {condition: THREE_UP, timeframe: 'H1', simulations: 39, seed: s});
      if (result.rows[0]!.pShift <= 0.05) shiftRejected++;
      result.rows.forEach((row, h) => row.pRebuilt! <= 0.05 && rebuiltRejected[h]!++);
    }
    expect(shiftRejected / seeds).toBeGreaterThan(0.5);
    const [lo, hi] = binomialRange(seeds, 0.05);
    for (const count of rebuiltRejected) {
      expect(count).toBeGreaterThanOrEqual(lo);
      expect(count).toBeLessThanOrEqual(hi);
    }
  }, 120_000);
});

describe('the event study on the sample data', () => {
  const aud = sample('AUDUSD-H1-2025-11-to-2026-10');
  const xau = sample('XAUUSD-H1-2025-11-to-2026-10');

  it('still gives numbers when one close in the file is blank, because the importer drops that row', () => {
    const lines = readFileSync(new URL('../../../fixtures/bars/AUDUSD-H1-2025-11-to-2026-10.csv', import.meta.url), 'utf8').split('\n');
    const fields = lines[3000]!.split(',');
    fields[6] = '';
    lines[3000] = fields.join(',');
    const parsed = parseBarsCsv(lines.join('\n'));
    expect(parsed.report).toMatchObject({malformed: 1, malformedLines: [3001], bars: aud.bars.t.length - 1});
    const result = eventStudy([{...aud, bars: parsed.bars}], {condition: 'RSI(14) < 30', timeframe: 'H1', simulations: 99});
    expect(result.rows).toHaveLength(3);
    for (const row of result.rows) {
      for (const value of [row.events.mean, row.all.mean, row.difference, row.p]) expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('reports each instrument, then the pooled rows, from rebuilt series for RSI(14) < 30', () => {
    const result = eventStudy([aud, xau], {condition: 'RSI(14) < 30', timeframe: 'H1', simulations: 99});
    expect(result.test).toBe('rebuilt');
    expect(result.rows.map(row => `${row.instrument} ${row.horizon}`)).toEqual(['AUDUSD 1', 'AUDUSD 5', 'AUDUSD 20', 'XAUUSD 1', 'XAUUSD 5', 'XAUUSD 20', 'pooled 1', 'pooled 5', 'pooled 20']);
    for (const row of result.rows) {
      expect(row.p).toBeGreaterThanOrEqual(2 / 100);
      expect(row.p).toBeLessThanOrEqual(1);
      expect(row.bh).toBeGreaterThanOrEqual(row.p);
      expect(row.bonferroni).toBeGreaterThanOrEqual(row.bh);
    }
    for (const inst of result.instruments) {
      const source = inst.symbol === 'AUDUSD' ? aud : xau;
      const evaluated = evaluate('RSI(14) < 30', {frame: buildFrame(source, {timeframe: 'H1'}), source});
      const values = evaluated.outputs[0]!.values;
      expect(inst.warmup).toBe(Math.max(values.findIndex(v => !Number.isNaN(v)), evaluated.warmup));
      expect(inst.warmup).toBeGreaterThanOrEqual(14);
      expect(inst.minimumOffset).toBe(20 + inst.warmup + 1);
      expect(inst.ar).toBeDefined();
      expect(inst.eventBars.every(i => values[i] === 1)).toBe(true);
      expect(inst.eventBars).toHaveLength(inst.events);
    }
  }, 60_000);

  it('uses the shift for a time-of-day condition', () => {
    const result = eventStudy([aud, xau], {condition: 'session.minute == 600', timeframe: 'H1', simulations: 99});
    expect(result.test).toBe('shift');
    expect(result.instruments.map(i => i.share)).toEqual(result.instruments.map(() => expect.closeTo(1 / 23, 1)));
  });
});
