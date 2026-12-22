import {describe, expect, it} from 'vitest';
import {
  arRebuild,
  arResiduals,
  autocovariance,
  fitAR,
  benjaminiHochberg,
  binomialCdf,
  bonferroni,
  circularIndices,
  circularMeanVariance,
  circularMeanVarianceBartlett,
  clopperPearson,
  exactPermutationP,
  maxTAdjusted,
  optimalBlockLength,
  permutationP,
  permutationPFrom,
  rejected,
  Rng,
  SplitMix64,
  stationaryIndices,
  stationaryMeanVariance,
  take,
  twoSidedP,
} from '../src/index.ts';

function ar1(phi: number, n: number, seed: number): number[] {
  const rng = Rng.fromSeed(seed);
  const x: number[] = [];
  let prev = 0;
  for (let i = 0; i < n; i++) {
    prev = phi * prev + rng.normal();
    x.push(prev);
  }
  return x;
}

function variance(x: number[]): number {
  const m = x.reduce((a, b) => a + b, 0) / x.length;
  return x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1);
}

const meanOf = (x: ArrayLike<number>) => Array.from(x).reduce((a, b) => a + b, 0) / x.length;

describe('seeded random numbers', () => {
  // test/reference/xoshiro256starstar.c is the published algorithm in C; built with
  // `cc -O2 xoshiro256starstar.c && ./a.out` it prints these outputs.
  const REFERENCE: Record<number, string[]> = {
    0: ['99ec5f36cb75f2b4', 'bf6e1f784956452a', '1a5f849d4933e6e0', '6aa594f1262d2d2c', 'bba5ad4a1f842e59', 'ffef8375d9ebcaca'],
    1: ['b3f2af6d0fc710c5', '853b559647364cea', '92f89756082a4514', '642e1c7bc266a3a7', 'b27a48e29a233673', '24c123126ffda722'],
    42: ['15780b2e0c2ec716', '6104d9866d113a7e', 'ae17533239e499a1', 'ecb8ad4703b360a1', 'fde6dc7fe2ec5e64', 'c50da53101795238'],
    20261216: ['41c2a13aee5e1292', 'ab992f9eba3008ce', '2336d05bc2558dae', 'e31a02dd6039bf9d', 'c9fcfe146a11af3d', '48253d4ba7be7aa5'],
  };

  it('matches the reference C output of xoshiro256** seeded by SplitMix64 (Blackman and Vigna, 2018)', () => {
    for (const [seed, expected] of Object.entries(REFERENCE)) {
      const rng = Rng.fromSeed(Number(seed));
      expect(expected.map(() => rng.nextU64().toString(16).padStart(16, '0'))).toEqual(expected);
    }
  });

  it('matches the reference C output from the state 1, 2, 3, 4, and at the millionth draw', () => {
    const rng = Rng.fromState([1, 2, 3, 4]);
    expect(Array.from({length: 6}, () => rng.nextU64())).toEqual([11520n, 0n, 1509978240n, 1215971899390074240n, 1216172134540287360n, 607988272756665600n]);
    const long = Rng.fromSeed(42);
    let v = 0n;
    for (let i = 0; i < 1_000_000; i++) v = long.nextU64();
    expect(v.toString(16)).toBe('55cf61d654b8f555');
  });

  it('matches the published first SplitMix64 output for seed 0 (Steele, Lea and Flood, 2014)', () => {
    expect(new SplitMix64(0).nextU64()).toBe(0xe220a8397b1dcdafn);
  });

  it('gives uniform doubles from the top 53 bits, and the same stream for the same (seed, step)', () => {
    const a = Rng.fromSeed(9);
    const b = Rng.fromSeed(9);
    for (let i = 0; i < 1000; i++) {
      const u = b.nextU64();
      expect(a.nextF64()).toBe(Number(u >> 11n) / 2 ** 53);
    }
    expect(Rng.forStep(5, 3).nextU64()).toBe(Rng.forStep(5, 3).nextU64());
    expect(Rng.forStep(5, 3).nextU64()).not.toBe(Rng.forStep(5, 4).nextU64());
  });
});

describe('permutation p-values', () => {
  it('are never zero: (b + 1) / (m + 1)', () => {
    expect(permutationP(0, 999)).toBe(0.001);
    expect(permutationPFrom(10, [1, 2, 3])).toBe(0.25);
    expect(permutationPFrom(2, [1, 2, 3])).toBe(0.75);
    expect(() => permutationP(5, 4)).toThrow();
  });

  it('give no p-value for an observed value that is not a number, and count only the simulations that are', () => {
    // NaN compares false with everything, so it was "at least as extreme as nothing": the
    // smallest p there is, for a figure that could not be worked out.
    for (const side of ['greater', 'less', 'both'] as const) expect(permutationPFrom(NaN, [1, 2, 3], side)).toBeNaN();
    expect(twoSidedP(NaN, [1, 2, 3, 4, 5, 6, 7, 8, 9])).toBeNaN();
    // Two of four simulations gave nothing. Neither of the other two reaches 10: 1 of 3, not 1 of 5.
    expect(permutationPFrom(10, [1, 2, NaN, NaN])).toBeCloseTo(1 / 3, 12);
    expect(permutationPFrom(2, [NaN, 1, 2, NaN, 3])).toBe(0.75);
    expect(permutationPFrom(-2, [NaN, 1, -3, 2], 'both')).toBe(0.75);
    // As without the three that gave nothing: (1 + 1) / 10, doubled.
    expect(twoSidedP(8.5, [1, 2, 3, NaN, 4, 5, 6, NaN, 7, 8, 9, NaN])).toBeCloseTo(0.4, 12);
    // An infinite value is a value, and is counted.
    expect(permutationPFrom(10, [1, Infinity, 3])).toBe(0.5);
  });

  // Phipson and Smyth (2010), "Permutation P-values Should Never Be Zero", Table 1: a one-sided
  // test between two groups of five (mt + 1 = C(10, 5) = 252 arrangements), m = 100 draws.
  const TABLE_1 = [
    [0, 0.008047755, 0.0099],
    [1, 0.017818517, 0.0198],
    [2, 0.027718516, 0.0297],
    [3, 0.037619829, 0.0396],
    [4, 0.047520825, 0.0495],
    [5, 0.057421814, 0.0594],
    [6, 0.067322804, 0.0693],
    [7, 0.077223794, 0.0792],
  ];

  it('match the upper bound and the exact p-values in Table 1 of Phipson and Smyth (2010)', () => {
    for (const [b, exact, upper] of TABLE_1) {
      expect(permutationP(b!, 100)).toBeCloseTo(upper!, 4);
      expect(exactPermutationP(b!, 100, 251)).toBeCloseTo(exact!, 8);
    }
  });
});

describe('corrections for many tests', () => {
  // Benjamini and Hochberg (1995), section 4.2: the fifteen ordered p-values of the fourth
  // family. Bonferroni at 0.05 (0.05/15 = 0.0033) rejects three; the FDR procedure at
  // q* = 0.05 rejects four, the first p-value to meet its bound being p(4).
  const P = [0.0001, 0.0004, 0.0019, 0.0095, 0.0201, 0.0278, 0.0298, 0.0344, 0.0459, 0.324, 0.4262, 0.5719, 0.6528, 0.759, 1.0];

  it('reject three by Bonferroni and four by Benjamini-Hochberg, as in Benjamini and Hochberg (1995)', () => {
    expect(rejected(bonferroni(P), 0.05)).toBe(3);
    expect(rejected(benjaminiHochberg(P), 0.05)).toBe(4);
    expect(benjaminiHochberg(P)[3]).toBeCloseTo((0.0095 * 15) / 4, 12);
  });

  it('keep the input order and never fall below the raw p-value', () => {
    const shuffled = [P[9]!, P[0]!, P[3]!, P[14]!, P[4]!];
    const adjusted = benjaminiHochberg(shuffled);
    shuffled.forEach((p, i) => expect(adjusted[i]).toBeGreaterThanOrEqual(p));
    expect(adjusted[1]).toBeLessThan(adjusted[0]!);
    expect(() => bonferroni([1.2])).toThrow('not a p-value');
  });

  it('max-T: no adjusted value for a figure that is not a number, and a simulation that gave nothing is not counted', () => {
    const four = [1, 2, 3, 4];
    // Neither figure's 5 is reached by the largest of any simulation: 1 of 5.
    expect(maxTAdjusted([5, 5], [four, four])).toEqual([0.2, 0.2]);
    const [first, second] = maxTAdjusted([NaN, 5], [four, four]);
    expect(first).toBeNaN();
    expect(second).toBe(0.2);
    // A fifth simulation with no value for either figure is not a fifth chance: still 1 of 5, not 1 of 6.
    expect(maxTAdjusted([5, 5], [[...four, NaN], [...four, NaN]])).toEqual([0.2, 0.2]);
    // One with a value for either figure is: 1 of 6.
    const mixed = maxTAdjusted([5, 5], [[...four, NaN], [...four, 2.5]]);
    expect(mixed[0]).toBeCloseTo(1 / 6, 12);
    expect(mixed[1]).toBeCloseTo(1 / 6, 12);
  });
});

describe('exact confidence intervals for a proportion', () => {
  it("match the documented example of R's binom.test: 682 of 925 (Conover, 1971)", () => {
    // R prints 0.7076683 0.7654066 for binom.test(c(682, 243), p = 3/4).
    const [lo, hi] = clopperPearson(682, 925);
    expect(lo).toBeCloseTo(0.7076683, 7);
    expect(hi).toBeCloseTo(0.7654066, 7);
  });

  it('match independently computed Beta quantiles, including the ends', () => {
    // Values from SciPy's scipy.stats.beta.ppf, a separate implementation.
    const CASES: [number, number, number, number][] = [
      [81, 263, 0.25273674558527126, 0.3676219226013513],
      [15, 148, 0.05784401008344856, 0.16165049034947898],
      [0, 20, 0, 0.16843347098308528],
      [1, 29, 0.000872646883579922, 0.1776442954887229],
      [20, 20, 0.8315665290169146, 1],
    ];
    for (const [x, n, lo, hi] of CASES) {
      const [a, b] = clopperPearson(x, n);
      expect(a).toBeCloseTo(lo, 9);
      expect(b).toBeCloseTo(hi, 9);
    }
  });

  it('cover the true proportion at least 95% of the time, counted exactly', () => {
    for (const p of [0.02, 0.3, 0.5, 0.91]) {
      let coverage = 0;
      const n = 30;
      for (let x = 0; x <= n; x++) {
        const [lo, hi] = clopperPearson(x, n);
        if (lo <= p && p <= hi) coverage += binomialCdf(x, n, p) - binomialCdf(x - 1, n, p);
      }
      expect(coverage).toBeGreaterThanOrEqual(0.95);
    }
  });
});

describe('block bootstrap', () => {
  const x = ar1(0.6, 600, 21);

  it('circular blocks: the exact variance of the mean equals the Bartlett-weighted autocovariances (Kunsch, 1989)', () => {
    for (const block of [1, 5, 12, 30]) {
      expect(circularMeanVariance(x, block)).toBeCloseTo(circularMeanVarianceBartlett(x, block), 12);
    }
  });

  it('circular blocks: resampled means have that variance', () => {
    const rng = Rng.fromSeed(1);
    const means = Array.from({length: 4000}, () => meanOf(take(x, circularIndices(x.length, 12, rng))));
    const exact = circularMeanVariance(x, 12);
    expect(variance(means) / exact).toBeGreaterThan(0.93);
    expect(variance(means) / exact).toBeLessThan(1.07);
    // Blocks keep the dependence: the iid bootstrap (blocks of one) gives a much smaller variance.
    expect(circularMeanVariance(x, 1)).toBeLessThan(exact / 2);
  });

  it('stationary blocks: resampled means have the variance of Lemma 1 in Politis and Romano (1994)', () => {
    const rng = Rng.fromSeed(2);
    const means = Array.from({length: 4000}, () => meanOf(take(x, stationaryIndices(x.length, 10, rng))));
    const formula = stationaryMeanVariance(x, 10);
    expect(variance(means) / formula).toBeGreaterThan(0.93);
    expect(variance(means) / formula).toBeLessThan(1.07);
  });

  it('stationary blocks have geometric lengths with the stated mean', () => {
    const idx = stationaryIndices(200_000, 8, Rng.fromSeed(3));
    let breaks = 0;
    for (let i = 1; i < idx.length; i++) if (idx[i] !== (idx[i - 1]! + 1) % idx.length) breaks++;
    expect(idx.length / (breaks + 1)).toBeGreaterThan(7.8);
    expect(idx.length / (breaks + 1)).toBeLessThan(8.2);
  });

  it('chooses a block length near the theoretical optimum for a long AR(1) series (Politis and White, 2004)', () => {
    // For AR(1), G/g = 2 phi / (1 - phi^2), so the stationary optimum is (G/g)^(2/3) n^(1/3).
    const n = 20_000;
    for (const phi of [0.3, 0.6]) {
      const theory = ((2 * phi) / (1 - phi * phi)) ** (2 / 3) * Math.cbrt(n);
      const got = optimalBlockLength(ar1(phi, n, 4)).stationary;
      expect(got / theory).toBeGreaterThan(0.8);
      expect(got / theory).toBeLessThan(1.2);
    }
  });

  it('agrees within 5% with the arch library (9.0.0) on the same series', () => {
    // arch's optimal_block_length on these series gave the values below. It differs from the
    // paper in one detail: it checks the autocorrelations at lags m to m + K - 1, each divided
    // by the sums over the overlapping parts, where the paper checks lags m + 1 to m + K
    // against R(0). That can move the bandwidth by a lag or two, so the results differ a little.
    const ARCH: [number, number, number, number, number][] = [
      [0.6, 1000, 7, 13.271360250102633, 15.191915096348634],
      [0.9, 2000, 11, 51.13492142653574, 58.534872848800994],
      [-0.4, 800, 5, 10.794755526234187, 12.356910395761561],
    ];
    for (const [phi, n, seed, stationary, circular] of ARCH) {
      const got = optimalBlockLength(ar1(phi, n, seed));
      expect(Math.abs(got.stationary / stationary - 1)).toBeLessThan(0.05);
      expect(Math.abs(got.circular / circular - 1)).toBeLessThan(0.05);
    }
  });

  it('searches from lag 1, so white noise gets the block its first autocorrelation calls for', () => {
    // The published method takes the smallest lag of 1 or more after which the autocorrelations
    // are quiet, and a bandwidth of twice that lag. On white noise that lag is 1 and the
    // bandwidth 2. The window is 1 at lag 1 and 0 at lag 2, so G = 2 R(1) and g = R(0) + 2 R(1),
    // and the block is the cube root of n G^2 / g^2, worked out here from the series.
    // A search from lag 0 gave a bandwidth of 1, a G of exactly 0 and a block of exactly 1,
    // whatever the series: a block bootstrap with no blocks.
    for (const [phi, n, seed] of [
      [0, 500, 3],
      [0, 500, 4],
      [0, 2000, 5],
      [0, 10000, 6],
      [0.05, 5000, 8],
    ] as const) {
      const x = ar1(phi, n, seed);
      const got = optimalBlockLength(x);
      const r1 = autocovariance(x, 1) / autocovariance(x, 0);
      const byHand = Math.cbrt((n * 4 * r1 * r1) / (1 + 2 * r1) ** 2);
      expect(got.bandwidth, `n ${n}, seed ${seed}`).toBe(2);
      expect(got.stationary, `n ${n}, seed ${seed}`).toBeCloseTo(Math.max(1, byHand), 10);
      expect(got.circular, `n ${n}, seed ${seed}`).toBeCloseTo(Math.max(1, byHand * Math.cbrt(1.5)), 10);
    }
    // The last has a small dependence on its past, which the old search answered with a block of 1.
    expect(optimalBlockLength(ar1(0.05, 5000, 8)).stationary).toBeGreaterThan(3);
    // Where the first autocorrelation is next to nothing, the block is still 1.
    expect(optimalBlockLength(ar1(0, 500, 3)).stationary).toBe(1);
    // A series that does depend on its past is found at the same lag as before.
    expect(optimalBlockLength(ar1(0.6, 1000, 7)).bandwidth).toBe(8);
    expect(optimalBlockLength(ar1(0.9, 2000, 11)).bandwidth).toBe(46);
    expect(optimalBlockLength(ar1(-0.4, 800, 5)).bandwidth).toBe(6);
  });
});

describe('the two-sided p-value by equal tails', () => {
  const nulls = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  it('doubles the smaller tail, counting the observed value as one arrangement', () => {
    // 8.5: one of nine at or above, (1 + 1) / 10 = 0.2, doubled.
    expect(twoSidedP(8.5, nulls)).toBeCloseTo(0.4, 12);
    // 0: none at or below, 1 / 10, doubled.
    expect(twoSidedP(0, nulls)).toBeCloseTo(0.2, 12);
    expect(twoSidedP(5, nulls)).toBe(1);
  });
  it('does not assume the simulated values centre on zero', () => {
    expect(twoSidedP(105, [101, 102, 103, 104, 106, 107, 108, 109, 110])).toBe(1);
  });
});

describe('autoregression', () => {
  it('recovers the coefficient of an AR(1) series', () => {
    const fit = fitAR(ar1(-0.3, 20000, 11));
    expect(fit.order).toBeGreaterThanOrEqual(1);
    expect(Math.abs(fit.coefficients[0]! + 0.3)).toBeLessThan(0.03);
    for (const c of fit.coefficients.slice(1)) expect(Math.abs(c)).toBeLessThan(0.03);
  });

  it('solves the Yule-Walker equations: order 2 against the two-by-two system solved directly', () => {
    const x = ar1(0.5, 3000, 5);
    const fit = fitAR(x, 10, 2);
    const [r0, r1, r2] = [0, 1, 2].map(k => autocovariance(x, k)) as [number, number, number];
    const det = r0 * r0 - r1 * r1;
    expect(fit.coefficients[0]).toBeCloseTo((r1 * r0 - r1 * r2) / det, 12);
    expect(fit.coefficients[1]).toBeCloseTo((r0 * r2 - r1 * r1) / det, 12);
  });

  it('picks no terms, or only negligible ones, for white noise', () => {
    for (const c of fitAR(ar1(0, 5000, 3)).coefficients) expect(Math.abs(c)).toBeLessThan(0.05);
  });

  it('rebuilds by the recursion, worked by hand', () => {
    // x0 = 1 + 1 = 2; x1 = 1 - 2 + 0.5 (2 - 1) = -0.5; x2 = 1 + 3 + 0.5 (-0.5 - 1) - 0.2 (2 - 1) = 3.05.
    const fit = {order: 2, mean: 1, coefficients: [0.5, -0.2], variance: 1, aic: []};
    const out = arRebuild([1, 2, 3], fit, t => (t === 1 ? -1 : 1));
    expect(Array.from(out).map(v => Number(v.toFixed(12)))).toEqual([2, -0.5, 3.05]);
  });

  it('gives the series back when every sign is kept', () => {
    const x = ar1(-0.3, 2000, 8).map(v => v * 0.001 + 0.00002);
    const fit = fitAR(x);
    const back = arRebuild(arResiduals(x, fit), fit, () => 1);
    for (let i = 0; i < x.length; i++) expect(back[i]).toBeCloseTo(x[i]!, 15);
  });
});
