import {describe, expect, it} from 'vitest';
import {type Bars, Calendar} from '@latticine/core';
import {
  autocorrelation,
  buildFrame,
  comoment,
  concordance,
  covariance,
  distanceCorrelation,
  evaluate,
  exponentialMoments,
  type ExprContext,
  kendall,
  lastResidual,
  lineIntercept,
  lineSlope,
  orthogonalSlope,
  partialAutocorrelation,
  partialCorrelation,
  pearson,
  quadrantCorrelation,
  ranks,
  Rng,
  rollingKendall,
  spearman,
  standardError,
  trendCorrelation,
  xiCorrelation,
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
    for (const f of [pearson, spearman, kendall, distanceCorrelation, quadrantCorrelation, xiCorrelation]) expect(f(flat, other), f.name).toBeNaN();
    expect(quadrantCorrelation(other, flat)).toBeNaN();
    expect(xiCorrelation(other, flat)).toBeNaN();
    expect(trendCorrelation(flat)).toBeNaN();
    expect(autocorrelation(flat, 1)).toBeNaN();
    expect(partialCorrelation(other, [2, 1, 3], flat)).toBeNaN();
    expect(covariance(flat, other)).toBe(0);
  });

  // Expected values from numpy, written from the definition of 1989 with moments that divide by n.
  it('give the concordance correlation coefficient: how close the pairs lie to the line on which the two are equal', () => {
    close(rolling(5, concordance, A, B), [0.507936507936508, 0.4314868804664723, 0.507936507936508, 0.46366782006920426]);
    close(rolling(5, concordance, A, C), [0.21176470588235294, 0.08045977011494253, 0.4528301886792453, 0.1836734693877551]);
    // A series agrees with itself, and not with itself moved or stretched, however well the two correlate.
    expect(concordance(A, A)).toBe(1);
    const moved = A.map(x => x + 5);
    expect(pearson(A, moved)).toBeCloseTo(1, 12);
    // Moved by d, it is twice the variance over twice the variance plus d squared.
    expect(concordance(A, moved)).toBeCloseTo((2 * comoment(A, A)) / (2 * comoment(A, A) + A.length * 25), 12);
    expect(concordance(A, A.map(x => 2 * x))).toBeLessThan(0.6);
    expect(concordance(A, A.map(x => -x))).toBeLessThan(0);
  });

  it("keep the concordance no further from 0 than Pearson's, of the same sign, and the same turned round", () => {
    const falling = B.map(x => -x);
    for (const [a, b] of [[A, B], [A, C], [B, C], [A, falling]] as const) {
      for (let k = 0; k + 5 <= a.length; k++) {
        const [x, y] = [a.slice(k, k + 5), b.slice(k, k + 5)];
        const [agreed, straight] = [concordance(x, y), pearson(x, y)];
        expect(Math.abs(agreed)).toBeLessThanOrEqual(Math.abs(straight));
        expect(Math.sign(agreed)).toBe(Math.sign(straight));
        expect(concordance(y, x)).toBe(agreed);
      }
    }
  });

  it('give a concordance of 0 for a flat series, and none for two that are flat at one value', () => {
    const flat = [0.1, 0.1, 0.1];
    const other = [1, 3, 2];
    expect(concordance(flat, [0.1, 0.1, 0.1])).toBeNaN();
    expect(concordance([5, 5, 5], [5, 5, 5])).toBeNaN();
    expect(concordance(flat, [0.2, 0.2, 0.2])).toBeCloseTo(0, 12);
    expect(concordance(flat, other)).toBeCloseTo(0, 12);
    expect(concordance(other, flat)).toBeCloseTo(0, 12);
  });

  // Expected values from numpy: the mean of the products of the signs about the two medians.
  it('give the quadrant correlation: the pairs on the same side of both medians, less those on opposite sides', () => {
    close(rolling(5, quadrantCorrelation, A, B), [0.4, 0.2, 0.4, 0.2]);
    close(rolling(6, quadrantCorrelation, A, B), [1 / 3, 2 / 3, 1 / 3]);
    // With itself, every pair counts but the one at the median of an odd number, which is on neither side.
    const five = [3, 8, 1, 9, 4];
    const six = [3, 8, 1, 9, 4, 7];
    expect(quadrantCorrelation(five, five)).toBe(0.8);
    expect(quadrantCorrelation(six, six)).toBe(1);
    expect(quadrantCorrelation(six, six.map(x => -x))).toBe(-1);
    // Three values at the median of a: only the first pair and the last are on a side of both.
    expect(quadrantCorrelation([1, 2, 2, 2, 3], [1, 2, 3, 4, 5])).toBe(0.4);
    expect(quadrantCorrelation(B, A)).toBe(quadrantCorrelation(A, B));
  });

  it('keep the quadrant correlation as it is when a series is bent or one value runs wild, since only the sides count', () => {
    const bent = B.map(x => Math.exp(x));
    expect(rolling(5, quadrantCorrelation, A, bent)).toEqual(rolling(5, quadrantCorrelation, A, B));
    expect(rolling(6, quadrantCorrelation, A, bent)).toEqual(rolling(6, quadrantCorrelation, A, B));
    // The 1 of A, its lowest value, as a loss of a thousand: on the same side of the same median.
    const wild = A.map(x => (x === 1 ? -1000 : x));
    expect(quadrantCorrelation(wild, B)).toBe(quadrantCorrelation(A, B));
    expect(Math.abs(pearson(wild, B) - pearson(A, B))).toBeGreaterThan(0.25);
  });

  // Expected values from numpy, written from the definition of 2021 in its form for ties. Without ties it is scipy's chatterjeexi.
  it('give the xi coefficient: how far b is some function of a, of any shape, which a is not of b', () => {
    close(rolling(5, xiCorrelation, A, B), [0.125, 0.125, 0.25, 0.125]);
    expect(xiCorrelation(A, B)).toBeCloseTo(0.023255813953488413, 12);
    expect(xiCorrelation(B, A)).toBeCloseTo(-0.3012048192771084, 12);
    expect(xiCorrelation(A, C)).toBeCloseTo(-0.1499999999999999, 12);
    // The square of a series is a function of it that rises and falls, and from the square the series cannot be told.
    const x = [0.3, -1.2, 2.5, 0.9, -0.4, 1.7, -2.2, 0.1];
    const squared = x.map(v => v * v);
    expect(xiCorrelation(x, squared)).toBeCloseTo(0.38095238095238093, 12);
    expect(xiCorrelation(squared, x)).toBeCloseTo(-0.33333333333333326, 12);
    // Over more bars the curve is plain to it, and no straight line is there for Pearson's to find.
    const wave = Array.from({length: 200}, (_, i) => 5 * Math.sin(1.7 * i));
    expect(xiCorrelation(wave, wave.map(v => v * v))).toBeGreaterThan(0.9);
    expect(Math.abs(pearson(wave, wave.map(v => v * v)))).toBeLessThan(0.1);
  });

  it('give a function that only rises or only falls the most that many different values can score, (n - 2) / (n + 1)', () => {
    const x = [0.3, -1.2, 2.5, 0.9, -0.4, 1.7, -2.2, 0.1];
    for (const f of [(v: number) => Math.exp(v), (v: number) => 1 - 3 * v, (v: number) => v ** 3]) {
      expect(xiCorrelation(x, x.map(f))).toBeCloseTo(6 / 9, 12);
    }
    expect(xiCorrelation([1, 2, 3], [10, 20, 30])).toBeCloseTo(1 / 4, 12);
    const long = Array.from({length: 500}, (_, i) => Math.sin(1.7 * i));
    expect(xiCorrelation(long, long.map(v => Math.exp(v)))).toBeCloseTo(498 / 501, 12);
  });

  it('take equal values of a in the order of the bars, and have no value where a is all one value', () => {
    // In bar order the ranks of b run 5, 3, 4, 2, 1. With equal values latest bar first they would run 4, 3, 5, 1, 2, and score 0.
    expect(xiCorrelation([1, 1, 1, 2, 2], [5, 3, 4, 2, 1])).toBe(0.25);
    // Equal values of b share a rank, and a step in b at one value of a is a function of it.
    expect(xiCorrelation([1, 2, 3, 4], [0, 0, 1, 1])).toBe(0.5);
    // A flat a is all ties, with no order of its own: the bars would be read in their own order, and a steady b would score.
    expect(xiCorrelation([2, 2, 2, 2, 2], [1, 2, 3, 4, 5])).toBeNaN();
  });

  // Expected values from numpy: the last coefficient of the Yule-Walker equations on the sample autocorrelations, solved outright.
  it('take the partial autocorrelation: what a lag adds once the shorter lags are taken out', () => {
    close([1, 2, 3, 4].map(lag => partialAutocorrelation(A, lag)), [-0.7447478991596639, -0.4765065419958724, 0.2857268422773036, -0.04708918948122397]);
    close([1, 2, 3].map(lag => partialAutocorrelation(C, lag)), [0.47091194968553457, -0.02836204110125372, -0.22344461723999517]);
    close(rolling(6, w => partialAutocorrelation(w, 2), A), [-0.4869851624747738, -0.6562518958927381, -0.46089080835841734]);
    close(rolling(6, w => partialAutocorrelation(w, 3), A), [-0.12442127976688097, -0.2732721496646674, 0.089001491728646]);
    // At lag 1 nothing shorter is there to take out, and at lag 2 it is the textbook form on the first two autocorrelations.
    for (const x of [A, B, C]) {
      expect(partialAutocorrelation(x, 1)).toBeCloseTo(autocorrelation(x, 1), 12);
      const [r1, r2] = [autocorrelation(x, 1), autocorrelation(x, 2)];
      expect(partialAutocorrelation(x, 2)).toBeCloseTo((r2 - r1 * r1) / (1 - r1 * r1), 12);
    }
  });

  it('show a series that only follows its last value at lag 1 and nowhere else', () => {
    const rng = Rng.fromSeed(11);
    const x = [0];
    for (let i = 1; i < 4000; i++) x.push(0.8 * x[i - 1]! + rng.normal());
    expect(Math.abs(partialAutocorrelation(x, 1) - 0.8)).toBeLessThan(0.04);
    for (const lag of [2, 3, 4]) {
      expect(Math.abs(partialAutocorrelation(x, lag)), `lag ${lag}`).toBeLessThan(0.06);
      // The plain autocorrelation still shows there, near 0.8 to the power of the lag.
      expect(autocorrelation(x, lag), `lag ${lag}`).toBeGreaterThan(0.3);
    }
  });

  it('have no partial autocorrelation for a flat window, or at a lag the window is too short for', () => {
    // Three values of 0.1 have a mean a rounding error off them, which leaves a variance to divide by.
    expect(partialAutocorrelation([0.1, 0.1, 0.1], 1)).toBeNaN();
    expect(partialAutocorrelation([0.1, 0.1, 0.1], 2)).toBeNaN();
    expect(partialAutocorrelation([5, 5, 5, 5], 2)).toBeNaN();
    expect(partialAutocorrelation([1, 3, 2], 3)).toBeNaN();
    expect(partialAutocorrelation([1, 3, 2], 2)).not.toBeNaN();
    // Never outside -1 to 1, at any lag the window has.
    for (let lag = 1; lag < A.length; lag++) expect(Math.abs(partialAutocorrelation(A, lag)), `lag ${lag}`).toBeLessThanOrEqual(1);
  });
});

/*
 * The least squares line of a on b, a = alpha + beta * b. Expected values from scipy 1.17's
 * linregress, fitted to each window on its own, with the residuals taken from the fitted line.
 */
describe('the least squares line of one series on another', () => {
  it('gives the intercept, the slope, the last residual and the standard error', () => {
    close(rolling(5, lineIntercept, A, B), [0.36842105263157876, 2.2115384615384617, 1.96551724137931, 2.753968253968255]);
    close(rolling(5, lineSlope, A, B), [1.0526315789473684, 0.7115384615384616, 0.6896551724137931, 0.5317460317460316]);
    close(rolling(5, lastResidual, A, B), [0.47368421052631593, 1.0769230769230766, 0.8965517241379306, -3.9444444444444446]);
    close(rolling(5, standardError, A, B), [3.117578907680451, 3.2796966714027467, 2.9980836791401333, 2.809187496685544]);
  });

  it('finds a line that is there: a series that is 2 + 3b has alpha 2, beta 3, no residual and no standard error', () => {
    const b = [0.6531, 0.6542, 0.6519, 0.6557, 0.6538, 0.6561, 0.6549];
    const a = b.map(x => 2 + 3 * x);
    expect(lineIntercept(a, b)).toBeCloseTo(2, 9);
    expect(lineSlope(a, b)).toBeCloseTo(3, 9);
    expect(Math.abs(lastResidual(a, b))).toBeLessThan(1e-12);
    // Summed one by one. Taken from the three sums of the fit, it came out near 1e-10.
    expect(standardError(a, b)).toBeLessThan(1e-12);
  });

  it('is the line the squared residuals are smallest about', () => {
    for (let k = 0; k + 5 <= A.length; k++) {
      const [a, b] = [A.slice(k, k + 5), B.slice(k, k + 5)];
      const [alpha, beta] = [lineIntercept(a, b), lineSlope(a, b)];
      const residuals = (i: number, s: number) => a.map((x, j) => x - (alpha + i) - (beta + s) * b[j]!);
      const squares = (r: number[]) => r.reduce((sum, x) => sum + x * x, 0);
      const fitted = residuals(0, 0);
      // The two equations the line solves: its residuals sum to nothing, and so do their products with b.
      expect(fitted.reduce((sum, x) => sum + x, 0)).toBeCloseTo(0, 12);
      expect(fitted.reduce((sum, x, j) => sum + x * b[j]!, 0)).toBeCloseTo(0, 11);
      expect(lastResidual(a, b)).toBeCloseTo(fitted.at(-1)!, 12);
      expect(standardError(a, b) ** 2 * 3).toBeCloseTo(squares(fitted), 11);
      // What the line leaves is the share of the variance of a that the correlation does not explain.
      expect(squares(fitted)).toBeCloseTo(comoment(a, a) * (1 - pearson(a, b) ** 2), 11);
      for (const [i, s] of [[0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01]]) expect(squares(residuals(i!, s!))).toBeGreaterThan(squares(fitted));
    }
  });

  it('has no line where b is flat, even at a value whose mean is not exact, and a level one where a is', () => {
    const flat = [0.1, 0.1, 0.1];
    const other = [1, 3, 2];
    for (const f of [lineIntercept, lineSlope, lastResidual, standardError]) expect(f(other, flat), f.name).toBeNaN();
    expect(lineSlope(flat, other)).toBeCloseTo(0, 12);
    expect(lineIntercept(flat, other)).toBeCloseTo(0.1, 12);
    expect(lastResidual(flat, other)).toBeCloseTo(0, 12);
    expect(standardError(flat, other)).toBeCloseTo(0, 12);
    // Two pairs: the line passes through both, and nothing is left to measure. Worked out, it is
    // a rounding error over nothing: infinity for these two, and unknown for 1, 2 on 1, 3.
    expect(standardError([1.1, 2.3], [0.7, 1.9])).toBeNaN();
    expect(standardError([1, 2], [1, 3])).toBeNaN();
    expect(lineSlope([1, 2], [1, 3])).toBe(0.5);
  });

  // Expected values from numpy: the direction of the first principal axis of each window, a against b.
  it('gives the slope of the orthogonal line, which turned round is one over itself', () => {
    close(rolling(5, orthogonalSlope, A, B), [2.350450377355041, 1.989200914525352, 1.5642741374710156, 1.2305531318595586]);
    close(rolling(5, (a, b) => orthogonalSlope(b!, a!), A, B), [0.4254503773550407, 0.5027144280388652, 0.6392741374710154, 0.8126426840983642]);
    rolling(5, (a, b) => orthogonalSlope(a!, b!) * orthogonalSlope(b!, a!), A, B).forEach(product => expect(product).toBeCloseTo(1, 12));
    // A line that is there is found, rising or falling.
    const b = [0.6531, 0.6542, 0.6519, 0.6557, 0.6538, 0.6561, 0.6549];
    expect(orthogonalSlope(b.map(x => 2 + 3 * x), b)).toBeCloseTo(3, 9);
    expect(orthogonalSlope(b.map(x => 2 - 3 * x), b)).toBeCloseTo(-3, 9);
  });

  it('is the line the squared distances at right angles are smallest about, between the two least squares slopes', () => {
    for (let k = 0; k + 5 <= A.length; k++) {
      const [a, b] = [A.slice(k, k + 5), B.slice(k, k + 5)];
      const slope = orthogonalSlope(a, b);
      const [ab, aa, bb] = [comoment(a, b), comoment(a, a), comoment(b, b)];
      // Through the two means with a slope of s, the squared distances at right angles sum to this.
      const across = (s: number) => (aa - 2 * s * ab + s * s * bb) / (1 + s * s);
      for (const d of [0.01, -0.01]) expect(across(slope + d)).toBeGreaterThan(across(slope));
      // The line of a on b is the flatter of the two least squares lines, and that of b on a turned round the steeper.
      expect(Math.abs(slope)).toBeGreaterThan(Math.abs(lineSlope(a, b)));
      expect(Math.abs(slope)).toBeLessThan(Math.abs(1 / lineSlope(b, a)));
      expect(Math.sign(slope)).toBe(Math.sign(ab));
    }
  });

  it('keeps its digits where the orthogonal line is nearly level or nearly upright', () => {
    // An exact line with a slope of a thousand millionth. One form of the root for both cases gave 0 for it.
    const b = [1, 2, 3, 4, 5, 6, 7, 8];
    const a = b.map(x => 1e-9 * x);
    expect(orthogonalSlope(a, b) / 1e-9).toBeCloseTo(1, 9);
    expect(orthogonalSlope(b, a) / 1e9).toBeCloseTo(1, 9);
  });

  it('has no orthogonal slope for a line that stands upright, or for two flat series', () => {
    const flat = [0.1, 0.1, 0.1, 0.1];
    const other = [1, 3, 2, 5];
    expect(orthogonalSlope(other, flat)).toBeNaN();
    expect(orthogonalSlope(flat, flat)).toBeNaN();
    expect(orthogonalSlope(flat, other)).toBe(0);
    // Unrelated, the line lies along the wider of the two: level when that is b, upright when it is a.
    expect(orthogonalSlope([1, -1, 1, -1], [2, 2, -2, -2])).toBe(0);
    expect(orthogonalSlope([2, 2, -2, -2], [1, -1, 1, -1])).toBeNaN();
    // As wide as each other and unrelated, they have no direction at all.
    expect(orthogonalSlope([1, -1, 1, -1], [1, 1, -1, -1])).toBeNaN();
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

describe('the exponentially weighted covariance and correlation', () => {
  /** The weighted moments of the bars up to bar i from their definition: a bar k bars back counts for 0.5 ** (k / halfLife). */
  const weighted = (a: number[], b: number[], halfLife: number, i: number) => {
    const weights = a.slice(0, i + 1).map((_, j) => 0.5 ** ((i - j) / halfLife));
    const total = weights.reduce((s, w) => s + w, 0);
    const mean = (x: number[]) => weights.reduce((s, w, j) => s + w * x[j]!, 0) / total;
    const [ma, mb] = [mean(a), mean(b)];
    const about = (x: number[], mx: number, y: number[], my: number) => weights.reduce((s, w, j) => s + w * (x[j]! - mx) * (y[j]! - my), 0);
    return {covariance: about(a, ma, b, mb) / total, correlation: about(a, ma, b, mb) / Math.sqrt(about(a, ma, a, ma) * about(b, mb, b, mb))};
  };

  // Expected values from numpy: the weighted sums of the bars so far, written from the definition.
  it('weighs every bar so far, each bar back for less, half as much every half-life', () => {
    const one = exponentialMoments(A, B, 1);
    close(Array.from(one.covariance.subarray(1)), [3.3333333333333335, 0.12244897959183675, 3.5111111111111115, 3.3694068678459943, 2.613756613756614, 3.3334986669973343, 0.09457900807381768]);
    close(Array.from(one.correlation.subarray(1)), [1, 0.03815237968582578, 0.7056778761313424, 0.7136259770142228, 0.6297189919326897, 0.8068522949642566, 0.02316014116293007]);
    const two = exponentialMoments(A, B, 2);
    close(Array.from(two.covariance.subarray(1)), [3.6396103067892778, 0.47282886290660275, 3.6711960009517104, 3.323692731001341, 3.104710385034457, 3.4056428553384266, 0.995344232239986]);
    close(Array.from(two.correlation.subarray(1)), [1, 0.12321684984633212, 0.6383248633265534, 0.6502778137684744, 0.5770993856217609, 0.6824604607702439, 0.20062608241821037]);
    const three = exponentialMoments(A, B, 3);
    close(Array.from(three.covariance.subarray(2)), [0.6333252788294385, 3.6620831107804666, 3.2841696891954095, 3.1584559594350856, 3.3740890111227766, 1.4143489101212947]);
    close(Array.from(three.correlation.subarray(2)), [0.15888332860091853, 0.6206807399519226, 0.6323058417856021, 0.5638408594617548, 0.645757673699294, 0.27278268779338644]);
  });

  it('is the weighted covariance and correlation of the definition on every bar, however long the series', () => {
    for (const halfLife of [1, 2, 3, 7]) {
      const got = exponentialMoments(A, C, halfLife);
      for (let i = Math.max(2, halfLife) - 1; i < A.length; i++) {
        const want = weighted(A, C, halfLife, i);
        expect(got.covariance[i], `covariance ${halfLife} [${i}]`).toBeCloseTo(want.covariance, 12);
        expect(got.correlation[i], `correlation ${halfLife} [${i}]`).toBeCloseTo(want.correlation, 12);
      }
    }
    // The sums are carried from bar to bar: after 3,000 bars they are still those of the definition.
    const a = Array.from({length: 3000}, (_, i) => 100 + 5 * Math.sin(0.37 * i) + 0.01 * i);
    const b = Array.from({length: 3000}, (_, i) => 50 + 3 * Math.cos(0.23 * i) - 0.004 * i);
    const got = exponentialMoments(a, b, 40);
    for (const i of [39, 500, 2999]) {
      const want = weighted(a, b, 40, i);
      expect(got.covariance[i], `covariance [${i}]`).toBeCloseTo(want.covariance, 9);
      expect(got.correlation[i], `correlation [${i}]`).toBeCloseTo(want.correlation, 9);
    }
  });

  it('gives no value before the half-life in bars, and two at least', () => {
    for (const [halfLife, first] of [[1, 1], [2, 1], [3, 2], [5, 4], [8, 7], [9, 8]] as const) {
      const {covariance, correlation} = exponentialMoments(A, B, halfLife);
      expect(Array.from(covariance).map(v => !Number.isNaN(v)), `${halfLife}`).toEqual(A.map((_, i) => i >= first));
      expect(Array.from(correlation).map(v => !Number.isNaN(v)), `${halfLife}`).toEqual(A.map((_, i) => i >= first));
    }
  });

  it('scores a series against itself 1, and is the covariance over the root of the two variances', () => {
    Array.from(exponentialMoments(A, A, 2).correlation.subarray(1)).forEach(r => expect(r).toBeCloseTo(1, 12));
    Array.from(exponentialMoments(A, A.map(x => -x), 2).correlation.subarray(1)).forEach(r => expect(r).toBeCloseTo(-1, 12));
    const [ab, aa, bb] = [exponentialMoments(A, B, 3).covariance, exponentialMoments(A, A, 3).covariance, exponentialMoments(B, B, 3).covariance];
    const r = exponentialMoments(A, B, 3).correlation;
    // Moved and stretched, a series correlates as it did, and its covariance stretches with it.
    const moved = exponentialMoments(A.map(x => 10 + 2 * x), B, 3);
    for (let i = 2; i < A.length; i++) {
      expect(ab[i]! / Math.sqrt(aa[i]! * bb[i]!)).toBeCloseTo(r[i]!, 12);
      expect(moved.correlation[i]).toBeCloseTo(r[i]!, 12);
      expect(moved.covariance[i]).toBeCloseTo(2 * ab[i]!, 12);
      expect(exponentialMoments(B, A, 3).correlation[i]).toBeCloseTo(r[i]!, 12);
    }
  });

  it('has no correlation while a series has been flat on every bar so far, and a covariance of 0', () => {
    const flat = [0.1, 0.1, 0.1, 0.1, 0.1];
    const other = [1, 3, 2, 5, 4];
    for (const [a, b] of [[flat, other], [other, flat], [flat, flat]] as const) {
      const got = exponentialMoments(a, b, 2);
      expect(Array.from(got.correlation).every(Number.isNaN)).toBe(true);
      expect(Array.from(got.covariance.subarray(1)).every(v => v === 0)).toBe(true);
    }
    // From the bar it first moves on, there is one.
    expect(Array.from(exponentialMoments([0.1, 0.1, 0.1, 0.4, 0.2], other, 2).correlation).map(v => !Number.isNaN(v))).toEqual([false, false, false, true, true]);
  });
});

describe('correlation in expressions', () => {
  const source = hours(A, B);
  const ctx: ExprContext = {frame: buildFrame(source, {timeframe: 'H1'}), source};
  const values = (text: string) => Array.from(evaluate(text, ctx).outputs[0]!.values);
  const same = (got: number[], expected: number[]) => got.forEach((g, i) => expect(Object.is(g, expected[i]) || Math.abs(g - expected[i]!) < 1e-12, `[${i}] ${g} vs ${expected[i]}`).toBe(true));
  const pad = (size: number, xs: number[]) => [...new Array(size - 1).fill(NaN), ...xs];

  it('runs each measure over a rolling window of the series given', () => {
    same(values('correl(H, L, 5)'), pad(5, rolling(5, pearson, A, B)));
    same(values('spearman(H, L, 5)'), pad(5, rolling(5, spearman, A, B)));
    same(values('quadrant(H, L, 5)'), pad(5, rolling(5, quadrantCorrelation, A, B)));
    same(values('xiCorrel(H, L, 5)'), pad(5, rolling(5, xiCorrelation, A, B)));
    same(values('xiCorrel(L, H, 5)'), pad(5, rolling(5, (a, b) => xiCorrelation(b!, a), A, B)));
    same(values('QUADRANT(H, L, 6)'), pad(6, rolling(6, quadrantCorrelation, A, B)));
    same(values('KENDALL(H, L, 5)'), pad(5, rolling(5, kendall, A, B)));
    same(values('distCorrel(H, L, 5)'), pad(5, rolling(5, distanceCorrelation, A, B)));
    same(values('partialCorrel(H, L, H * L, 5)'), pad(5, rolling(5, partialCorrelation, A, B, A.map((a, i) => a * B[i]!))));
    same(values('autoCorrel(H, 6)'), pad(6, rolling(6, w => autocorrelation(w, 1), A)));
    same(values('autoCorrel(H, 6, 2)'), pad(6, rolling(6, w => autocorrelation(w, 2), A)));
    same(values('trendCorrel(H, 5)'), pad(5, rolling(5, trendCorrelation, A)));
    same(values('rsquared(H, L, 5)'), pad(5, rolling(5, (a, b) => pearson(a!, b!) ** 2, A, B)));
    same(values('covar(H, L, 5)'), pad(5, rolling(5, covariance, A, B)));
    same(values('concord(H, L, 5)'), pad(5, rolling(5, concordance, A, B)));
    same(values('concord(H, H, 5)'), pad(5, [1, 1, 1, 1]));
    expect(values('concord(L * 0 + 0.1, H * 0 + 0.1, 3)').every(Number.isNaN)).toBe(true);
  });

  it('runs the least squares line of a on b over a rolling window', () => {
    same(values('alpha(H, L, 5)'), pad(5, rolling(5, lineIntercept, A, B)));
    same(values('beta(H, L, 5)'), pad(5, rolling(5, lineSlope, A, B)));
    same(values('resid(H, L, 5)'), pad(5, rolling(5, lastResidual, A, B)));
    same(values('stdErr(H, L, 5)'), pad(5, rolling(5, standardError, A, B)));
    same(values('orthoBeta(H, L, 5)'), pad(5, rolling(5, orthogonalSlope, A, B)));
    // Put back together, the line of each bar gives the bar: a is alpha + beta * b + resid.
    same(values('alpha(H, L, 5) + beta(H, L, 5) * L + resid(H, L, 5)'), pad(5, A.slice(4)));
  });

  it('has no beta where b is flat, even at a value whose mean is not exact', () => {
    // Three bars at 0.1 average a rounding error above 0.1, which left a variance to divide by: beta came out 0.
    for (const name of ['beta', 'alpha', 'resid']) expect(values(`${name}(H, L * 0 + 0.1, 3)`).every(Number.isNaN), name).toBe(true);
    expect(values('stdErr(H, L * 0 + 0.1, 4)').every(Number.isNaN)).toBe(true);
    // With a flat, the line is level: no slope, and the covariance is 0 as it was.
    same(values('beta(L * 0 + 0.1, H, 3)'), pad(3, [0, 0, 0, 0, 0, 0]));
    // The orthogonal line: upright where b is flat, level where a is.
    expect(values('orthoBeta(H, L * 0 + 0.1, 3)').every(Number.isNaN)).toBe(true);
    same(values('orthoBeta(L * 0 + 0.1, H, 3)'), pad(3, [0, 0, 0, 0, 0, 0]));
    same(values('covar(H, L * 0 + 0.1, 3)'), pad(3, [0, 0, 0, 0, 0, 0]));
  });

  it('runs the exponentially weighted pair over every bar so far, on a half-life in bars', () => {
    same(values('ewCorrel(H, L, 2)'), Array.from(exponentialMoments(A, B, 2).correlation));
    same(values('ewCovar(H, L, 3)'), Array.from(exponentialMoments(A, B, 3).covariance));
    same(values('EWCOVAR(L, H, 1)'), Array.from(exponentialMoments(B, A, 1).covariance));
    expect(values('ewCorrel(H, L, 9)').every(Number.isNaN)).toBe(true);
    expect(values('ewCorrel(H, L * 0 + 0.1, 2)').every(Number.isNaN)).toBe(true);
    same(values('ewCovar(H, L * 0 + 0.1, 2)'), [NaN, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('runs the partial autocorrelation over a rolling window, at lag 1 unless one is given', () => {
    same(values('partialAutoCorrel(H, 6)'), pad(6, rolling(6, w => autocorrelation(w, 1), A)));
    same(values('partialAutoCorrel(H, 6, 2)'), pad(6, rolling(6, w => partialAutocorrelation(w, 2), A)));
    same(values('PARTIALAUTOCORREL(H, 6, 3)'), pad(6, rolling(6, w => partialAutocorrelation(w, 3), A)));
    expect(values('partialAutoCorrel(L * 0 + 0.1, 3, 2)').every(Number.isNaN)).toBe(true);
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
    for (const [name, measure] of [['alpha', lineIntercept], ['resid', lastResidual], ['stdErr', standardError], ['orthoBeta', orthogonalSlope], ['concord', concordance], ['quadrant', quadrantCorrelation], ['xiCorrel', xiCorrelation]] as const) {
      const over = new Array(8).fill(NaN);
      windows.forEach(w => (over[w.at(-1)!] = measure(w.map(i => A[i]!), w.map(i => B[i]!))));
      same(values(`${name}(H, ${gappy}, 3)`), over);
    }
    const partial = new Array(8).fill(NaN);
    windows.forEach(w => (partial[w.at(-1)!] = partialAutocorrelation(w.map(i => B[i]!), 2)));
    same(values(`partialAutoCorrel(${gappy}, 3, 2)`), partial);
    // The exponentially weighted pair weighs the bars that are known, and the gap counts for nothing.
    for (const [name, which] of [['ewCorrel', 'correlation'], ['ewCovar', 'covariance']] as const) {
      const packed = exponentialMoments(known.map(i => A[i]!), known.map(i => B[i]!), 2)[which];
      const over = new Array(8).fill(NaN);
      known.forEach((i, k) => (over[i] = packed[k]!));
      same(values(`${name}(H, ${gappy}, 2)`), over);
    }
    expect(values(gappy).map(v => !Number.isNaN(v))).toEqual(A.map((_, i) => known.includes(i)));
  });

  it('checks the whole numbers it is given', () => {
    expect(() => evaluate('autoCorrel(H, 4, 4)', ctx)).toThrow('the lag must be shorter than the period');
    expect(() => evaluate('partialAutoCorrel(H, 4, 4)', ctx)).toThrow('the lag must be shorter than the period');
    expect(() => evaluate('partialAutoCorrel(H, 1)', ctx)).toThrow('from 2');
    expect(() => evaluate('partialAutoCorrel(H, 6, 0)', ctx)).toThrow("partialautocorrel's lag must be a whole number from 1 to 100000, written out");
    expect(() => evaluate('partialAutoCorrel(H, L, 6)', ctx)).toThrow('must be a whole number');
    expect(() => evaluate('distCorrel(H, L, 1001)', ctx)).toThrow('from 2 to 1000');
    expect(() => evaluate('partialCorrel(H, L, 5)', ctx)).toThrow('takes 4 inputs');
    expect(() => evaluate('spearman(H, L, 1)', ctx)).toThrow('from 2');
    expect(() => evaluate('alpha(H, L, 1)', ctx)).toThrow('from 2');
    expect(() => evaluate('orthoBeta(H, L, 1)', ctx)).toThrow('from 2');
    expect(() => evaluate('concord(H, L, 1)', ctx)).toThrow('from 2');
    expect(() => evaluate('quadrant(H, L, 1)', ctx)).toThrow('from 2');
    expect(() => evaluate('xiCorrel(H, L, 1)', ctx)).toThrow('from 2');
    expect(() => evaluate('stdErr(H, L, 2)', ctx)).toThrow("stderr's period must be a whole number from 3 to 100000, written out");
    expect(() => evaluate('ewCorrel(H, L, 0)', ctx)).toThrow("ewcorrel's half-life must be a whole number from 1 to 100000, written out");
    expect(() => evaluate('ewCovar(H, L, 2.5)', ctx)).toThrow("ewcovar's half-life must be a whole number from 1 to 100000, written out");
    expect(() => evaluate('ewCorrel(H, L)', ctx)).toThrow('takes 3 inputs');
  });
});
