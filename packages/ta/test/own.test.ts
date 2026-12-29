import {describe, expect, it} from 'vitest';
import type {SessionBars} from '@latticine/core';
import {ElderRay, IchimokuCloud, StochasticRSI} from 'trading-signals';
import {testIndicatorContract} from '../../../vendor/trading-signals/src/fixtures/testIndicatorContract.ts';
import {
  AverageRange,
  computeIndicator,
  defineIndicator,
  Doji,
  ElderRayLines,
  Engulfing,
  findIndicator,
  GarmanKlassVolatility,
  Gap,
  Hammer,
  HeikinAshi,
  HistoricalVolatility,
  IchimokuLines,
  InsideBar,
  Kurtosis,
  Median,
  NarrowRange,
  OpeningRange,
  OutsideBar,
  ParkinsonVolatility,
  PercentileRank,
  PerfectEquity,
  Pivots,
  PreviousDay,
  ShootingStar,
  Skewness,
  StochasticRSILines,
  StandardDeviation,
  Variance,
  YangZhangVolatility,
} from '../src/index.ts';

/*
 * Known values. The statistics and volatility figures were computed separately with numpy and
 * scipy (std and var with ddof, scipy.stats.skew and kurtosis unbiased, median, and the estimator
 * formulas written out); the session and pattern cases are worked by hand in the comments.
 */

type Row = [open: number, high: number, low: number, close: number, day?: number];

function bars(rows: Row[]): SessionBars {
  return {
    t: rows.map((_, i) => i * 3600),
    o: rows.map(r => r[0]),
    h: rows.map(r => r[1]),
    l: rows.map(r => r[2]),
    c: rows.map(r => r[3]),
    v: rows.map(() => 1),
    d: rows.map(r => r[4] ?? 20260302),
  };
}

function closes(values: number[]): SessionBars {
  return bars(values.map(v => [v, v, v, v]));
}

/** One output of a descriptor indicator, to 12 places, null where it has no value. */
function expectOutput(id: string, params: Record<string, number | string>, data: SessionBars, key: string, expected: (number | null)[]) {
  const got = computeIndicator(findIndicator(id), params, data)[key]!;
  expect(got.length).toBe(expected.length);
  got.forEach((v, i) => (expected[i] === null ? expect(v, `${id}.${key} [${i}]`).toBeNull() : expect(v, `${id}.${key} [${i}]`).toBeCloseTo(expected[i]!, 12)));
}

const X = closes([3, 8, 1, 9, 4, 4, 7, 2]);
const _ = null;

describe('rolling statistics', () => {
  it('give the sample and population standard deviation and variance', () => {
    expectOutput('stdev', {period: 5, basis: 'sample'}, X, 'value', [_, _, _, _, 3.391164991562634, 3.271085446759225, 3.082207001484488, 2.7748873851023217]);
    expectOutput('stdev', {period: 5, basis: 'population'}, X, 'value', [_, _, _, _, 3.03315017762062, 2.9257477676655586, 2.756809750418044, 2.4819347291981715]);
    expectOutput('variance', {period: 5, basis: 'sample'}, X, 'value', [_, _, _, _, 11.5, 10.7, 9.5, 7.7]);
  });

  it('give the adjusted skewness and excess kurtosis', () => {
    expectOutput('skewness', {period: 5}, X, 'value', [_, _, _, _, 0.19231559498464845, -0.008571278138071386, 0.08537969533198028, 0.4773798503633608]);
    expectOutput('kurtosis', {period: 5}, X, 'value', [_, _, _, _, -2.2344045368620025, -1.609747576207527, -0.6592797783933513, -1.0844999156687447]);
    // A window of equal values has no shape to measure. The values are ones whose mean is not
    // the value itself in floating point: with 2, which sums exactly, a wrong test passes.
    for (const flat of [0.1, 0.70344, 2]) {
      expect(new Skewness(3).updates([flat, flat, flat], false).at(-1), `skewness of ${flat}`).toBeNaN();
      expect(new Skewness(20).updates(Array<number>(20).fill(flat), false).at(-1), `skewness of twenty of ${flat}`).toBeNaN();
      expect(new Kurtosis(4).updates([flat, flat, flat, flat], false).at(-1), `kurtosis of ${flat}`).toBeNaN();
      expect(new Kurtosis(20).updates(Array<number>(20).fill(flat), false).at(-1), `kurtosis of twenty of ${flat}`).toBeNaN();
    }
    // One value that differs is a shape again.
    expect(new Skewness(3).updates([0.1, 0.1, 0.1000001], false).at(-1)).toBeCloseTo(1.7320508, 5);
  });

  it('give the median of odd and even windows', () => {
    expectOutput('median', {period: 5}, X, 'value', [_, _, _, _, 4, 4, 4, 4]);
    expectOutput('median', {period: 4}, X, 'value', [_, _, _, 5.5, 6, 4, 5.5, 4]);
  });

  it('rank a value among the ones before it, ties counting half', () => {
    // 4 against 3, 8, 1, 9: two below -> 50. 4 against 8, 1, 9, 4: one below, one equal -> 37.5.
    expectOutput('percentile-rank', {period: 4}, X, 'value', [_, _, _, _, 50, 37.5, 75, 0]);
  });

  it('refuse a period too short to mean anything', () => {
    expect(() => new StandardDeviation(1)).toThrow('at least 2');
    expect(() => new StandardDeviation(1, 'population')).not.toThrow();
    expect(() => new Skewness(2)).toThrow('at least 3');
    expect(() => new Kurtosis(3)).toThrow('at least 4');
    expect(() => new Variance(5, 'both')).toThrow('sample or population');
  });

  describe('standard deviation', () => testIndicatorContract({create: () => new StandardDeviation(3), inputs: [1, 4, 2, 8], divergentInput: 20}));
  describe('kurtosis', () => testIndicatorContract({create: () => new Kurtosis(4), inputs: [1, 4, 2, 8, 3], divergentInput: 20}));
  describe('median', () => testIndicatorContract({create: () => new Median(3), inputs: [1, 4, 2, 8], divergentInput: 20}));
  describe('percentile rank', () => testIndicatorContract({create: () => new PercentileRank(3), inputs: [1, 4, 2, 8, 3], divergentInput: 0}));
});

const OHLC = bars([
  [100, 102, 99, 101],
  [101, 103, 100, 99],
  [99, 101, 97, 100],
  [102, 104, 101, 103],
  [103, 105, 100, 101],
  [101, 104, 100, 103],
]);
const candles = Array.from({length: 6}, (_, i) => ({open: OHLC.o[i]!, high: OHLC.h[i]!, low: OHLC.l[i]!, close: OHLC.c[i]!}));

describe('volatility estimators', () => {
  it('match the published formulas', () => {
    expectOutput('parkinson', {period: 3}, OHLC, 'value', [_, _, 0.02021151828097391, 0.020108814984203822, 0.024197390713747786, 0.0239610618027093]);
    expectOutput('garman-klass', {period: 3}, OHLC, 'value', [_, _, 0.022114342950745453, 0.021995366498499466, 0.02714631960309779, 0.026165670475174943]);
    expectOutput('historical-volatility', {period: 3}, OHLC, 'value', [_, _, _, 0.024965923369377547, 0.02475764496077849, 0.025994866419616073]);
    expectOutput('yang-zhang', {period: 3}, OHLC, 'value', [_, _, _, 0.026895607630327077, 0.02883890578316754, 0.027776355031907864]);
    expectOutput('average-range', {period: 3}, OHLC, 'value', [_, _, 10 / 3, 10 / 3, 4, 4]);
  });

  it('give no value for a bar with a price of zero', () => {
    expect(new ParkinsonVolatility(1).add({high: 1, low: 0})).toBeNaN();
  });

  describe('Parkinson', () => testIndicatorContract({create: () => new ParkinsonVolatility(2), inputs: candles.slice(0, 3), divergentInput: {high: 200, low: 50}}));
  describe('Garman-Klass', () => testIndicatorContract({create: () => new GarmanKlassVolatility(2), inputs: candles.slice(0, 3), divergentInput: {open: 90, high: 200, low: 50, close: 150}}));
  describe('historical volatility', () => testIndicatorContract({create: () => new HistoricalVolatility(2), inputs: candles.slice(0, 4), divergentInput: {open: 90, high: 200, low: 50, close: 150}}));
  describe('Yang-Zhang', () => testIndicatorContract({create: () => new YangZhangVolatility(2), inputs: candles.slice(0, 4), divergentInput: {open: 90, high: 200, low: 50, close: 150}}));
  describe('average range', () => testIndicatorContract({create: () => new AverageRange(2), inputs: candles.slice(0, 3), divergentInput: {high: 200, low: 50}}));
});

describe('Heikin-Ashi', () => {
  it('builds each candle from the bar and the candle before, and reads its direction', () => {
    expectOutput('heikin-ashi', {}, OHLC, 'open', [100.5, 100.5, 100.625, 99.9375, 101.21875, 101.734375]);
    expectOutput('heikin-ashi', {}, OHLC, 'close', [100.5, 100.75, 99.25, 102.5, 102.25, 102]);
    expectOutput('heikin-ashi', {}, OHLC, 'high', [102, 103, 101, 104, 105, 104]);
    expectOutput('heikin-ashi', {}, OHLC, 'low', [99, 100, 97, 99.9375, 100, 100]);
    expectOutput('heikin-ashi', {}, OHLC, 'reading', [0, 1, -1, 1, 1, 1]);
  });

  describe('contract', () => testIndicatorContract({create: () => new HeikinAshi(), inputs: candles.slice(0, 3), divergentInput: {open: 90, high: 200, low: 50, close: 150}}));
});

// Day 1: open 10, high 14, low 9, close 13. Day 2: open 13, high 16, low 11, close 12.
// A bar of the day before leads them: the first day an indicator is given may have begun before
// the data did, so it gives nothing for that day and does not hand it on as a previous day.
const DAYS = bars([
  [9, 10, 8, 9, 20260227],
  [10, 12, 9, 11, 20260302],
  [11, 14, 10, 13, 20260302],
  [13, 15, 12, 14, 20260303],
  [14, 16, 11, 12, 20260303],
  [12, 13, 10, 11, 20260304],
]);

describe('session indicators', () => {
  it('give the previous trading day from its first bar on', () => {
    expectOutput('previous-day', {}, DAYS, 'high', [_, _, _, 14, 14, 16]);
    expectOutput('previous-day', {}, DAYS, 'low', [_, _, _, 9, 9, 11]);
    expectOutput('previous-day', {}, DAYS, 'open', [_, _, _, 10, 10, 13]);
    expectOutput('previous-day', {}, DAYS, 'close', [_, _, _, 13, 13, 12]);
  });

  it('give classic pivots and the central pivot range', () => {
    // P = (14 + 9 + 13) / 3 = 12. R1 = 24 - 9, S1 = 24 - 14, R2/S2 = 12 +/- 5, R3 = 14 + 2 * 3, S3 = 9 - 2 * 2.
    const at = (key: string) => computeIndicator(findIndicator('pivots'), {method: 'classic'}, DAYS)[key]![3];
    expect(['pivot', 'r1', 'r2', 'r3', 's1', 's2', 's3', 'cprTop', 'cprBottom'].map(at)).toEqual([12, 15, 17, 20, 10, 7, 5, 12.5, 11.5]);
  });

  it('give the Fibonacci, Camarilla and Woodie levels', () => {
    const levels = (method: string) => {
      const out = computeIndicator(findIndicator('pivots'), {method}, DAYS);
      return ['pivot', 'r1', 'r2', 'r3', 's1', 's2', 's3', 'cprTop', 'cprBottom'].map(k => out[k]![3]!);
    };
    // Range 5: P +/- 0.382, 0.618 and 1 times it.
    levels('fibonacci').forEach((v, i) => expect(v).toBeCloseTo([12, 13.91, 15.09, 17, 10.09, 8.91, 7, 12.5, 11.5][i]!, 12));
    // C = 13 plus or minus 5.5 / 12, / 6 and / 4.
    levels('camarilla').forEach((v, i) => expect(v).toBeCloseTo([12, 13 + 5.5 / 12, 13 + 5.5 / 6, 14.375, 13 - 5.5 / 12, 13 - 5.5 / 6, 11.625, 12.5, 11.5][i]!, 12));
    // P = (14 + 9 + 26) / 4 = 12.25; the CPR runs from the midpoint 11.5 to 2P - 11.5 = 13.
    levels('woodie').forEach((v, i) => expect(v).toBeCloseTo([12.25, 15.5, 17.25, 20.5, 10.5, 7.25, 5.5, 13, 11.5][i]!, 12));
    expect(() => new Pivots('other')).toThrow('unknown pivot method');
  });

  it('give the opening range once its bars have closed, for the rest of the day', () => {
    expectOutput('opening-range', {bars: 2}, DAYS, 'high', [_, _, 14, _, 16, _]);
    expectOutput('opening-range', {bars: 2}, DAYS, 'low', [_, _, 9, _, 11, _]);
    expectOutput('opening-range', {bars: 1}, DAYS, 'high', [_, 12, 12, 15, 15, 13]);
  });

  // Nine bars over two days. Day 1 whole: open 110, high 120, low 90, close 101, so
  // P = (120 + 90 + 101) / 3. Its last two bars alone: open 102, high 107, low 90, P = 99.33.
  const NINE: Row[] = [
    [110, 120, 108, 115, 20260302],
    [115, 116, 104, 105, 20260302],
    [105, 106, 100, 102, 20260302],
    [102, 107, 99, 105, 20260302],
    [105, 106, 90, 101, 20260302],
    [101, 103, 98, 100, 20260303],
    [100, 104, 99, 103, 20260303],
    [103, 105, 101, 102, 20260303],
    [102, 103, 100, 101, 20260303],
  ];
  const run = (id: string, params: Record<string, number | string>, data: SessionBars, key: string) => computeIndicator(findIndicator(id), params, data)[key]!;

  it('give nothing for the first day they are given, which may have begun before the data did', () => {
    const whole = bars([[100, 101, 99, 100, 20260227], ...NINE]);
    const cut = bars(NINE.slice(3));
    // Read whole, day 2 has all of day 1 behind it.
    expect(run('previous-day', {}, whole, 'high').slice(6)).toEqual([120, 120, 120, 120]);
    expect(run('pivots', {}, whole, 'pivot')[6]).toBeCloseTo(311 / 3, 12);
    // The typical prices of the first four bars of day 1: 114.33, 108.33, 102.67 and 103.67.
    expect(run('session-vwap', {}, whole, 'value')[4]).toBeCloseTo(107.25, 12);
    expect(run('opening-range', {bars: 2}, whole, 'high').slice(1, 6)).toEqual([_, 120, 120, 120, 120]);
    // Read from the fourth bar of day 1, what is left of that day is an afternoon. It has no
    // opening range and no session VWAP, and day 2 is not given it as the previous day.
    expect(run('previous-day', {}, cut, 'high')).toEqual([_, _, _, _, _, _]);
    expect(run('pivots', {}, cut, 'pivot')).toEqual([_, _, _, _, _, _]);
    expect(run('session-vwap', {}, cut, 'value').slice(0, 2)).toEqual([_, _]);
    expect(run('opening-range', {bars: 2}, cut, 'high')).toEqual([_, _, _, 104, 104, 104]);
    // Day 2 began in both readings, and what is its own is the same in both.
    expect(run('session-vwap', {}, cut, 'value').slice(2)).toEqual(run('session-vwap', {}, whole, 'value').slice(6));
    expect(run('opening-range', {bars: 2}, cut, 'low').slice(2)).toEqual(run('opening-range', {bars: 2}, whole, 'low').slice(6));
  });

  it('give the same values wherever the reading begins, from the day they can know', () => {
    // Six trading days of five to eight bars, read whole and then from every bar in turn.
    let seed = 11;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const rows: Row[] = [];
    let price = 100;
    [5, 8, 6, 7, 5, 8].forEach((count, d) => {
      for (let i = 0; i < count; i++) {
        const open = price;
        price = open + (rand() - 0.5) * 4;
        rows.push([open, Math.max(open, price) + rand(), Math.min(open, price) - rand(), price, 20260302 + d]);
      }
    });
    // How many days must begin in a reading before the indicator has what it needs.
    const CASES: [id: string, params: Record<string, number | string>, daysBegun: number][] = [
      ['previous-day', {}, 2],
      ['pivots', {method: 'woodie'}, 2],
      ['opening-range', {bars: 3}, 1],
      ['session-vwap', {}, 1],
    ];
    let compared = 0;
    for (const [id, params, daysBegun] of CASES) {
      const whole = computeIndicator(findIndicator(id), params, bars(rows));
      for (let from = 1; from < rows.length; from++) {
        const cut = computeIndicator(findIndicator(id), params, bars(rows.slice(from)));
        let begun = 0;
        let knownFrom = rows.length;
        for (let i = from + 1; i < rows.length && knownFrom === rows.length; i++) {
          if (rows[i]![4] !== rows[i - 1]![4] && ++begun === daysBegun) knownFrom = i;
        }
        for (const key of Object.keys(whole)) {
          for (let i = from; i < rows.length; i++) {
            const got = cut[key]![i - from];
            const what = `${id}.${key} read from bar ${from}, at bar ${i}`;
            if (i < knownFrom) expect(got, what).toBeNull();
            else {
              expect(got, what).toBe(whole[key]![i]);
              if (got !== null) compared++;
            }
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(5000);
  });

  const day = (i: number) => ({open: DAYS.o[i]!, high: DAYS.h[i]!, low: DAYS.l[i]!, close: DAYS.c[i]!, day: DAYS.d[i]!});
  describe('previous day', () => testIndicatorContract({create: () => new PreviousDay(), inputs: [day(0), day(1), day(2), day(3)], divergentInput: {...day(3), high: 30}}));
  describe('pivots', () => testIndicatorContract({create: () => new Pivots('camarilla'), inputs: [day(0), day(1), day(2), day(3), day(4)], divergentInput: {...day(4), day: 20260305}}));
  describe('opening range', () => testIndicatorContract({create: () => new OpeningRange(2), inputs: [day(0), day(1), day(2), day(3)], divergentInput: {...day(3), high: 30}}));
});

/*
 * Bar 1 sits inside bar 0. Bar 2 is outside bar 1 and engulfs it, rising after a falling bar.
 * Bar 3 gaps up and is a doji. Bar 4 gaps down and is a hammer (and, with a tiny body, a doji).
 * Bar 5 is a shooting star (and a doji). Bar 6 engulfs bar 5, falling after a rising bar.
 * Ranges 4, 2.5, 6, 1.5, 3.2, 3.1, 1.6: narrower than both bars before on bars 3 and 6.
 */
const P = bars([
  [10, 12, 8, 11],
  [11, 11.5, 9, 10],
  [9.5, 13, 7, 12],
  [14, 15, 13.5, 14.05],
  [13, 13.2, 10, 13.1],
  [12, 15, 11.9, 12.1],
  [12.5, 12.6, 11, 11.2],
]);
const pattern = (id: string, key = 'value', params: Record<string, number> = {}) => computeIndicator(findIndicator(id), params, P)[key];

describe('bar patterns', () => {
  it('find inside, outside and narrow-range bars', () => {
    expect(pattern('inside-bar')).toEqual([_, 1, 0, 0, 0, 0, 0]);
    expect(pattern('outside-bar')).toEqual([_, 0, 1, 0, 0, 0, 0]);
    expect(pattern('narrow-range', 'value', {period: 3})).toEqual([_, _, 0, 1, 0, 0, 1]);
  });

  it('find gaps and engulfing bars in each direction', () => {
    expect(pattern('gap', 'up')).toEqual([_, 0, 0, 1, 0, 0, 0]);
    expect(pattern('gap', 'down')).toEqual([_, 0, 0, 0, 1, 0, 0]);
    expect(pattern('engulfing', 'bullish')).toEqual([_, 0, 1, 0, 0, 0, 0]);
    // Bar 1's body equals bar 0's, so it covers it without being larger: not engulfing.
    expect(pattern('engulfing', 'bearish')).toEqual([_, 0, 0, 0, 0, 0, 1]);
  });

  it('find dojis, hammers and shooting stars by shape', () => {
    expect(pattern('doji', 'value', {ratio: 0.1})).toEqual([0, 0, 0, 1, 1, 1, 0]);
    expect(pattern('hammer', 'value', {ratio: 2})).toEqual([0, 0, 0, 0, 1, 0, 0]);
    expect(pattern('shooting-star', 'value', {ratio: 2})).toEqual([0, 0, 0, 0, 0, 1, 0]);
  });

  const c = (i: number) => ({open: P.o[i]!, high: P.h[i]!, low: P.l[i]!, close: P.c[i]!});
  const away = {open: 50, high: 60, low: 40, close: 55};
  describe('inside bar', () => testIndicatorContract({create: () => new InsideBar(), inputs: [c(0), c(1)], divergentInput: away}));
  describe('outside bar', () => testIndicatorContract({create: () => new OutsideBar(), inputs: [c(1), c(2)], divergentInput: away}));
  describe('narrow range', () => testIndicatorContract({create: () => new NarrowRange(3), inputs: [c(0), c(1), c(2), c(3)], divergentInput: away}));
  describe('doji', () => testIndicatorContract({create: () => new Doji(0.1), inputs: [c(2), c(3)], divergentInput: away}));
  describe('hammer', () => testIndicatorContract({create: () => new Hammer(2), inputs: [c(3), c(4)], divergentInput: away}));
  describe('shooting star', () => testIndicatorContract({create: () => new ShootingStar(2), inputs: [c(4), c(5)], divergentInput: away}));
  describe('engulfing', () => testIndicatorContract({create: () => new Engulfing(), inputs: [c(1), c(2)], divergentInput: away}));
  describe('gap', () => testIndicatorContract({create: () => new Gap(), inputs: [c(2), c(3)], divergentInput: away}));
});

describe('perfect equity curve', () => {
  it('books every move in full, and places the position on the bar before the move', () => {
    // Moves of 3, 8, 1, 9, 4, 4, 7, 2: +5, -7, +8, -5, 0, +3, -5. The equity adds each one's size
    // on the bar it happens; the position on each bar is the side of the move that follows it.
    expectOutput('perfect-equity', {}, X, 'equity', [0, 5, 12, 20, 25, 25, 28, 33]);
    expectOutput('perfect-equity', {}, X, 'position', [1, -1, 1, -1, 0, 1, -1, _]);
  });

  it('only reads what it has been given; the look-ahead is the placing', () => {
    const curve = new PerfectEquity();
    expect(curve.updates([3, 8, 1], false).map(r => r?.direction)).toEqual([NaN, 1, -1]);
  });

  describe('contract', () => testIndicatorContract({create: () => new PerfectEquity(), inputs: [3, 8, 1], divergentInput: 20}));
});

describe('Stochastic RSI', () => {
  // Two waves on a slow rise, so the RSI moves over every window of five bars.
  const W = closes(Array.from({length: 80}, (_v, i) => 100 + 6 * Math.sin(i / 3) + 3 * Math.sin(i * 1.7) + i * 0.05));
  const stoch = (params: Record<string, number | string> = {}) => computeIndicator(findIndicator('stoch-rsi'), {period: 5, ...params}, W);
  const meanTo = (values: (number | null)[], to: number, n: number) => values.slice(to - n + 1, to + 1).reduce((sum: number, v) => sum + v!, 0) / n;

  it('gives the raw value the library gives, with %K and %D beside it', () => {
    const out = stoch();
    const raw = new StochasticRSI(5).updates(W.c, false);
    expect(out.value).toEqual(raw.map(v => v ?? null));
    // %K is the average of the last three raw values, and %D of the last three %K.
    const first = out.value!.findIndex(v => v !== null);
    expect(first).toBeGreaterThan(0);
    for (let i = first + 2; i < W.t.length; i++) expect(out.k![i], `%K at ${i}`).toBeCloseTo(meanTo(out.value!, i, 3), 12);
    for (let i = first + 4; i < W.t.length; i++) expect(out.d![i], `%D at ${i}`).toBeCloseTo(meanTo(out.k!, i, 3), 12);
    expect(out.k!.slice(0, first + 2).every(v => v === null)).toBe(true);
    expect(out.d!.slice(0, first + 4).every(v => v === null)).toBe(true);
  });

  it('moves a line when its smoothing is changed, and no line before it', () => {
    const base = stoch();
    const k = stoch({k: 5});
    expect(k.value).toEqual(base.value);
    expect(k.k).not.toEqual(base.k);
    const d = stoch({d: 5});
    expect(d.value).toEqual(base.value);
    expect(d.k).toEqual(base.k);
    expect(d.d).not.toEqual(base.d);
  });

  it('has no value while the RSI has not moved over the period', () => {
    // Twenty rises in a row leave the RSI at 100 on every bar, so its highest and lowest are the
    // same. The library answers 100 there, on a scale that runs from 0 to 1.
    const rises = closes([...Array.from({length: 20}, (_v, i) => 100 + i), 119, 117, 118, 116, 119, 121, 118, 117, 120, 122]);
    expect(new StochasticRSI(5).updates(rises.c, false)[15]).toBe(100);
    const out = computeIndicator(findIndicator('stoch-rsi'), {period: 5}, rises);
    for (const key of ['value', 'k', 'd', 'reading']) expect(out[key]![15], key).toBeNull();
    for (const key of ['value', 'k', 'd']) expect(out[key]!.every(v => v === null || (v >= 0 && v <= 1)), `${key} stays between 0 and 1`).toBe(true);
    // Once the RSI moves again there is a value, and the lines follow.
    for (const key of ['value', 'k', 'd', 'reading']) expect(out[key]!.at(-1), key).not.toBeNull();
  });

  describe('contract', () => testIndicatorContract({create: () => new StochasticRSILines(3), inputs: W.c.slice(0, 14), divergentInput: 150}));
});

describe('Elder-Ray with its average', () => {
  // The average of three bars weighs the newest close by a half, and has a value from the third
  // bar: 10, 11, 11, 13, 13, 16.5, 13.25. Bull power is the high less it, bear power the low less it.
  const E = bars([
    [10, 11, 8, 10],
    [12, 13, 10, 12],
    [11, 12, 9, 11],
    [15, 16, 13, 15],
    [13, 14, 11, 13],
    [20, 21, 19, 20],
    [10, 11, 9, 10],
  ]);

  it('gives the average the two powers are measured from', () => {
    expectOutput('elder-ray', {period: 3}, E, 'average', [_, _, 11, 13, 13, 16.5, 13.25]);
    expectOutput('elder-ray', {period: 3}, E, 'bullPower', [_, _, 1, 3, 1, 4.5, -2.25]);
    expectOutput('elder-ray', {period: 3}, E, 'bearPower', [_, _, -2, 0, -2, 2.5, -4.25]);
    // Bullish with both powers above zero, bearish with both below, sideways between.
    expectOutput('elder-ray', {period: 3}, E, 'reading', [_, _, 0, 0, 0, 1, -1]);
  });

  it('gives the powers and the reading the library gives, and holds the average to them on every bar', () => {
    const R = bars(
      Array.from({length: 120}, (_v, i) => {
        const close = 100 + 6 * Math.sin(i / 3) + 3 * Math.sin(i * 1.7) + i * 0.05;
        return [close - 0.4, close + 1 + (i % 3) * 0.3, close - 1.2 - (i % 4) * 0.2, close] as [number, number, number, number];
      })
    );
    const out = computeIndicator(findIndicator('elder-ray'), {period: 13}, R);
    // The indicator as its file was before the average: the library's class by itself.
    const before = defineIndicator({
      id: 'elder-ray',
      name: 'Elder Ray Index',
      group: 'momentum',
      class: 'ElderRay',
      pane: 'separate',
      params: [{key: 'period', label: 'Period', type: 'integer', default: 13, min: 1, max: 1000}],
      construct: ['$period'],
      outputs: [
        {key: 'bullPower', label: 'Bull Power', from: 'bullPower', style: 'histogram'},
        {key: 'bearPower', label: 'Bear Power', from: 'bearPower', style: 'histogram'},
      ],
    });
    const was = computeIndicator(before, {period: 13}, R);
    for (const key of ['bullPower', 'bearPower', 'reading']) expect(out[key], key).toEqual(was[key]);
    expect(new ElderRay(13).updates(R.t.map((_t, i) => ({high: R.h[i]!, low: R.l[i]!, close: R.c[i]!})), false).map(r => r?.bullPower ?? null)).toEqual(out.bullPower);

    const first = out.bullPower!.findIndex(v => v !== null);
    expect(first).toBe(12);
    expect(out.average!.slice(0, first).every(v => v === null)).toBe(true);
    for (let i = first; i < R.t.length; i++) {
      expect(out.average![i], `the high less the bull power at ${i}`).toBeCloseTo(R.h[i]! - out.bullPower![i]!, 10);
      expect(out.average![i], `the low less the bear power at ${i}`).toBeCloseTo(R.l[i]! - out.bearPower![i]!, 10);
    }
    // All three readings come up on these bars.
    expect([...new Set(out.reading!.slice(first))].sort()).toEqual([-1, 0, 1]);
  });

  it('is the class the Elder Ray Index names, with the average drawn over the price', () => {
    const def = findIndicator('elder-ray');
    expect(def.descriptor.class).toBe('ElderRayLines');
    expect(def.pane).toBe('separate');
    expect(def.params.map(p => [p.key, p.default])).toEqual([['period', 13]]);
    expect(def.outputs.map(o => [o.key, o.label, o.style, o.pane])).toEqual([
      ['bullPower', 'Bull Power', 'histogram', undefined],
      ['bearPower', 'Bear Power', 'histogram', undefined],
      ['average', 'Average', undefined, 'price'],
      ['reading', 'Reading', undefined, undefined],
    ]);
  });

  describe('contract', () => testIndicatorContract({create: () => new ElderRayLines(2), inputs: candles.slice(0, 4), divergentInput: {high: 200, low: 50, close: 150}}));
});

describe('the Ichimoku Cloud in full', () => {
  // Each line is the middle of the highest high and the lowest low of its last bars: here the
  // conversion line of 2, the base line of 3 and span B of 4, so there are lines from the fourth
  // bar. Span A is the middle of the conversion line and the base line.
  const K = bars([
    [9, 10, 6, 9],
    [11, 12, 8, 11],
    [10, 11, 9, 10],
    [13, 14, 10, 13],
    [12, 13, 11, 12],
    [15, 16, 12, 15],
    [11.5, 12, 9, 11.5],
    [7, 11, 6, 7],
    [8, 9, 5, 8],
    [11, 11, 9, 11],
    [8.25, 9, 8, 8.25],
  ]);
  const short = {conversion: 2, base: 3, spanB: 4, displacement: 2};

  it('gives the four lines the library gives, and the close as the lagging span', () => {
    expectOutput('ichimoku', short, K, 'conversion', [_, _, _, 11.5, 12, 13.5, 12.5, 9, 8, 8, 9.5]);
    expectOutput('ichimoku', short, K, 'base', [_, _, _, 11, 11.5, 13, 12.5, 11, 8.5, 8, 8]);
    expectOutput('ichimoku', short, K, 'spanA', [_, _, _, 11.25, 11.75, 13.25, 12.5, 10, 8.25, 8, 8.75]);
    expectOutput('ichimoku', short, K, 'spanB', [_, _, _, 10, 11, 12.5, 12.5, 11, 10.5, 8.5, 8]);
    expectOutput('ichimoku', short, K, 'lagging', [_, _, _, 13, 12, 15, 11.5, 7, 8, 11, 8.25]);
  });

  it('gives the cloud under each bar, which is the two spans of the displacement ago', () => {
    expectOutput('ichimoku', short, K, 'cloudA', [_, _, _, _, _, 11.25, 11.75, 13.25, 12.5, 10, 8.25]);
    expectOutput('ichimoku', short, K, 'cloudB', [_, _, _, _, _, 10, 11, 12.5, 12.5, 11, 10.5]);
    // At another displacement the cloud under a bar is another one, and every line is as it was.
    const one = {...short, displacement: 1};
    expectOutput('ichimoku', one, K, 'cloudA', [_, _, _, _, 11.25, 11.75, 13.25, 12.5, 10, 8.25, 8]);
    expectOutput('ichimoku', one, K, 'cloudB', [_, _, _, _, 10, 11, 12.5, 12.5, 11, 10.5, 8.5]);
    expectOutput('ichimoku', one, K, 'spanA', [_, _, _, 11.25, 11.75, 13.25, 12.5, 10, 8.25, 8, 8.75]);
    expectOutput('ichimoku', one, K, 'spanB', [_, _, _, 10, 11, 12.5, 12.5, 11, 10.5, 8.5, 8]);
    expectOutput('ichimoku', one, K, 'lagging', [_, _, _, 13, 12, 15, 11.5, 7, 8, 11, 8.25]);
  });

  it('reads the close against the cloud under its bar: above it, below it, or inside it', () => {
    // 15 is over a cloud from 10 to 11.25, 11.5 is inside one from 11 to 11.75, and 7 and 8 are
    // under theirs. 11 sits on the top edge of its cloud and 8.25 on the bottom edge of its own,
    // and an edge is inside. A bar with no cloud under it yet has no reading.
    expectOutput('ichimoku', short, K, 'reading', [_, _, _, _, _, 1, 0, -1, -1, 0, 0]);
    expectOutput('ichimoku', {...short, displacement: 1}, K, 'reading', [_, _, _, _, 1, 1, -1, -1, -1, 1, 0]);
  });

  it('gives at its old settings the lines it gave before, and holds the rest to them on every bar', () => {
    const R = bars(
      Array.from({length: 300}, (_v, i) => {
        const close = 100 + 8 * Math.sin(i / 11) + 3 * Math.sin(i * 1.7) + i * 0.02;
        return [close - 0.4, close + 1 + (i % 3) * 0.3, close - 1.2 - (i % 4) * 0.2, close] as [number, number, number, number];
      })
    );
    // A chart saved before the displacement was a setting holds the three it had.
    const old = {conversion: 9, base: 26, spanB: 52};
    const out = computeIndicator(findIndicator('ichimoku'), old, R);
    // The indicator as its file was before: the library's class by itself.
    const before = defineIndicator({
      id: 'ichimoku',
      name: 'Ichimoku Cloud',
      group: 'trend',
      class: 'IchimokuCloud',
      pane: 'price',
      params: [
        {key: 'conversion', label: 'Conversion', type: 'integer', default: 9, min: 1, max: 1000},
        {key: 'base', label: 'Base', type: 'integer', default: 26, min: 1, max: 1000},
        {key: 'spanB', label: 'Span B', type: 'integer', default: 52, min: 1, max: 1000},
      ],
      construct: [{baseInterval: '$base', conversionInterval: '$conversion', spanBInterval: '$spanB'}],
      outputs: [
        {key: 'conversion', label: 'Conversion', from: 'conversion'},
        {key: 'base', label: 'Base', from: 'base'},
        {key: 'spanA', label: 'Span A', from: 'spanA'},
        {key: 'spanB', label: 'Span B', from: 'spanB'},
      ],
    });
    const was = computeIndicator(before, old, R);
    for (const key of ['conversion', 'base', 'spanA', 'spanB']) expect(out[key], key).toEqual(was[key]);
    expect(new IchimokuCloud().updates(R.t.map((_t, i) => ({high: R.h[i]!, low: R.l[i]!})), false).map(r => r?.spanA ?? null)).toEqual(out.spanA);

    const first = out.spanA!.findIndex(v => v !== null);
    expect(first).toBe(51);
    for (let i = 0; i < R.t.length; i++) {
      // The lagging span is the close, on the bars that have lines.
      expect(out.lagging![i], `the lagging span at ${i}`).toBe(i < first ? null : R.c[i]);
      // The cloud under a bar is the spans of 26 bars before it, and the reading is the close against it.
      if (i < first + 26) {
        for (const key of ['cloudA', 'cloudB', 'reading']) expect(out[key]![i], `${key} at ${i}`).toBeNull();
        continue;
      }
      const [a, b] = [out.spanA![i - 26]!, out.spanB![i - 26]!];
      expect([out.cloudA![i], out.cloudB![i]], `the cloud under ${i}`).toEqual([a, b]);
      expect(out.reading![i], `the reading at ${i}`).toBe(R.c[i]! > Math.max(a, b) ? 1 : R.c[i]! < Math.min(a, b) ? -1 : 0);
    }
    // All three readings come up on these bars. It is not the library's reading any more,
    // which is the conversion line against the base line.
    expect([...new Set(out.reading!.slice(first + 26))].sort()).toEqual([-1, 0, 1]);
    expect(out.reading).not.toEqual(was.reading);
  });

  it('is the class the Ichimoku Cloud names: its spans drawn ahead of their bar, its lagging span behind, and the cloud under the bar kept off the chart', () => {
    const def = findIndicator('ichimoku');
    expect(def.descriptor.class).toBe('IchimokuLines');
    expect(def.pane).toBe('price');
    expect(def.params.map(p => [p.key, p.default])).toEqual([
      ['conversion', 9],
      ['base', 26],
      ['spanB', 52],
      ['displacement', 26],
    ]);
    expect(def.outputs.map(o => [o.key, o.label, o.ahead, o.behind, o.hidden])).toEqual([
      ['conversion', 'Conversion', undefined, undefined, undefined],
      ['base', 'Base', undefined, undefined, undefined],
      ['spanA', 'Span A', '$displacement', undefined, undefined],
      ['spanB', 'Span B', '$displacement', undefined, undefined],
      ['lagging', 'Lagging', undefined, '$displacement', undefined],
      ['cloudA', 'Cloud A', undefined, undefined, true],
      ['cloudB', 'Cloud B', undefined, undefined, true],
      ['reading', 'Reading', undefined, undefined, undefined],
    ]);
    // The cloud is shaded between the spans as they are drawn, in one tone where span A leads and the other where span B does.
    expect(def.descriptor.fills).toEqual([{between: ['spanA', 'spanB'], tones: ['up', 'down']}]);
  });

  describe('contract', () =>
    testIndicatorContract({
      create: () => new IchimokuLines({conversionInterval: 2, baseInterval: 3, spanBInterval: 4, displacement: 2}),
      inputs: candles.slice(0, 6),
      divergentInput: {high: 200, low: 50, close: 150},
    }));
});
