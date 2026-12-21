import {describe, expect, it} from 'vitest';
import {type Bars, Calendar} from '@latticine/core';
import {
  autocorrelation,
  buildFrame,
  comoment,
  covariance,
  distanceCorrelation,
  evaluate,
  type ExprContext,
  kendall,
  partialCorrelation,
  pearson,
  ranks,
  Rng,
  rollingKendall,
  spearman,
  trendCorrelation,
  type Source,
} from '../src/index.ts';
import {utc} from './fixtures.ts';

/*
 * Expected values from scipy 1.17 (spearmanr, kendalltau, which is tau-b) and numpy 2.3, each
 * written from the measure's definition rather than from this code: distance correlation from
 * double-centred distance matrices, partial correlation from the residuals of two straight-line
 * fits, autocorrelation from the textbook sum, covariance from np.cov with ddof=1.
 */

const A = [3, 8, 1, 9, 4, 4, 7, 2];
const B = [2, 5, 5, 7, 3, 1, 6, 6];
const C = [1, 2, 2, 4, 3, 5, 6, 4];

/** The measure over each window of `size` values, from the first full window on. */
const rolling = (size: number, f: (...ws: number[][]) => number, ...xs: number[][]) => xs[0]!.slice(size - 1).map((_, k) => f(...xs.map(x => x.slice(k, k + size))));

function close(got: number[], expected: number[]) {
  expect(got.length).toBe(expected.length);
  got.forEach((g, i) => expect(g, `[${i}]`).toBeCloseTo(expected[i]!, 12));
}

describe('correlation measures', () => {
  it('rank ties at the average of their places, for Spearman', () => {
    expect(Array.from(ranks([3, 1, 4, 1, 5]))).toEqual([3, 1.5, 4, 1.5, 5]);
    close(rolling(5, spearman, A, B), [0.5642880936468347, 0.5263157894736843, 0.6668859288553503, 0.5263157894736843]);
    // Any steady rise scores 1, straight or not.
    expect(spearman([1, 2, 3, 4], [1, 4, 9, 100])).toBe(1);
  });

  it("count Kendall's tau-b with ties taken out", () => {
    const expected = [0.5270462766947298, 0.4444444444444444, 0.5270462766947299, 0.4444444444444444];
    close(rolling(5, kendall, A, B), expected);
    close(Array.from(rollingKendall(A, B, 5)).slice(4), expected);
    expect(Array.from(rollingKendall(A, B, 5)).slice(0, 4).every(Number.isNaN)).toBe(true);
  });

  it('carry the Kendall counts from window to window without drifting from a fresh count', () => {
    // Values from a few levels, so there are plenty of ties, with unknown values in two places.
    const rng = Rng.fromSeed(7);
    const a = Array.from({length: 400}, () => rng.below(6));
    const b = Array.from({length: 400}, () => rng.below(4));
    a[120] = NaN;
    b[121] = NaN;
    b[300] = NaN;
    const size = 17;
    const got = rollingKendall(a, b, size);
    let checked = 0;
    for (let i = 0; i < a.length; i++) {
      const wa = a.slice(Math.max(0, i - size + 1), i + 1);
      const wb = b.slice(Math.max(0, i - size + 1), i + 1);
      const fresh = wa.length < size || wa.some(Number.isNaN) || wb.some(Number.isNaN) ? NaN : kendall(wa, wb);
      expect(Object.is(got[i], fresh) || got[i] === fresh, `bar ${i}`).toBe(true);
      if (!Number.isNaN(fresh)) checked++;
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('give the distance correlation, which sees a link Pearson scores as none', () => {
    close(rolling(5, distanceCorrelation, A, B), [0.739352892173848, 0.7241652699139145, 0.8051245919198377, 0.7029570842375689]);
    const x = [-3, -2, -1, 0, 1, 2, 3];
    const square = x.map(v => v * v);
    expect(pearson(x, square)).toBe(0);
    expect(distanceCorrelation(x, square)).toBeCloseTo(0.5053197494397451, 12);
    expect(distanceCorrelation(x, x)).toBeCloseTo(1, 12);
  });

  it('hold a third series fixed for the partial correlation', () => {
    close(rolling(5, partialCorrelation, A, B, C), [0.3418883532929168, 0.6400189638058029, 0.6837856599513576, 0.48215176596183074]);
  });

  it("take the autocorrelation about the window's one mean, at any lag", () => {
    close(rolling(6, w => autocorrelation(w, 1), A), [-0.7835112692763939, -0.7087912087912088, -0.554945054945055]);
    close(rolling(6, w => autocorrelation(w, 2), A), [0.4258600237247924, 0.17582417582417584, -0.01098901098901099]);
  });

  it('give the trend correlation, R squared and the sample covariance', () => {
    close(rolling(5, trendCorrelation, A), [0.13987572123604705, -0.2416841222614159, 0.35909242322980395, -0.6267831705280086]);
    expect(trendCorrelation([1, 2, 4, 8])).toBeGreaterThan(0.9);
    expect(trendCorrelation([4, 3, 2, 1])).toBe(-1);
    close(rolling(5, (a, b) => pearson(a!, b!) ** 2, A, B), [0.3661327231121282, 0.2460460100647016, 0.29038112522686027, 0.23134405277262413]);
    close(rolling(5, covariance, A, B), [4, 3.7, 4, 3.35]);
  });

  it('give the very same number when a window is read twice as when its three sums are taken one by one', () => {
    // The forms these were first written in, each sum on its own, kept here as the reference.
    const clamp = (r: number) => Math.min(1, Math.max(-1, r));
    const flat = (v: number[]) => v.every(x => x === v[0]);
    const pearson9 = (a: number[], b: number[]) => (flat(a) || flat(b) ? NaN : clamp(comoment(a, b) / Math.sqrt(comoment(a, a) * comoment(b, b))));
    const partial27 = (a: number[], b: number[], c: number[]) => {
      const [ab, ac, bc] = [pearson9(a, b), pearson9(a, c), pearson9(b, c)];
      const scale = (1 - ac * ac) * (1 - bc * bc);
      return scale > 0 ? clamp((ab - ac * bc) / Math.sqrt(scale)) : NaN;
    };
    const rng = Rng.fromSeed(21);
    let checked = 0;
    for (let k = 0; k < 4000; k++) {
      // Lengths that change from one window to the next, prices a rounding error apart, and a few flat windows.
      const size = 2 + rng.below(40);
      const level = k % 9 === 0 ? 0 : 0.01;
      const [a, b, c] = [0, 1, 2].map(() => Array.from({length: size}, () => 2000 + level * Math.round(rng.normal() * 30)));
      for (const [got, want] of [
        [pearson(a!, b!), pearson9(a!, b!)],
        [partialCorrelation(a!, b!, c!), partial27(a!, b!, c!)],
        [trendCorrelation(a!), pearson9(a!, Array.from({length: size}, (_, i) => i))],
      ]) {
        expect(Object.is(got, want), `window ${k}: ${got} and ${want}`).toBe(true);
        if (!Number.isNaN(want!)) checked++;
      }
    }
    expect(checked).toBeGreaterThan(9000);
  });

  it('give no value for a flat window, even one whose mean is not exact', () => {
    // The mean of three 0.1s comes out a rounding error above 0.1, so only a direct check sees it is flat.
    const flat = [0.1, 0.1, 0.1];
    const other = [1, 3, 2];
    for (const f of [pearson, spearman, kendall, distanceCorrelation]) expect(f(flat, other), f.name).toBeNaN();
    expect(trendCorrelation(flat)).toBeNaN();
    expect(autocorrelation(flat, 1)).toBeNaN();
    expect(partialCorrelation(other, [2, 1, 3], flat)).toBeNaN();
    expect(covariance(flat, other)).toBe(0);
  });
});

const UTC = new Calendar({id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00', weekdays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']});

/** Hourly bars with the given highs and lows, the close midway. */
function hours(highs: number[], lows: number[]): Source {
  const bars: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  highs.forEach((h, i) => {
    bars.t.push(utc(2026, 3, 2, 0) + i * 3600);
    bars.h.push(h);
    bars.l.push(lows[i]!);
    bars.o.push((h + lows[i]!) / 2);
    bars.c.push((h + lows[i]!) / 2);
    bars.v.push(1);
  });
  return {symbol: 'TEST', bars, timeframe: 'H1', calendar: UTC};
}

describe('correlation in expressions', () => {
  const source = hours(A, B);
  const ctx: ExprContext = {frame: buildFrame(source, {timeframe: 'H1'}), source};
  const values = (text: string) => Array.from(evaluate(text, ctx).outputs[0]!.values);
  const same = (got: number[], expected: number[]) => got.forEach((g, i) => expect(Object.is(g, expected[i]) || Math.abs(g - expected[i]!) < 1e-12, `[${i}] ${g} vs ${expected[i]}`).toBe(true));
  const pad = (size: number, xs: number[]) => [...new Array(size - 1).fill(NaN), ...xs];

  it('runs each measure over a rolling window of the series given', () => {
    same(values('correl(H, L, 5)'), pad(5, rolling(5, pearson, A, B)));
    same(values('spearman(H, L, 5)'), pad(5, rolling(5, spearman, A, B)));
    same(values('KENDALL(H, L, 5)'), pad(5, rolling(5, kendall, A, B)));
    same(values('distCorrel(H, L, 5)'), pad(5, rolling(5, distanceCorrelation, A, B)));
    same(values('partialCorrel(H, L, H * L, 5)'), pad(5, rolling(5, partialCorrelation, A, B, A.map((a, i) => a * B[i]!))));
    same(values('autoCorrel(H, 6)'), pad(6, rolling(6, w => autocorrelation(w, 1), A)));
    same(values('autoCorrel(H, 6, 2)'), pad(6, rolling(6, w => autocorrelation(w, 2), A)));
    same(values('trendCorrel(H, 5)'), pad(5, rolling(5, trendCorrelation, A)));
    same(values('rsquared(H, L, 5)'), pad(5, rolling(5, (a, b) => pearson(a!, b!) ** 2, A, B)));
    same(values('covar(H, L, 5)'), pad(5, rolling(5, covariance, A, B)));
  });

  it('reaches back past a bar where an input is unknown, which gets no value of its own', () => {
    // H[1] is unknown on the first bar, so the first full window ends one bar later.
    expect(values('kendall(H[1], L, 3)').map(v => !Number.isNaN(v))).toEqual([false, false, false, true, true, true, true, true]);
    // L with a gap on bars 4 and 5, where H - 4 is 0: the windows are the bars 0-2, 1-3, 2,3,6 and 3,6,7.
    const gappy = 'L + 0 / (H - 4)';
    const known = [0, 1, 2, 3, 6, 7];
    const windows = [[0, 1, 2], [1, 2, 3], [2, 3, 6], [3, 6, 7]];
    const expected = new Array(8).fill(NaN);
    windows.forEach(w => (expected[w.at(-1)!] = pearson(w.map(i => A[i]!), w.map(i => B[i]!))));
    same(values(`correl(H, ${gappy}, 3)`), expected);
    expect(values(`kendall(H, ${gappy}, 3)`).map(v => !Number.isNaN(v))).toEqual(expected.map(v => !Number.isNaN(v)));
    expect(values(gappy).map(v => !Number.isNaN(v))).toEqual(A.map((_, i) => known.includes(i)));
  });

  it('checks the whole numbers it is given', () => {
    expect(() => evaluate('autoCorrel(H, 4, 4)', ctx)).toThrow('the lag must be shorter than the period');
    expect(() => evaluate('distCorrel(H, L, 1001)', ctx)).toThrow('from 2 to 1000');
    expect(() => evaluate('partialCorrel(H, L, 5)', ctx)).toThrow('takes 4 inputs');
    expect(() => evaluate('spearman(H, L, 1)', ctx)).toThrow('from 2');
  });
});
