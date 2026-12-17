import {describe, expect, it} from 'vitest';
import {type Bars, type Calendar, DAY_MS, resample, type SessionBars, ymdToMs} from '@latticine/core';
import {
  barRanges,
  barReturns,
  binomialCdf,
  type Figure,
  maxTAdjusted,
  type MeasureKey,
  permutationP,
  relativeVolume,
  Rng,
  seasonality,
  type SeasonalityResult,
  seasonLayout,
  type Source,
} from '../src/index.ts';
import {calendar, sample, utc} from './fixtures.ts';

const METALS = calendar('metals-new-york');
const UTC = calendar('utc');
/** No daily pause, so every H4 bucket holds four hours and noise has no shape of its own. */
const FX = calendar('fx-new-york');
/** The standard deviation of a quiet synthetic hour's log return. */
const SD = 0.001;
const BP = 10_000;

interface Synthetic {
  /** Busy hours (08:00 to 11:00 local) get three times the spread. */
  busy?: boolean;
  /** Returns: + half the hour's spread on Tuesdays at 03:00 local. */
  plantReturn?: boolean;
  /** Ranges: wicks 2.2 times as long on Wednesdays at 10:00 local, lifting the mean range about 1.6 times. */
  plantRange?: boolean;
  /** Volume: twice as much on Thursdays at 14:00 local, and 1.3 times as much all Friday. */
  plantVolume?: boolean;
}

/** Hourly bars on a calendar between two UTC dates, only where it is open, from seeded noise. */
function synthetic(cal: Calendar, from: number, to: number, seed: number, plan: Synthetic = {}): Source {
  const rng = Rng.fromSeed(seed);
  const bars: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  let c = 1;
  for (let t = from; t < to; t += 3600) {
    if (!cal.isOpen(t * 1000)) continue;
    const hour = Math.floor((((cal.local(t * 1000) % DAY_MS) + DAY_MS) % DAY_MS) / 3_600_000);
    const weekday = new Date(ymdToMs(cal.tradingDay(t * 1000))).getUTCDay();
    const sd = SD * (plan.busy && hour >= 8 && hour <= 11 ? 3 : 1);
    const r = rng.normal() * sd + (plan.plantReturn && weekday === 2 && hour === 3 ? 0.5 * sd : 0);
    const wick = 0.5 * sd * (plan.plantRange && weekday === 3 && hour === 10 ? 2.2 : 1);
    const o = c;
    c = o * Math.exp(r);
    bars.t.push(t);
    bars.o.push(o);
    bars.c.push(c);
    bars.h.push(Math.max(o, c) * Math.exp(Math.abs(rng.normal()) * wick));
    bars.l.push(Math.min(o, c) * Math.exp(-Math.abs(rng.normal()) * wick));
    const lift = plan.plantVolume ? (weekday === 4 && hour === 14 ? 2 : 1) * (weekday === 5 ? 1.3 : 1) : 1;
    bars.v.push(1000 * Math.exp(0.3 * rng.normal()) * lift);
  }
  return {symbol: 'TEST', bars, timeframe: 'H1', calendar: cal};
}

/** The central 99.9% range of a Binomial(n, p) count. */
function binomialRange(n: number, p: number): [number, number] {
  let lo = 0;
  while (binomialCdf(lo, n, p) < 0.0005) lo++;
  let hi = lo;
  while (binomialCdf(hi, n, p) < 0.9995) hi++;
  return [lo, hi];
}

const measureOf = (r: SeasonalityResult, key: MeasureKey) => r.measures.find(m => m.key === key)!;
const rowIndex = (r: SeasonalityResult, label: string) => r.rows.findIndex(x => x.label === label);
const columnIndex = (r: SeasonalityResult, label: string) => r.columns.findIndex(x => x.label === label);
const cell = (r: SeasonalityResult, key: MeasureKey, day: string, time: string) =>
  measureOf(r, key).figures.find(f => f.kind === 'cell' && f.row === rowIndex(r, time) && f.column === columnIndex(r, day))!;
const rowMargin = (r: SeasonalityResult, key: MeasureKey, time: string) => measureOf(r, key).figures.find(f => f.kind === 'row' && f.row === rowIndex(r, time))!;
const columnMargin = (r: SeasonalityResult, key: MeasureKey, day: string) => measureOf(r, key).figures.find(f => f.kind === 'column' && f.column === columnIndex(r, day))!;
const tested = (r: SeasonalityResult, key: MeasureKey) => measureOf(r, key).figures.filter(f => f.fwer !== null);
const anyPass = (figures: Figure[], by: 'fwer' | 'bh') => figures.some(f => f[by]! <= 0.05);

function session(source: Source, timeframe: 'H1' | 'H4' = 'H1'): SessionBars {
  return resample(source.bars, source.calendar, timeframe, source.timeframe).bars;
}

describe('seasonality pieces', () => {
  const week = synthetic(METALS, utc(2026, 1, 4, 23), utc(2026, 1, 10), 1);

  it('starts the rows at the day start, in local time, and marks the pause', () => {
    const local = seasonLayout(session(week), METALS, 'H1');
    expect(local.rows.map(r => r.label).slice(0, 3)).toEqual(['17:00', '18:00', '19:00']);
    expect(local.rows.at(-1)!.label).toBe('16:00');
    expect(local.rows.filter(r => r.pause).map(r => r.label)).toEqual(['17:00']);
    expect(seasonLayout(session(week, 'H4'), METALS, 'H4').rows.map(r => `${r.label}${r.pause ? ' pause' : ''}`)).toEqual(['17:00', '21:00', '01:00', '05:00', '09:00', '13:00']);
    const plain = seasonLayout(session({...week, calendar: UTC}), UTC, 'H1');
    expect(plain.rows[0]!.label).toBe('00:00');
    expect(plain.rows.some(r => r.pause)).toBe(false);
  });

  it("puts gold's Sunday 18:00 New York bar in Monday's column, the trading day it belongs to", () => {
    const bars = session(week);
    const layout = seasonLayout(bars, METALS, 'H1');
    expect(bars.t[0]).toBe(utc(2026, 1, 4, 23));
    expect(layout.columns.map(c => c.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    expect(layout.columns[layout.column[0]!]!.label).toBe('Mon');
    expect(layout.rows[layout.row[0]!]!.label).toBe('18:00');
    // On the UTC calendar the same bar opens at 23:00 on a Sunday.
    const plain = seasonLayout(session({...week, calendar: UTC}), UTC, 'H1');
    expect(plain.columns[plain.column[0]!]!.label).toBe('Sun');
    expect(plain.rows[plain.row[0]!]!.label).toBe('23:00');
  });

  it('measures each bar: close-to-close return and high-to-low range in bp', () => {
    const bars: SessionBars = {t: [0, 3600, 7200], o: [100, 101, 99], h: [102, 103, 100], l: [99, 100, 98], c: [101, 99, 100], v: [1, 1, 1], d: [20260105, 20260105, 20260105]};
    const r = barReturns(bars);
    expect(r[0]).toBeNaN();
    expect(r[1]).toBeCloseTo(Math.log(99 / 101) * BP, 9);
    expect(r[2]).toBeCloseTo(Math.log(100 / 99) * BP, 9);
    expect(Array.from(barRanges(bars))).toEqual([Math.log(102 / 99) * BP, Math.log(103 / 100) * BP, Math.log(100 / 98) * BP]);
  });

  it('measures volume against the five trading days around it, so a change of units drops out', () => {
    // Twenty trading days of four bars; volume 10 a bar, then 1000 from day 10.
    const bars: SessionBars = {t: [], o: [], h: [], l: [], c: [], v: [], d: []};
    for (let day = 0; day < 20; day++) {
      for (let k = 0; k < 4; k++) {
        bars.t.push(day * 86_400 + k * 3600);
        for (const p of ['o', 'h', 'l', 'c'] as const) bars[p].push(1);
        bars.v.push((day >= 10 ? 1000 : 10) * (k === 1 ? 2 : 1));
        bars.d.push(20260101 + day);
      }
    }
    const rel = relativeVolume(bars);
    // Away from the step, the second bar of each day is twice the others, whatever the units.
    for (const day of [0, 7, 12, 19]) {
      expect(Array.from(rel.slice(day * 4, day * 4 + 4))).toEqual([0.8, 1.6, 0.8, 0.8]);
    }
    // At the step the window straddles both, so the figure is off for two days either side only.
    expect(rel[9 * 4]).toBeLessThan(0.1);
    expect(rel[10 * 4]).toBeGreaterThan(1);
    expect(relativeVolume({...bars, v: bars.v.map(() => 0)}).every(Number.isNaN)).toBe(true);
  });

  it('max-T: one figure gets its own |z| permutation p, more figures never less, and a narrow null can still pass', () => {
    const rng = Rng.fromSeed(5);
    const sims = 999;
    const nulls = [0.1, 1, 10].map(s => Float64Array.from({length: sims}, () => rng.normal() * s));
    const observed = [0.35, 2.5, 20];
    const zP = (k: number) => {
      const x = nulls[k]!;
      const mu = x.reduce((s, v) => s + v, 0) / sims;
      const sd = Math.sqrt(x.reduce((s, v) => s + (v - mu) ** 2, 0) / (sims - 1));
      const z = Math.abs(observed[k]! - mu) / sd;
      return permutationP(x.filter(v => Math.abs(v - mu) / sd >= z).length, sims);
    };
    expect(maxTAdjusted([observed[0]!], [nulls[0]!])[0]).toBe(zP(0));
    const adjusted = maxTAdjusted(observed, nulls);
    adjusted.forEach((a, k) => expect(a).toBeGreaterThanOrEqual(zP(k)));
    // 0.35 is 3.5 null spreads out: it passes beside figures whose nulls are 10 and 100 times wider.
    expect(adjusted[0]).toBeLessThan(0.05);
    expect(maxTAdjusted([], [])).toEqual([]);
  });

  it('tests a figure only from 10 bars, and corrects the margins with the cells', () => {
    const r = seasonality(synthetic(METALS, utc(2026, 1, 4, 23), utc(2026, 1, 24), 2), {timeframe: 'H1', simulations: 999});
    for (const m of r.measures) {
      for (const f of m.figures.filter(f => f.kind === 'cell')) {
        expect(f.n).toBeLessThan(10);
        expect(f.p).toBeNull();
        expect(f.fwer).toBeNull();
      }
      const margins = m.figures.filter(f => f.kind !== 'cell' && f.n >= 10);
      expect(margins.length).toBeGreaterThan(20);
      expect(m.tested).toBe(margins.length);
      for (const f of margins) {
        expect(f.bh).not.toBeNull();
        expect(f.fwer).not.toBeNull();
        expect(f.fwer!).toBeGreaterThanOrEqual(1 / 1000);
      }
    }
  });

  it('gives the same output for the same request', () => {
    const source = synthetic(METALS, utc(2026, 1, 4, 23), utc(2026, 3, 1), 3);
    const a = JSON.stringify(seasonality(source, {timeframe: 'H1', simulations: 999, seed: 7}));
    expect(JSON.stringify(seasonality(source, {timeframe: 'H1', simulations: 999, seed: 7}))).toBe(a);
    expect(JSON.stringify(seasonality(source, {timeframe: 'H1', simulations: 999, seed: 8}))).not.toBe(a);
  });

  it('refuses what it cannot grid', () => {
    const source = synthetic(METALS, utc(2026, 1, 4, 23), utc(2026, 1, 10), 1);
    expect(() => seasonality(source, {timeframe: 'M5'})).toThrow(/M15, M30, H1, H4/);
    expect(() => seasonality(source, {timeframe: 'M30'})).toThrow(/holds H1 bars/);
    expect(() => seasonality(source, {timeframe: 'H1', simulations: 500})).toThrow(/999 to 99,999/);
    expect(() => seasonality(source, {timeframe: 'H1', from: 20260109, to: 20260105})).toThrow(/after the last/);
    expect(() => seasonality(source, {timeframe: 'H1', from: 20270101})).toThrow(/no H1 bars/);
  });
});

describe('daylight saving in the sample data', () => {
  const gold = sample('XAUUSD-H1-2025-11-to-2026-10');
  // The United States moved its clocks forward on Sunday 8 March 2026.
  const before = {timeframe: 'H1', to: 20260306, simulations: 999} as const;
  const after = {timeframe: 'H1', from: 20260309, simulations: 999} as const;

  it("keeps gold's 17:00 New York pause in one row on both sides of the change", () => {
    for (const options of [before, after]) {
      const r = seasonality(gold, options);
      expect(r.rows[rowIndex(r, '17:00')]!.pause).toBe(true);
      expect(rowMargin(r, 'range', '17:00').n).toBe(0);
      expect(rowMargin(r, 'range', '16:00').n).toBeGreaterThan(80);
      expect(rowMargin(r, 'range', '18:00').n).toBeGreaterThan(80);
    }
  });

  it('on a UTC grid, the empty hour moves from 22:00 to 21:00', () => {
    const plain = {...gold, calendar: UTC};
    const winter = seasonality(plain, before);
    const summer = seasonality(plain, after);
    expect(rowMargin(winter, 'range', '22:00').n).toBe(0);
    expect(rowMargin(winter, 'range', '21:00').n).toBeGreaterThan(80);
    expect(rowMargin(summer, 'range', '21:00').n).toBe(0);
    expect(rowMargin(summer, 'range', '22:00').n).toBeGreaterThan(80);
  });
});

describe('planted effects are found', () => {
  it('a return planted in a quiet hour, beside busy hours with three times the spread', {timeout: 60_000}, () => {
    const source = synthetic(METALS, utc(2024, 1, 1), utc(2026, 1, 1), 11, {busy: true, plantReturn: true});
    const local = seasonality(source, {timeframe: 'H1'});
    const planted = cell(local, 'return', 'Tue', '03:00');
    expect(planted.fwer!).toBeLessThanOrEqual(0.01);
    expect(planted.bh!).toBeLessThanOrEqual(0.05);
    for (const f of tested(local, 'return').filter(f => f.kind === 'cell')) expect(planted.fwer!).toBeLessThanOrEqual(f.fwer!);

    // In UTC the hour is 08:00 in winter and 07:00 in summer, so the effect is split and weaker in each.
    const plain = seasonality({...source, calendar: UTC}, {timeframe: 'H1'});
    for (const time of ['07:00', '08:00']) {
      const part = cell(plain, 'return', 'Tue', time);
      expect(part.difference!).toBeLessThan(planted.difference!);
      expect(part.fwer!).toBeGreaterThan(planted.fwer!);
    }
  });

  it('a range cell, a volume cell and a busier Friday', {timeout: 60_000}, () => {
    const r = seasonality(synthetic(METALS, utc(2025, 1, 1), utc(2026, 1, 1), 12, {plantRange: true, plantVolume: true}), {timeframe: 'H1'});
    for (const [key, day, time] of [['range', 'Wed', '10:00'], ['volume', 'Thu', '14:00']] as const) {
      const planted = cell(r, key, day, time);
      expect(planted.fwer!).toBeLessThanOrEqual(0.01);
      expect(planted.bh!).toBeLessThanOrEqual(0.05);
      for (const f of tested(r, key).filter(f => f.kind === 'cell')) expect(planted.fwer!).toBeLessThanOrEqual(f.fwer!);
    }
    expect(cell(r, 'range', 'Wed', '10:00').value! / measureOf(r, 'range').overall).toBeGreaterThan(1.4);
    expect(columnMargin(r, 'volume', 'Fri').fwer!).toBeLessThanOrEqual(0.05);
    expect(columnMargin(r, 'volume', 'Fri').difference!).toBeGreaterThan(0);
  });
});

describe('noise shows nothing once corrected', () => {
  const seeds = 100;
  const [, most] = binomialRange(seeds, 0.05);

  function run(busy: boolean) {
    const out = {fwer: {} as Record<MeasureKey, number>, bh: {} as Record<MeasureKey, number>, raw: 0, figures: 0};
    for (const key of ['return', 'range', 'volume'] as const) out.fwer[key] = out.bh[key] = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const r = seasonality(synthetic(FX, utc(2025, 1, 1), utc(2026, 1, 1), 1000 + seed, {busy}), {timeframe: 'H4', simulations: 1999, seed});
      for (const m of r.measures) {
        const figures = tested(r, m.key);
        if (anyPass(figures, 'fwer')) out.fwer[m.key]++;
        if (anyPass(figures, 'bh')) out.bh[m.key]++;
        out.raw += figures.filter(f => f.p! <= 0.05).length;
        out.figures += figures.length;
      }
    }
    const each = (by: 'fwer' | 'bh') => (['return', 'range', 'volume'] as const).map(k => `${k} ${out[by][k]}`).join(', ');
    console.log(`${busy ? 'busy hours' : 'independent'} noise, ${seeds} seeds (at most ${most} expected): family-wise ${each('fwer')}; BH ${each('bh')}; raw p <= 0.05 for ${out.raw} of ${out.figures} figures`);
    return out;
  }

  it('on independent noise: about 5% of figures look bright, but a grid passes either correction in about 5% of seeds', {timeout: 120_000}, () => {
    const out = run(false);
    for (const key of ['return', 'range', 'volume'] as const) {
      expect(out.fwer[key]).toBeLessThanOrEqual(most);
      expect(out.bh[key]).toBeLessThanOrEqual(most);
    }
    expect(out.raw / out.figures).toBeGreaterThan(0.035);
    expect(out.raw / out.figures).toBeLessThan(0.065);
  });

  it('with busy hours: returns still pass in about 5% of seeds, while the range pattern, which is real, is found', {timeout: 120_000}, () => {
    const out = run(true);
    expect(out.fwer.return).toBeLessThanOrEqual(most);
    expect(out.bh.return).toBeLessThanOrEqual(most);
    expect(out.fwer.range).toBeGreaterThanOrEqual(seeds * 0.95);
  });
});

describe('sample data', () => {
  it('grids both instruments on their own calendars with the defaults', {timeout: 60_000}, () => {
    for (const name of ['XAUUSD-H1-2025-11-to-2026-10', 'AUDUSD-H1-2025-11-to-2026-10']) {
      const started = performance.now();
      const r = seasonality(sample(name), {timeframe: 'H1'});
      const ms = performance.now() - started;
      expect(r.rows).toHaveLength(24);
      expect(r.columns.map(c => c.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
      expect(r.measures.map(m => m.key)).toEqual(['return', 'range', 'volume']);
      expect(r.simulations).toBe(9999);
      for (const m of r.measures) {
        for (const f of tested(r, m.key)) {
          for (const p of [f.p!, f.bh!, f.fwer!]) {
            expect(p).toBeGreaterThanOrEqual(1 / 10_000);
            expect(p).toBeLessThanOrEqual(1);
          }
        }
      }
      console.log(`${name}: ${r.bars} bars, ${Math.round(ms)} ms, ${r.measures.map(m => `${m.key} ${tested(r, m.key).filter(f => f.fwer! <= 0.05).length}/${m.tested} pass family-wise`).join(', ')}`);
    }
  });
});
