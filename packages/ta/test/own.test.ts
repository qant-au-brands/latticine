import {describe, expect, it} from 'vitest';
import type {SessionBars} from '@latticine/core';
import {ATR, ElderRay, EMA, IchimokuCloud, LinearRegression, MACD, StochasticRSI} from 'trading-signals';
import {testIndicatorContract} from '../../../vendor/trading-signals/src/fixtures/testIndicatorContract.ts';
import {
  AnchoredVWAP,
  ATRPercentile,
  AverageRange,
  computeIndicator,
  defaultParams,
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
  Hurst,
  IchimokuLines,
  InsideBar,
  KalmanTrend,
  Kurtosis,
  Median,
  NarrowRange,
  NormalisedMACD,
  OpeningRange,
  OutsideBar,
  ParkinsonVolatility,
  PercentileRank,
  PerfectEquity,
  Pivots,
  PreviousDay,
  RegressionChannel,
  rescaledRange,
  SessionProfile,
  SessionVWAP,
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

  // One bar to a trading day. The week of Monday 2 March 2026 is whole: open 10, high 15, low 7 and
  // close 8, and its last bar is a Sunday's. The week after it: open 8, high 13, low 6, close 12.
  // A bar of the Friday before leads them, in a week that may have begun before the data did.
  const SEVEN: Row[] = [
    [9, 10, 8, 9],
    [10, 12, 9, 11],
    [11, 15, 10, 14],
    [14, 14, 7, 8],
    [8, 9, 6, 7],
    [7, 13, 7, 12],
    [12, 13, 11, 12],
  ];
  const on = (days: number[]) => bars(SEVEN.map((row, i): Row => [row[0], row[1], row[2], row[3], days[i]]));
  const WEEKS = on([20260227, 20260302, 20260304, 20260308, 20260309, 20260310, 20260316]);
  // The same bars over months: one of January, February whole, two of March and one of April.
  const MONTHS = on([20260130, 20260202, 20260213, 20260227, 20260302, 20260331, 20260401]);

  it('give the previous trading week and month as they give the previous day', () => {
    for (const [id, data] of [
      ['previous-week', WEEKS],
      ['previous-month', MONTHS],
    ] as const) {
      expectOutput(id, {}, data, 'open', [_, _, _, _, 10, 10, 8]);
      expectOutput(id, {}, data, 'high', [_, _, _, _, 15, 15, 13]);
      expectOutput(id, {}, data, 'low', [_, _, _, _, 7, 7, 6]);
      expectOutput(id, {}, data, 'close', [_, _, _, _, 8, 8, 12]);
    }
    // The days are days still: each bar here is a day, so the previous day is the bar before.
    expectOutput('previous-day', {}, WEEKS, 'high', [_, _, 12, 15, 14, 9, 13]);
    // A week runs from Monday to Sunday whatever the month, and a month whatever the week. The
    // last three bars are Monday 29 and Wednesday 31 December 2025 and Friday 2 January 2026:
    // one week, with the Friday in another month. December is the five bars before that Friday.
    const turn = on([20251128, 20251201, 20251215, 20251226, 20251229, 20251231, 20260102]);
    expectOutput('previous-week', {}, turn, 'high', [_, _, 12, 15, 14, 14, 14]);
    expectOutput('previous-month', {}, turn, 'open', [_, _, _, _, _, _, 10]);
    expectOutput('previous-month', {}, turn, 'high', [_, _, _, _, _, _, 15]);
    expectOutput('previous-month', {}, turn, 'low', [_, _, _, _, _, _, 6]);
    expectOutput('previous-month', {}, turn, 'close', [_, _, _, _, _, _, 12]);
  });

  it('give pivots from the previous week or month, and from the previous day as they come', () => {
    const KEYS = ['pivot', 'r1', 'r2', 'r3', 's1', 's2', 's3', 'cprTop', 'cprBottom'];
    for (const [period, data] of [
      ['week', WEEKS],
      ['month', MONTHS],
    ] as const) {
      const out = computeIndicator(findIndicator('pivots'), {period}, data);
      expect(KEYS.map(k => out[k]![3]), period).toEqual(KEYS.map(() => null));
      // The one before: high 15, low 7, close 8. P = 30 / 3 = 10; R1 = 20 - 7, S1 = 20 - 15; R2 and
      // S2 = 10 +/- 8; R3 = 15 + 2 * 3, S3 = 7 - 2 * 5; the CPR runs from 2P - 11 = 9 to the midpoint 11.
      for (const i of [4, 5]) expect(KEYS.map(k => out[k]![i]), `${period} [${i}]`).toEqual([10, 13, 18, 21, 5, 2, -3, 11, 9]);
      // Then the one of two bars: high 13, low 6, close 12.
      expect(out.pivot![6], period).toBeCloseTo(31 / 3, 12);
      // Woodie's pivot counts the close twice: (15 + 7 + 16) / 4.
      expect(computeIndicator(findIndicator('pivots'), {method: 'woodie', period}, data).pivot![4], period).toBe(9.5);
    }
    // As they come they are the day's, as they were before they had a period.
    expect(defaultParams(findIndicator('pivots'))).toEqual({method: 'classic', period: 'day'});
    for (const method of ['classic', 'fibonacci', 'camarilla', 'woodie']) {
      expect(computeIndicator(findIndicator('pivots'), {method}, DAYS), method).toEqual(computeIndicator(findIndicator('pivots'), {method, period: 'day'}, DAYS));
    }
    // The bar before the third of WEEKS: high 12, low 9, close 11.
    expect(computeIndicator(findIndicator('pivots'), {}, WEEKS).pivot![2]).toBeCloseTo(32 / 3, 12);
    expect(new PreviousDay().period).toBe('day');
    expect(new Pivots('woodie', 'month').period).toBe('month');
    expect(() => new Pivots('classic', 'year')).toThrow('unknown period year');
    expect(() => new PreviousDay('fortnight')).toThrow('unknown period fortnight');
  });

  it('are in the picker as Previous Week and Previous Month, and Pivot Points has the period as its last setting', () => {
    for (const [id, name, period] of [
      ['previous-week', 'Previous Week', 'week'],
      ['previous-month', 'Previous Month', 'month'],
    ] as const) {
      const def = findIndicator(id);
      expect([def.name, def.group, def.pane, def.descriptor.class, def.descriptor.construct]).toEqual([name, 'session', 'price', 'PreviousDay', [period]]);
      expect(def.params).toEqual([]);
      expect(def.outputs.map(o => [o.key, o.label])).toEqual([
        ['open', 'Open'],
        ['high', 'High'],
        ['low', 'Low'],
        ['close', 'Close'],
      ]);
    }
    const pivots = findIndicator('pivots');
    expect(pivots.params.map(p => [p.key, p.label, p.default, p.type === 'choice' ? p.options : null])).toEqual([
      ['method', 'Method', 'classic', ['classic', 'fibonacci', 'camarilla', 'woodie']],
      ['period', 'Period', 'day', ['day', 'week', 'month']],
    ]);
    expect(pivots.descriptor.construct).toEqual(['$method', '$period']);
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

  // Five-minute bars. The first day is one bar, and is not used. The second has a bar every five
  // minutes. The third has none at ten minutes past its first: its third bar opens at fifteen.
  type Timed = [minute: number, high: number, low: number, close: number];
  const DAY_S = 86_400;
  const timed = (days: Timed[][]): SessionBars => {
    const rows = days.flatMap((day, n) => day.map(([minute, high, low, close]) => ({t: n * DAY_S + minute * 60, h: high, l: low, c: close, d: 20260227 + n})));
    return {t: rows.map(r => r.t), o: rows.map(r => r.c), h: rows.map(r => r.h), l: rows.map(r => r.l), c: rows.map(r => r.c), v: rows.map(() => 1), d: rows.map(r => r.d)};
  };
  const FIVES = timed([
    [[0, 10, 8, 9]],
    [
      [0, 12, 9, 11],
      [5, 14, 10, 13],
      [10, 15, 12, 14.5],
      [15, 13, 8, 8.5],
      [20, 12, 9, 10],
    ],
    [
      [0, 21, 19, 20],
      [5, 22, 20, 21],
      [15, 25, 21, 24],
      [20, 24, 18, 18.5],
    ],
  ]);

  it('give the opening range by minutes: the bars that open within them, known from the first bar that opens after them', () => {
    // Ten minutes take the bars at 0 and 5. The range is known at the bar that opens at 10, or
    // at 15 on the day with no bar at 10: nothing says how long a bar is, so a bar must open
    // at or after the end before the range is known to be whole.
    expectOutput('opening-range', {minutes: 10}, FIVES, 'high', [_, _, _, 14, 14, 14, _, _, 22, 22]);
    expectOutput('opening-range', {minutes: 10}, FIVES, 'low', [_, _, _, 9, 9, 9, _, _, 19, 19]);
    // That is one bar later than the same two bars counted as bars.
    expectOutput('opening-range', {bars: 2}, FIVES, 'high', [_, _, 14, 14, 14, 14, _, 22, 22, 22]);
    // Five minutes take the first bar alone, and eleven take the bars at 0, 5 and 10.
    expectOutput('opening-range', {minutes: 5}, FIVES, 'high', [_, _, 12, 12, 12, 12, _, 21, 21, 21]);
    expectOutput('opening-range', {minutes: 11}, FIVES, 'high', [_, _, _, _, 15, 15, _, _, 22, 22]);
    expectOutput('opening-range', {minutes: 11}, FIVES, 'low', [_, _, _, _, 9, 9, _, _, 19, 19]);
    // Minutes that no bar of the day opens after give no range.
    expectOutput('opening-range', {minutes: 21}, FIVES, 'high', [_, _, _, _, _, _, _, _, _, _]);
    expectOutput('opening-range', {minutes: 20}, FIVES, 'high', [_, _, _, _, _, 15, _, _, _, 25]);
    // With minutes the number of bars is not read.
    for (const key of ['high', 'low', 'distance']) {
      expect(run('opening-range', {bars: 1, minutes: 10}, FIVES, key), key).toEqual(run('opening-range', {bars: 4, minutes: 10}, FIVES, key));
    }
    // At 0, as it comes, it is the range by bars that it was.
    expect(defaultParams(findIndicator('opening-range'))).toEqual({bars: 2, minutes: 0});
    for (const key of ['high', 'low']) expect(run('opening-range', {bars: 2, minutes: 0}, FIVES, key), key).toEqual(run('opening-range', {bars: 2}, FIVES, key));
    expect(() => new OpeningRange(2, -1)).toThrow('the minutes must be a whole number of at least 0, not -1');
    expect(() => new OpeningRange(2, 2.5)).toThrow('the minutes must be a whole number of at least 0, not 2.5');
    expect([new OpeningRange(4).getRequiredInputs(), new OpeningRange(4, 30).getRequiredInputs()]).toEqual([5, 3]);
  });

  it('give the distance of the close from the opening range: above it, below it as a negative, and 0 inside it', () => {
    // By minutes: 14.5 over a high of 14, 8.5 under a low of 9, then 10 inside; 24 over 22, then 18.5 under 19.
    expectOutput('opening-range', {minutes: 10}, FIVES, 'distance', [_, _, _, 0.5, -0.5, 0, _, _, 2, -0.5]);
    // By bars the range is known on its last bar, whose close is inside it.
    expectOutput('opening-range', {bars: 2}, FIVES, 'distance', [_, _, 0, 0.5, -0.5, 0, _, 0, 2, -0.5]);
    expectOutput('opening-range', {bars: 2}, DAYS, 'distance', [_, _, 0, _, 0, _]);
    // The first bar alone: 12 and 9, then 15 and 12, then 13 and 10. A close on an edge is inside.
    expectOutput('opening-range', {bars: 1}, DAYS, 'distance', [_, 0, 1, 0, 0, 0]);
    // It is in the price of the chart, in a pane of its own, with the range over the price.
    const def = findIndicator('opening-range');
    expect(def.pane).toBe('price');
    expect(def.params.map(p => [p.key, p.label, p.default, p.type === 'integer' ? [p.min, p.max] : null])).toEqual([
      ['bars', 'Bars', 2, [1, 1000]],
      ['minutes', 'Minutes', 0, [0, 1440]],
    ]);
    expect(def.descriptor.outputs).toEqual([
      {key: 'high', label: 'High', from: 'high'},
      {key: 'low', label: 'Low', from: 'low'},
      {key: 'distance', label: 'Breakout Distance', from: 'distance', pane: 'separate'},
    ]);
  });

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
      // The bars here are an hour apart, so two hours take two of them, known at the third.
      ['opening-range', {minutes: 120}, 1],
      ['session-vwap', {}, 1],
      ['anchored-vwap', {}, 1],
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

  it('give the same week and month wherever the reading begins, from the one they can know', () => {
    // Two bars on each Monday, Wednesday and Friday of the nine weeks from 2 February 2026, which
    // end with the first days of April, read whole and then from every bar in turn.
    let seed = 13;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const rows: Row[] = [];
    const week: number[] = [];
    let price = 100;
    for (let w = 0; w < 9; w++) {
      for (const weekday of [0, 2, 4]) {
        const date = new Date(Date.UTC(2026, 1, 2 + w * 7 + weekday));
        for (let i = 0; i < 2; i++) {
          const open = price;
          price = open + (rand() - 0.5) * 4;
          rows.push([open, Math.max(open, price) + rand(), Math.min(open, price) - rand(), price, date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate()]);
          week.push(w);
        }
      }
    }
    const month = rows.map(row => Math.floor(row[4]! / 100));
    expect([...new Set(month)]).toEqual([202602, 202603, 202604]);
    // Which week or month each bar is in, counted here and not by the class.
    const CASES: [id: string, params: Record<string, number | string>, period: number[]][] = [
      ['previous-week', {}, week],
      ['previous-month', {}, month],
      ['pivots', {method: 'camarilla', period: 'week'}, week],
      ['pivots', {period: 'month'}, month],
    ];
    const compared = CASES.map(([id, params, period]) => {
      let count = 0;
      const whole = computeIndicator(findIndicator(id), params, bars(rows));
      for (let from = 1; from < rows.length; from++) {
        const cut = computeIndicator(findIndicator(id), params, bars(rows.slice(from)));
        // Two weeks or months must begin in a reading before it has a whole one behind it.
        let begun = 0;
        let knownFrom = rows.length;
        for (let i = from + 1; i < rows.length && knownFrom === rows.length; i++) {
          if (period[i] !== period[i - 1] && ++begun === 2) knownFrom = i;
        }
        for (const key of Object.keys(whole)) {
          for (let i = from; i < rows.length; i++) {
            const got = cut[key]![i - from];
            const what = `${id}.${key} read from bar ${from}, at bar ${i}`;
            if (i < knownFrom) expect(got, what).toBeNull();
            else {
              expect(got, what).toBe(whole[key]![i]);
              if (got !== null) count++;
            }
          }
        }
      }
      return count;
    });
    // Few readings begin early enough to have a whole month behind them: those from the bars of February.
    expect(compared.map(count => count > 0)).toEqual([true, true, true, true]);
    expect(compared[0]! + compared[2]!).toBeGreaterThan(10000);
  });

  const day = (i: number) => ({open: DAYS.o[i]!, high: DAYS.h[i]!, low: DAYS.l[i]!, close: DAYS.c[i]!, day: DAYS.d[i]!, time: DAYS.t[i]!});
  describe('previous day', () => testIndicatorContract({create: () => new PreviousDay(), inputs: [day(0), day(1), day(2), day(3)], divergentInput: {...day(3), high: 30}}));
  describe('pivots', () => testIndicatorContract({create: () => new Pivots('camarilla'), inputs: [day(0), day(1), day(2), day(3), day(4)], divergentInput: {...day(4), day: 20260305}}));
  const span = (data: SessionBars, i: number) => ({open: data.o[i]!, high: data.h[i]!, low: data.l[i]!, close: data.c[i]!, day: data.d[i]!});
  describe('previous week', () =>
    testIndicatorContract({create: () => new PreviousDay('week'), inputs: [0, 1, 2, 3, 4, 5].map(i => span(WEEKS, i)), divergentInput: {...span(WEEKS, 5), day: 20260316}}));
  describe('pivots by the month', () =>
    testIndicatorContract({create: () => new Pivots('woodie', 'month'), inputs: [0, 1, 2, 3, 4, 5].map(i => span(MONTHS, i)), divergentInput: {...span(MONTHS, 5), day: 20260401}}));
  describe('opening range', () => testIndicatorContract({create: () => new OpeningRange(2), inputs: [day(0), day(1), day(2), day(3)], divergentInput: {...day(3), high: 30}}));
  const five = (i: number) => ({open: FIVES.o[i]!, high: FIVES.h[i]!, low: FIVES.l[i]!, close: FIVES.c[i]!, day: FIVES.d[i]!, time: FIVES.t[i]!});
  describe('opening range by minutes', () =>
    testIndicatorContract({create: () => new OpeningRange(2, 10), inputs: [0, 1, 2, 3].map(five), divergentInput: {...five(3), time: FIVES.t[2]! + 60}}));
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

describe('anchored VWAP', () => {
  // A bar here is its high, low, close, volume and trading day. The typical price is
  // (high + low + close) / 3, and every value below is worked from the typical prices by hand.
  type Traded = [high: number, low: number, close: number, volume: number, day?: number];
  const HOUR = 3600;
  /** Midnight UTC on 2 March 2026, a Monday. */
  const FIRST = Date.UTC(2026, 2, 2) / 1000;
  const traded = (rows: Traded[]): SessionBars => ({
    t: rows.map((_row, i) => FIRST + i * HOUR),
    o: rows.map(r => r[2]),
    h: rows.map(r => r[0]),
    l: rows.map(r => r[1]),
    c: rows.map(r => r[2]),
    v: rows.map(r => r[3]),
    d: rows.map(r => r[4] ?? 20260302),
  });
  /** A bar whose typical price is `price`. */
  const at = (price: number, volume: number, day?: number): Traded => [price + 1, price - 1, price, volume, day];
  const vwap = (params: Record<string, number | string>, data: SessionBars, key = 'value', zone?: string) =>
    computeIndicator(findIndicator('anchored-vwap'), params, data, zone)[key]!;
  const near = (got: (number | null)[], expected: (number | null)[]) => {
    expect(got.length).toBe(expected.length);
    got.forEach((v, i) => (expected[i] === null ? expect(v, `[${i}]`).toBeNull() : expect(v, `[${i}]`).toBeCloseTo(expected[i]!, 12)));
  };

  /** Twenty-four hourly bars for each of seven trading days from Monday 2 March 2026 and for the first of April: prices on a walk, volumes from 1 to 9. */
  function walked(): SessionBars {
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const rows: Traded[] = [];
    let price = 100;
    [20260302, 20260303, 20260304, 20260305, 20260306, 20260309, 20260310, 20260401].forEach(day => {
      for (let i = 0; i < 24; i++) {
        const open = price;
        price = open + (rand() - 0.5) * 4;
        rows.push([Math.max(open, price) + rand(), Math.min(open, price) - rand(), price, 1 + Math.floor(rand() * 9), day]);
      }
    });
    return traded(rows);
  }

  const ANCHORED: Record<string, number | string>[] = [
    {anchor: 'session'},
    {anchor: 'week'},
    {anchor: 'month'},
    {anchor: 'time', time: '2026-03-04 10:00'},
    {anchor: 'highest', bars: 15},
    {anchor: 'lowest', bars: 15},
  ];

  // Typical prices 10, 20, 30, 10, 40 and 20, on volumes 1, 3, 2, 2, 2 and 1.
  const six = (days: number[]) => traded([at(10, 1, days[0]), at(20, 3, days[1]), at(30, 2, days[2]), at(10, 2, days[3]), at(40, 2, days[4]), at(20, 1, days[5])]);
  const SIX = six([20260227, 20260227, 20260302, 20260302, 20260302, 20260303]);

  it('is anchored to the session as it comes, with two pairs of bands', () => {
    expect(defaultParams(findIndicator('anchored-vwap'))).toEqual({anchor: 'session', time: '2026-01-01 00:00', bars: 20, band1: 1, band2: 2});
    expect(Object.keys(computeIndicator(findIndicator('anchored-vwap'), {}, SIX))).toEqual(['value', 'upper1', 'lower1', 'upper2', 'lower2']);
    // The first pair is the one shaded between.
    expect(findIndicator('anchored-vwap').descriptor.fills).toEqual([{between: ['upper1', 'lower1']}]);
  });

  it('begins again with each trading day, and gives none for the first day it is given', () => {
    // The second day: 30 on 2. Then 10 on 2: the average is 20 and each price is 10 from it.
    // Then 40 on 2: the average is 80 / 3, and the prices lie 10 / 3, 50 / 3 and 40 / 3 from
    // it, so the squares, each on a third of the volume, average 1400 / 9.
    const dev = Math.sqrt(1400) / 3;
    near(vwap({}, SIX), [_, _, 30, 20, 80 / 3, 20]);
    near(vwap({}, SIX, 'upper1'), [_, _, 30, 30, 80 / 3 + dev, 20]);
    near(vwap({}, SIX, 'lower1'), [_, _, 30, 10, 80 / 3 - dev, 20]);
    near(vwap({}, SIX, 'upper2'), [_, _, 30, 40, 80 / 3 + 2 * dev, 20]);
    near(vwap({}, SIX, 'lower2'), [_, _, 30, 0, 80 / 3 - 2 * dev, 20]);
  });

  /** The line of the session VWAP's own class, which no indicator file names: what the session VWAP gave before it had bands. */
  const sessionLine = (data: SessionBars) => {
    const own = new SessionVWAP();
    return data.t.map((_t, i) => own.add({high: data.h[i]!, low: data.l[i]!, close: data.c[i]!, volume: data.v[i]!, day: data.d[i]!}));
  };

  it('is the session VWAP where its anchor is the session', () => {
    const data = walked();
    expect(vwap({anchor: 'session'}, data)).toEqual(sessionLine(data));
    expect(vwap({anchor: 'session'}, data).filter(v => v !== null).length).toBeGreaterThan(30);
  });

  describe('the session VWAP', () => {
    const BANDS = ['upper1', 'lower1', 'upper2', 'lower2'];
    const session = (params: Record<string, number | string>, data: SessionBars, key = 'value') => computeIndicator(findIndicator('session-vwap'), params, data)[key]!;

    it('gives the line it gave before it had bands, whatever they are set to', () => {
      const data = walked();
      expect(session({}, data)).toEqual(sessionLine(data));
      expect(session({band1: 1.5, band2: 3}, data)).toEqual(sessionLine(data));
      expect(session({}, data).filter(v => v !== null).length).toBeGreaterThan(30);
    });

    it('comes with no bands: each pair is switched on by its width', () => {
      expect(defaultParams(findIndicator('session-vwap'))).toEqual({band1: 0, band2: 0});
      const data = walked();
      for (const key of BANDS) expect(session({}, data, key).every(v => v === null), key).toBe(true);
      // One pair alone.
      for (const key of ['upper1', 'lower1']) expect(session({band2: 2}, data, key).every(v => v === null), key).toBe(true);
      for (const key of ['upper2', 'lower2']) expect(session({band2: 2}, data, key), key).toEqual(vwap({}, data, key));
    });

    it('has the bands of the anchored VWAP as that comes, at the same widths', () => {
      const data = walked();
      for (const key of ['value', ...BANDS]) expect(session({band1: 1, band2: 2}, data, key), key).toEqual(vwap({}, data, key));
      // The six bars above: on the second day the average is 30, then 20 with each price 10
      // from it, then 80 / 3 with a deviation of a third of the root of 1400.
      const dev = Math.sqrt(1400) / 3;
      near(session({band1: 1, band2: 2}, SIX, 'upper1'), [_, _, 30, 30, 80 / 3 + dev, 20]);
      near(session({band1: 0.5, band2: 3}, SIX, 'lower1'), [_, _, 30, 15, 80 / 3 - dev / 2, 20]);
      near(session({band1: 0.5, band2: 3}, SIX, 'lower2'), [_, _, 30, -10, 80 / 3 - 3 * dev, 20]);
    });

    it('is drawn over the price, shaded between its first pair of bands', () => {
      const def = findIndicator('session-vwap');
      expect(def.descriptor.class).toBe('AnchoredVWAP');
      expect([def.name, def.group, def.pane]).toEqual(['Session VWAP', 'session', 'price']);
      expect(def.params.map(p => [p.key, p.label, p.default, p.type === 'number' ? [p.min, p.max, p.step] : null])).toEqual([
        ['band1', 'Band 1', 0, [0, 10, 0.1]],
        ['band2', 'Band 2', 0, [0, 10, 0.1]],
      ]);
      expect(def.outputs.map(o => [o.key, o.label])).toEqual([
        ['value', 'Session VWAP'],
        ['upper1', 'Upper 1'],
        ['lower1', 'Lower 1'],
        ['upper2', 'Upper 2'],
        ['lower2', 'Lower 2'],
      ]);
      expect(def.descriptor.fills).toEqual([{between: ['upper1', 'lower1']}]);
    });
  });

  it('puts its bands at the widths asked for, and draws none at a width of 0', () => {
    const value = vwap({}, SIX);
    const dev = [_, _, 0, 10, Math.sqrt(1400) / 3, 0];
    const wide = {band1: 0.5, band2: 3};
    expect(vwap(wide, SIX)).toEqual(value);
    near(vwap(wide, SIX, 'upper1'), value.map((v, i) => (v === null ? _ : v + 0.5 * dev[i]!)));
    near(vwap(wide, SIX, 'lower1'), value.map((v, i) => (v === null ? _ : v - 0.5 * dev[i]!)));
    near(vwap(wide, SIX, 'upper2'), value.map((v, i) => (v === null ? _ : v + 3 * dev[i]!)));
    near(vwap(wide, SIX, 'lower2'), value.map((v, i) => (v === null ? _ : v - 3 * dev[i]!)));
    // A width of 0 is no band, and the line and the other pair are as they were.
    const none = [_, _, _, _, _, _];
    expect(vwap({band1: 0}, SIX, 'upper1')).toEqual(none);
    expect(vwap({band1: 0}, SIX, 'lower1')).toEqual(none);
    expect(vwap({band1: 0}, SIX)).toEqual(value);
    expect(vwap({band1: 0}, SIX, 'upper2')).toEqual(vwap({}, SIX, 'upper2'));
    expect(vwap({band2: 0}, SIX, 'upper2')).toEqual(none);
    expect(vwap({band2: 0}, SIX, 'lower2')).toEqual(none);
    expect(vwap({band2: 0}, SIX, 'lower1')).toEqual(vwap({}, SIX, 'lower1'));
  });

  it('begins at the first bar that opens at or after a moment', () => {
    const from = (time: string, zone?: string) => vwap({anchor: 'time', time}, SIX, 'value', zone);
    // From the second bar: 20, then 120 / 5, 140 / 7, 220 / 9 and 240 / 10.
    near(from('2026-03-02 01:00'), [_, 20, 24, 20, 220 / 9, 24]);
    // 20 on 3 and 30 on 2 lie 4 and 6 from 24: the squares average (3 * 16 + 2 * 36) / 5 = 24.
    expect(vwap({anchor: 'time', time: '2026-03-02 01:00'}, SIX, 'upper1')[2]).toBeCloseTo(24 + Math.sqrt(24), 12);
    expect(vwap({anchor: 'time', time: '2026-03-02 01:00'}, SIX, 'lower2')[3]).toBeCloseTo(20 - 2 * Math.sqrt(400 / 7), 12);
    // A minute later no bar opens until the third: 30, then 80 / 4, 160 / 6 and 180 / 7.
    near(from('2026-03-02 01:01'), [_, _, 30, 20, 80 / 3, 180 / 7]);
    // A moment before the bars is the first of them, and one after them is never reached.
    near(from('2026-03-01 00:00'), [10, 70 / 4, 130 / 6, 150 / 8, 230 / 10, 250 / 11]);
    expect(from('2026-03-02 06:00')).toEqual([_, _, _, _, _, _]);
    // The moment is on the clock it is run with: midnight in New York is 05:00 UTC that day.
    near(from('2026-03-02 00:00', 'America/New_York'), [_, _, _, _, _, 20]);
    near(from('2026-03-02 00:00', 'UTC'), [10, 70 / 4, 130 / 6, 150 / 8, 230 / 10, 250 / 11]);
    // The first day of the bars is used whole: nothing is known of a moment but the bars after it.
    expect(from('2026-03-02 00:00')[0]).toBe(10);
  });

  it('begins again with each trading week, from its Monday, and gives none for the first week it is given', () => {
    // A Friday, then Monday, Wednesday and Sunday of the next week, then Monday and Tuesday of the one after.
    near(vwap({anchor: 'week'}, six([20260227, 20260302, 20260304, 20260308, 20260309, 20260310])), [_, 20, 24, 20, 40, 100 / 3]);
    // The last day of a year and the first of the next are one week where they fall in one.
    near(vwap({anchor: 'week'}, six([20261224, 20261228, 20261231, 20270101, 20270104, 20270105])), [_, 20, 24, 20, 40, 100 / 3]);
    // Every bar of one week: there is no second week to begin.
    expect(vwap({anchor: 'week'}, six([20260302, 20260303, 20260304, 20260305, 20260306, 20260308]))).toEqual([_, _, _, _, _, _]);
  });

  it('begins again with each trading month, and gives none for the first month it is given', () => {
    near(vwap({anchor: 'month'}, six([20260227, 20260302, 20260331, 20260401, 20260402, 20260501])), [_, 20, 24, 10, 25, 20]);
    // December into January: the month is of its year.
    near(vwap({anchor: 'month'}, six([20261224, 20261228, 20261231, 20270101, 20270104, 20280104])), [_, _, _, 10, 25, 20]);
  });

  // Typical prices 11, 14, 12, 12, 13, 14, 13 and 12 on volumes 1, 2, 1, 3, 2, 1, 2 and 1.
  const EIGHT = traded([
    [12, 9, 12, 1],
    [15, 12, 15, 2],
    [14, 11, 11, 1],
    [13, 10, 13, 3],
    [15, 12, 12, 2],
    [15, 13, 14, 1],
    [14, 12, 13, 2],
    [13, 11, 12, 1],
  ]);

  it('begins at the bar of the highest high of the last bars, this one included', () => {
    // Of three bars: none until there are three. Then the high of 15 on the second bar holds
    // for two bars (14 on 2 and 12 on 1, then 12 on 3 more). The fifth bar makes 15 again as
    // the first leaves, and begins it. The sixth only equals it, so the fifth still holds,
    // until it leaves in its turn and the sixth is the highest left.
    near(vwap({anchor: 'highest', bars: 3}, EIGHT), [_, _, 40 / 3, 38 / 3, 13, 40 / 3, 66 / 5, 13]);
    // On the fourth bar 14, 12 and 12 lie 4 / 3, 2 / 3 and 2 / 3 from 38 / 3: the squares average 8 / 9.
    expect(vwap({anchor: 'highest', bars: 3}, EIGHT, 'upper1')[3]).toBeCloseTo(38 / 3 + Math.sqrt(8) / 3, 12);
    expect(vwap({anchor: 'highest', bars: 3}, EIGHT, 'lower2')[3]).toBeCloseTo(38 / 3 - (2 * Math.sqrt(8)) / 3, 12);
    // A bar that begins it is alone in it: the bands are on the line.
    expect(['value', 'upper1', 'lower1', 'upper2', 'lower2'].map(key => vwap({anchor: 'highest', bars: 3}, EIGHT, key)[4])).toEqual([13, 13, 13, 13, 13]);
    // Of one bar, every bar is its own highest.
    near(vwap({anchor: 'highest', bars: 1}, EIGHT), [11, 14, 12, 12, 13, 14, 13, 12]);
    // Of more bars than there are, there is nothing.
    expect(vwap({anchor: 'highest', bars: 9}, EIGHT)).toEqual([_, _, _, _, _, _, _, _]);
  });

  it('begins at the bar of the lowest low of the last bars, the earlier of two that share it', () => {
    // The lows are 9, 12, 11, 10, 12, 13, 12 and 11. The fourth bar holds for three bars. Then
    // the fifth and the seventh share a low of 12 and the fifth, the earlier, begins it.
    near(vwap({anchor: 'lowest', bars: 3}, EIGHT), [_, _, 51 / 4, 12, 62 / 5, 38 / 3, 66 / 5, 12]);
  });

  it('never reads a bar after the one it gives a value for', () => {
    // Each anchor, read whole and then with the bars cut after every bar in turn.
    const data = walked();
    const cut = (to: number): SessionBars => ({t: data.t.slice(0, to), o: data.o.slice(0, to), h: data.h.slice(0, to), l: data.l.slice(0, to), c: data.c.slice(0, to), v: data.v.slice(0, to), d: data.d.slice(0, to)});
    let compared = 0;
    for (const params of ANCHORED) {
      const whole = computeIndicator(findIndicator('anchored-vwap'), params, data);
      for (let to = 1; to < data.t.length; to += 7) {
        const part = computeIndicator(findIndicator('anchored-vwap'), params, cut(to));
        for (const key of Object.keys(whole)) {
          expect(part[key]!.at(-1), `${JSON.stringify(params)} ${key} at bar ${to - 1}`).toBe(whole[key]![to - 1]);
          compared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(400);
  });

  it('is, on every bar, the average and the deviation worked apart from the bars since its anchor', () => {
    // Worked here in two passes from the definition: the average of the typical prices by
    // volume, then the root of the average squared distance from it by volume. The class
    // carries both from bar to bar in one pass.
    const data = walked();
    const typical = data.h.map((h, i) => (h + data.l[i]! + data.c[i]!) / 3);
    const monday = (day: number) => {
      const date = new Date(Date.UTC(Math.floor(day / 10_000), (Math.floor(day / 100) % 100) - 1, day % 100));
      return date.getTime() - ((date.getUTCDay() + 6) % 7) * 86_400_000;
    };
    /** The first bar of the run that bar `i` is in, by a key of the trading day, or null in the first run. */
    const runStart = (i: number, key: (day: number) => number) => {
      let start = i;
      while (start > 0 && key(data.d[start - 1]!) === key(data.d[i]!)) start--;
      return start === 0 ? null : start;
    };
    const extreme = (i: number, n: number, pick: (from: number) => number) => (i < n - 1 ? null : pick(i - n + 1));
    const anchors: [params: Record<string, number | string>, start: (i: number) => number | null][] = [
      [{anchor: 'session'}, i => runStart(i, day => day)],
      [{anchor: 'week'}, i => runStart(i, monday)],
      [{anchor: 'month'}, i => runStart(i, day => Math.floor(day / 100))],
      [{anchor: 'time', time: '2026-03-04 10:00'}, i => (data.t[i]! < FIRST + 58 * HOUR ? null : 58)],
      [
        {anchor: 'highest', bars: 15},
        i =>
          extreme(i, 15, from => {
            let best = from;
            for (let j = from + 1; j <= i; j++) if (data.h[j]! > data.h[best]!) best = j;
            return best;
          }),
      ],
      [
        {anchor: 'lowest', bars: 15},
        i =>
          extreme(i, 15, from => {
            let best = from;
            for (let j = from + 1; j <= i; j++) if (data.l[j]! < data.l[best]!) best = j;
            return best;
          }),
      ],
    ];
    let compared = 0;
    for (const [params, start] of anchors) {
      const out = computeIndicator(findIndicator('anchored-vwap'), {...params, band1: 1.5, band2: 2.5}, data);
      for (let i = 0; i < data.t.length; i++) {
        const from = start(i);
        const what = `${JSON.stringify(params)} at bar ${i}`;
        if (from === null) {
          expect(out.value![i], what).toBeNull();
          continue;
        }
        let volume = 0;
        let priceVolume = 0;
        for (let j = from; j <= i; j++) {
          volume += data.v[j]!;
          priceVolume += typical[j]! * data.v[j]!;
        }
        const mean = priceVolume / volume;
        let squares = 0;
        for (let j = from; j <= i; j++) squares += data.v[j]! * (typical[j]! - mean) ** 2;
        const dev = Math.sqrt(squares / volume);
        expect(out.value![i], what).toBeCloseTo(mean, 10);
        expect(out.upper1![i], what).toBeCloseTo(mean + 1.5 * dev, 10);
        expect(out.lower1![i], what).toBeCloseTo(mean - 1.5 * dev, 10);
        expect(out.upper2![i], what).toBeCloseTo(mean + 2.5 * dev, 10);
        expect(out.lower2![i], what).toBeCloseTo(mean - 2.5 * dev, 10);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(700);
  });

  it('has no value while nothing has traded since its anchor, and counts a volume below zero as none', () => {
    // The second day opens on two bars with no volume.
    near(vwap({}, traded([at(10, 1, 20260227), at(20, 0), at(30, 0), at(40, 2), at(10, 2)])), [_, _, _, 40, 25]);
    near(vwap({}, traded([at(10, 1, 20260227), at(20, -5), at(30, 1), at(40, 1)])), [_, _, 30, 35]);
    near(vwap({anchor: 'highest', bars: 2}, traded([at(10, 0), at(20, 0), at(15, 3), at(12, 1)])), [_, _, 15, 57 / 4]);
  });

  it('goes back to the result before where the last bar is replaced by one with no value', () => {
    const bar = (price: number, volume: number, day: number) => ({high: price + 1, low: price - 1, close: price, volume, day, time: 0});
    const line = new AnchoredVWAP('session', 0, 1, 1, 2);
    expect(line.add(bar(5, 1, 20260227))).toBeNull();
    expect(line.add(bar(10, 1, 20260302))!.value).toBe(10);
    expect(line.add(bar(20, 1, 20260303))!.value).toBe(20);
    // Nothing traded on the bar that takes its place, so its day has no value yet.
    expect(line.replace(bar(20, 0, 20260303))).toBeNull();
    expect(line.getResult()!.value).toBe(10);
    expect(line.replace(bar(30, 2, 20260303))!.value).toBe(30);
  });

  it('is as it was where a bar is replaced, however far back its extreme is looked for', () => {
    // Every bar is given as another, replaced by a third, and replaced by itself: the reading
    // must then be what one that was only ever added to gives. The bars an extreme is looked for
    // in are kept apart from what the library copies before each input, and this holds them to it.
    const data = walked();
    const bar = (i: number) => ({high: data.h[i]!, low: data.l[i]!, close: data.c[i]!, volume: data.v[i]!, day: data.d[i]!, time: data.t[i]!});
    for (const [anchor, bars] of [
      ['highest', 1],
      ['highest', 5],
      ['lowest', 15],
    ] as const) {
      const plain = new AnchoredVWAP(anchor, 0, bars, 1, 2);
      const replaced = new AnchoredVWAP(anchor, 0, bars, 1, 2);
      for (let i = 0; i < 80; i++) {
        const expected = plain.add(bar(i));
        replaced.add({...bar(i), high: 500, low: 1, volume: 50});
        replaced.replace({...bar(i), high: 400, low: 2});
        expect(replaced.replace(bar(i)), `${anchor} of ${bars} at bar ${i}`).toEqual(expected);
      }
    }
  });

  it('refuses an anchor it does not have, and bars that are not a whole number of at least 1', () => {
    expect(() => new AnchoredVWAP('other' as never, 0, 3, 1, 2)).toThrow('unknown anchor: other');
    expect(() => new AnchoredVWAP('highest', 0, 0, 1, 2)).toThrow('the bars must be a whole number of at least 1, not 0');
    expect(() => new AnchoredVWAP('lowest', 0, 2.5, 1, 2)).toThrow('the bars must be a whole number of at least 1, not 2.5');
  });

  it('says how many bars it needs before its first value', () => {
    // One from a moment; a bar of a first day, week or month and one of the next; and the bars an extreme is looked for in.
    const needs = (anchor: ConstructorParameters<typeof AnchoredVWAP>[0], bars: number) => new AnchoredVWAP(anchor, 0, bars, 1, 2).getRequiredInputs();
    expect([needs('time', 7), needs('session', 7), needs('week', 7), needs('month', 7), needs('highest', 7), needs('lowest', 9)]).toEqual([1, 2, 2, 2, 7, 9]);
  });

  const candle = (i: number) => ({high: EIGHT.h[i]!, low: EIGHT.l[i]!, close: EIGHT.c[i]!, volume: EIGHT.v[i]!, day: [20260227, 20260302, 20260302, 20260303, 20260309][i]!, time: i * HOUR});
  const inputs = [candle(0), candle(1), candle(2), candle(3), candle(4)];
  describe('from an extreme', () => testIndicatorContract({create: () => new AnchoredVWAP('highest', 0, 3, 1, 2), inputs, divergentInput: {...candle(4), high: 30, volume: 9}}));
  describe('from a moment', () => testIndicatorContract({create: () => new AnchoredVWAP('time', 2 * HOUR, 1, 1, 2), inputs, divergentInput: {...candle(4), close: 30, volume: 9}}));
  describe('with each session', () => testIndicatorContract({create: () => new AnchoredVWAP('session', 0, 1, 1, 0), inputs, divergentInput: {...candle(4), day: 20260303}}));
  describe('with each week', () => testIndicatorContract({create: () => new AnchoredVWAP('week', 0, 1, 0, 2), inputs: inputs.slice(0, 4), divergentInput: {...candle(3), day: 20260309}}));
  describe('with each month', () => testIndicatorContract({create: () => new AnchoredVWAP('month', 0, 1, 1, 2), inputs: inputs.slice(0, 4), divergentInput: {...candle(3), day: 20260401}}));
});

/** 120 bars that rise and fall, with ranges that change from bar to bar. */
const R = bars(
  Array.from({length: 120}, (_v, i) => {
    const close = 100 + 6 * Math.sin(i / 3) + 3 * Math.sin(i * 1.7) + i * 0.05;
    return [close - 0.4, close + 1 + (i % 3) * 0.3, close - 1.2 - (i % 4) * 0.2, close] as [number, number, number, number];
  })
);
const candlesOf = (data: SessionBars) => data.t.map((_t, i) => ({high: data.h[i]!, low: data.l[i]!, close: data.c[i]!}));

describe('volatility-normalised MACD', () => {
  // Fast 2, slow 3, signal 2 and an ATR of 2. The averages of the close: fast 10, 11.33, 11.11,
  // 13.70, 13.23, 17.74, 12.58 and slow 10, 11, 11, 13, 13, 16.5, 13.25. The true ranges are 2, 3,
  // 2, 5, 4, 8, 11, and the ATR from the second bar 2.5, 2.25, 3.625, 3.8125, 5.90625, 8.453125.
  // The line is the fast less the slow, over the ATR, times 100, from the third bar. The signal
  // weighs the newest line by two thirds, and begins as the line.
  const N = bars([
    [10, 11, 9, 10],
    [12, 13, 11, 12],
    [11, 12, 10, 11],
    [15, 16, 13, 15],
    [13, 14, 11, 13],
    [20, 21, 19, 20],
    [10, 11, 9, 10],
  ]);
  const small = {fast: 2, slow: 3, signal: 2, atr: 2};

  it('gives the line, its signal and the histogram, worked by hand', () => {
    expectOutput('macd-norm', small, N, 'macd', [_, _, 400 / 81, 15200 / 783, 30400 / 4941, 968000 / 45927, -3118400 / 394389]);
    expectOutput('macd-norm', small, N, 'signal', [_, _, 4.938271604938271, 14.587767844472825, 8.964323073570817, 17.039391975670718, 0.4085211655605659]);
    expectOutput('macd-norm', small, N, 'histogram', [_, _, 0, 4.824748119767277, -2.811722385451004, 4.037534451049949, -8.315435405055075]);
    // Bullish with the line above its signal, bearish with it below, and neither on the bar the signal begins as the line.
    expectOutput('macd-norm', small, N, 'reading', [_, _, 0, 1, -1, 1, -1]);
  });

  it('marks the bars beyond its two levels', () => {
    // The line is 4.94, 19.41, 6.15, 21.08, -7.91.
    const levels = {...small, overbought: 15, oversold: -5};
    expectOutput('macd-norm', levels, N, 'overbought', [_, _, 0, 1, 0, 1, 0]);
    expectOutput('macd-norm', levels, N, 'oversold', [_, _, 0, 0, 0, 0, 1]);
    // The levels move nothing else.
    expectOutput('macd-norm', levels, N, 'macd', [_, _, 400 / 81, 15200 / 783, 30400 / 4941, 968000 / 45927, -3118400 / 394389]);
  });

  it('holds the top of its fraction to the MACD line of the library and the bottom to its ATR, on every bar', () => {
    const out = computeIndicator(findIndicator('macd-norm'), {}, R);
    const top = new MACD(new EMA(12), new EMA(26), new EMA(9)).updates(R.c, false).map(r => r?.macd ?? null);
    const bottom = new ATR(26).updates(candlesOf(R), false);
    const smoothed = new EMA(9);
    expect(out.macd!.findIndex(v => v !== null)).toBe(25);
    for (let i = 0; i < R.t.length; i++) {
      if (i < 25) {
        for (const key of ['macd', 'signal', 'histogram', 'reading', 'overbought', 'oversold']) expect(out[key]![i], `${key} at ${i}`).toBeNull();
        continue;
      }
      const line = (top[i]! / bottom[i]!) * 100;
      expect(out.macd![i], `the line at ${i}`).toBe(line);
      // The signal is the library's own average of the line.
      const signal = smoothed.update(line, false);
      expect(out.signal![i], `the signal at ${i}`).toBeCloseTo(signal, 10);
      expect(out.histogram![i], `the histogram at ${i}`).toBeCloseTo(line - signal, 10);
      expect(out.reading![i], `the reading at ${i}`).toBe(Math.sign(out.histogram![i]!));
    }
    expect([...new Set(out.reading!.slice(25))].sort()).toEqual([-1, 0, 1]);
  });

  it('waits for the ATR where its period is the longer one', () => {
    const out = computeIndicator(findIndicator('macd-norm'), {atr: 40}, R);
    expect(out.macd!.findIndex(v => v !== null)).toBe(39);
    // The signal begins there, as the line.
    expect(out.signal![39]).toBe(out.macd![39]);
    expect(out.macd![39]).toBe(((new EMA(12).updates(R.c, false)[39]! - new EMA(26).updates(R.c, false)[39]!) / new ATR(40).updates(candlesOf(R), false)[39]!) * 100);
    expect(new NormalisedMACD(12, 26, 9, 40).getRequiredInputs()).toBe(40);
    expect(new NormalisedMACD(12, 26, 9, 14).getRequiredInputs()).toBe(26);
  });

  it('has no value while the price has not moved, and begins its signal at the first bar that has one', () => {
    // Four bars with no range at all: nought over nought. The fifth moves: the fast average is
    // 6.33 and the slow 6, over an ATR of 1. The sixth: 6.11 less 6 over an ATR of 1.5, and the
    // signal is two thirds of that line and a third of the one before.
    const F = bars([
      [5, 5, 5, 5],
      [5, 5, 5, 5],
      [5, 5, 5, 5],
      [5, 5, 5, 5],
      [5, 7, 5, 7],
      [7, 8, 6, 6],
    ]);
    expectOutput('macd-norm', small, F, 'macd', [_, _, _, _, 100 / 3, 200 / 27]);
    expectOutput('macd-norm', small, F, 'signal', [_, _, _, _, 100 / 3, 1300 / 81]);
    expectOutput('macd-norm', small, F, 'histogram', [_, _, _, _, 0, -700 / 81]);
    expectOutput('macd-norm', small, F, 'reading', [_, _, _, _, 0, -1]);
  });

  it('is as it was where a replaced bar loses its value, or gains one', () => {
    const flat = {high: 5, low: 5, close: 5};
    const moved = {high: 7, low: 5, close: 7};
    const next = {high: 8, low: 6, close: 6};
    const after = (...candles: (typeof flat)[]) => {
      const indicator = new NormalisedMACD(2, 3, 2, 2);
      indicator.updates(candles, false);
      return indicator;
    };

    // A bar with a value, replaced by one with none: its line is taken out of the signal again.
    const lost = after(flat, flat, flat, flat);
    const first = lost.add(moved)!;
    expect(first.macd).toBeCloseTo(100 / 3, 10);
    expect([first.signal, first.histogram]).toEqual([first.macd, 0]);
    expect(lost.replace(flat)).toBeNull();
    expect(lost.getResult()).toBeNull();
    const plain = after(flat, flat, flat, flat, flat);
    expect(lost.add(next)).toEqual(plain.add(next));
    expect(lost.getState()).toEqual(plain.getState());

    // A bar with none, replaced by one with a value.
    const gained = after(flat, flat, flat, flat, flat);
    const straight = after(flat, flat, flat, flat);
    expect(gained.replace(moved)).toEqual(straight.add(moved));
    expect(gained.add(next)).toEqual(straight.add(next));
    expect(gained.getState()).toEqual(straight.getState());
  });

  it('is as it was where every bar is replaced twice', () => {
    const added = new NormalisedMACD(12, 26, 9, 26);
    const replaced = new NormalisedMACD(12, 26, 9, 26);
    candlesOf(R).forEach((candle, i) => {
      const expected = added.add(candle);
      replaced.add({high: candle.high + 3, low: candle.low - 2, close: candle.close + 1});
      replaced.replace({high: candle.high, low: candle.low - 5, close: candle.low});
      expect(replaced.replace(candle), `bar ${i}`).toEqual(expected);
      expect(replaced.getSignal(), `the reading at bar ${i}`).toEqual(added.getSignal());
    });
  });

  it('is drawn in a pane of its own, with a level at each of its two ends and an output for each', () => {
    const def = findIndicator('macd-norm');
    expect(def.descriptor.class).toBe('NormalisedMACD');
    expect([def.name, def.group, def.pane]).toEqual(['Volatility-Normalised MACD', 'momentum', 'separate']);
    expect(def.params.map(p => [p.key, p.label, p.default])).toEqual([
      ['fast', 'Fast', 12],
      ['slow', 'Slow', 26],
      ['signal', 'Signal', 9],
      ['atr', 'ATR Period', 26],
      ['overbought', 'Overbought', 150],
      ['oversold', 'Oversold', -150],
    ]);
    expect(def.outputs.map(o => [o.key, o.label, o.kind, o.style])).toEqual([
      ['macd', 'MACD', 'number', undefined],
      ['signal', 'Signal', 'number', undefined],
      ['histogram', 'Histogram', 'number', 'histogram'],
      ['overbought', 'Overbought', 'bool', undefined],
      ['oversold', 'Oversold', 'bool', undefined],
      ['reading', 'Reading', 'reading', undefined],
    ]);
    expect(def.descriptor.levels).toEqual([
      {value: '$overbought', label: 'Overbought'},
      {value: '$oversold', label: 'Oversold'},
    ]);
    expect(() => computeIndicator(def, {overbought: -200}, N)).toThrow("Volatility-Normalised MACD's oversold (-150) must be at most its overbought (-200)");
  });

  describe('contract', () => testIndicatorContract({create: () => new NormalisedMACD(2, 3, 2, 2), inputs: candles.slice(0, 4), divergentInput: {high: 200, low: 50, close: 150}}));
});

describe('ATR percentile', () => {
  // Every close is 10 and every bar straddles it, so a bar's true range is its high less its low:
  // 2, 2, 6, 2, 2, 2, 10, 2, 2. The ATR of 2 begins on the second bar as the mean of the first
  // two, 2, and then is half the one before and half the bar's range: 4, 3, 2.5, 2.25, 6.125,
  // 4.0625, 3.03125. Against the three before it: 2.5 is above one of 2, 4, 3; 2.25 is above none
  // of 4, 3, 2.5; 6.125 is above all three; 4.0625 is above two of 2.5, 2.25, 6.125; and 3.03125
  // is above one of 2.25, 6.125, 4.0625.
  const P = bars([2, 2, 6, 2, 2, 2, 10, 2, 2].map(range => [10, 10 + range / 2, 10 - range / 2, 10]));
  const small = {period: 2, lookback: 3};

  it('gives the percent of the values before it that this one is above, worked by hand', () => {
    expectOutput('atr-percentile', small, P, 'value', [_, _, _, _, 100 / 3, 0, 100, 200 / 3, 100 / 3]);
  });

  it('marks the bars beyond its two levels, and no bar that is at one', () => {
    // The line is 33.3, 0, 100, 66.7, 33.3.
    expectOutput('atr-percentile', {...small, high: 60, low: 40}, P, 'high', [_, _, _, _, 0, 0, 1, 1, 0]);
    expectOutput('atr-percentile', {...small, high: 60, low: 40}, P, 'low', [_, _, _, _, 1, 1, 0, 0, 1]);
    expectOutput('atr-percentile', {...small, high: 100, low: 0}, P, 'high', [_, _, _, _, 0, 0, 0, 0, 0]);
    expectOutput('atr-percentile', {...small, high: 100, low: 0}, P, 'low', [_, _, _, _, 0, 0, 0, 0, 0]);
    // The levels move nothing else.
    expectOutput('atr-percentile', {...small, high: 60, low: 40}, P, 'value', [_, _, _, _, 100 / 3, 0, 100, 200 / 3, 100 / 3]);
  });

  it('reads 0 where the ATR has not moved: a value the same as this one is not below it', () => {
    const flat = bars(Array.from({length: 8}, () => [10, 11, 9, 10] as Row));
    expectOutput('atr-percentile', small, flat, 'value', [_, _, _, _, 0, 0, 0, 0]);
  });

  it('holds to the ATR of the library, counted over again on every bar', () => {
    const out = computeIndicator(findIndicator('atr-percentile'), {period: 14, lookback: 20}, R).value!;
    const range = new ATR(14).updates(candlesOf(R), false);
    for (let i = 0; i < R.t.length; i++) {
      if (i < 13 + 20) {
        expect(out[i], `bar ${i}`).toBeNull();
        continue;
      }
      const before = range.slice(i - 20, i) as number[];
      expect(out[i], `bar ${i}`).toBe((100 * before.filter(v => v < range[i]!).length) / 20);
    }
    expect(new Set(out.slice(33)).size).toBeGreaterThan(8);
  });

  it('has no value until there are as many values of the ATR before this one as it looks back over', () => {
    expect(computeIndicator(findIndicator('atr-percentile'), {}, R).value!.findIndex(v => v !== null)).toBe(113);
    expect(new ATRPercentile(14, 100).getRequiredInputs()).toBe(114);
    expect(new ATRPercentile(5, 30).getRequiredInputs()).toBe(35);
  });

  it('is as it was where every bar is replaced twice', () => {
    const added = new ATRPercentile(3, 5);
    const replaced = new ATRPercentile(3, 5);
    candlesOf(R).forEach((candle, i) => {
      const expected = added.add(candle);
      replaced.add({high: candle.high + 3, low: candle.low - 2, close: candle.close + 1});
      replaced.replace({high: candle.high, low: candle.low - 5, close: candle.low});
      expect(replaced.replace(candle), `bar ${i}`).toEqual(expected);
    });
  });

  it('refuses a lookback that is not a whole number of at least 1', () => {
    expect(() => new ATRPercentile(14, 0)).toThrow('the lookback must be a whole number of at least 1, not 0');
    expect(() => new ATRPercentile(14, 2.5)).toThrow('the lookback must be a whole number of at least 1, not 2.5');
  });

  it('is drawn in a pane of its own, with a level at each of its two ends and an output for each', () => {
    const def = findIndicator('atr-percentile');
    expect(def.descriptor.class).toBe('ATRPercentile');
    expect([def.name, def.group, def.pane]).toEqual(['ATR Percentile', 'volatility', 'separate']);
    expect(def.params.map(p => [p.key, p.label, p.default])).toEqual([
      ['period', 'Period', 14],
      ['lookback', 'Lookback', 100],
      ['high', 'High', 80],
      ['low', 'Low', 20],
    ]);
    expect(def.params.map(p => (p.type === 'integer' || p.type === 'number' ? [p.min, p.max] : null))).toEqual([
      [1, 1000],
      [1, 1000],
      [0, 100],
      [0, 100],
    ]);
    expect(def.outputs.map(o => [o.key, o.label, o.kind])).toEqual([
      ['value', 'ATR Percentile', 'number'],
      ['high', 'High', 'bool'],
      ['low', 'Low', 'bool'],
    ]);
    expect(def.descriptor.levels).toEqual([
      {value: '$high', label: 'High'},
      {value: '$low', label: 'Low'},
    ]);
    expect(() => computeIndicator(def, {low: 90}, P)).toThrow("ATR Percentile's low (90) must be at most its high (80)");
  });

  // The last of the six bars reads 50, and the bar put in its place first reads 100.
  describe('contract', () => testIndicatorContract({create: () => new ATRPercentile(2, 2), inputs: candles, divergentInput: {high: 200, low: 50, close: 150}}));
});

describe('session volume profile', () => {
  // A bar here is its high, its low, its volume and its trading day. Four rows and a value area
  // of 70 percent keep every number below one that can be worked by hand.
  type Traded = [high: number, low: number, volume: number, day: number];
  const traded = (rows: Traded[]): SessionBars => ({
    t: rows.map((_row, i) => i * 3600),
    o: rows.map(r => r[1]),
    h: rows.map(r => r[0]),
    l: rows.map(r => r[1]),
    c: rows.map(r => r[0]),
    v: rows.map(r => r[2]),
    d: rows.map(r => r[3]),
  });
  const [A, B, C, D] = [20260302, 20260303, 20260304, 20260305];
  const FOUR = traded([
    [105, 95, 3, A],
    [108, 100, 8, B],
    [104, 102, 6, B],
    [112, 108, 4, B],
    [103, 103, 10, B],
    [100, 94, 9, B],
    [50, 50, 1, C],
    [50, 50, 0, C],
    [60, 58, 0, D],
    [61, 59, 2, D],
  ]);
  const small = {rows: 4, valueArea: 70};
  const levels = (params: Record<string, number | string>, data: SessionBars) => {
    const out = computeIndicator(findIndicator('volume-profile'), params, data);
    return data.t.map((_t, i) => (out.poc![i] === null ? null : [out.poc![i], out.vah![i], out.val![i]]));
  };

  it('gives the point of control and the value area of the day so far, worked by hand', () => {
    // The first day is not used. On the second:
    // - 100 to 108 on 8: rows of 2 from 100, with 2 in each. All are the same, so of the two
    //   nearest the middle the lower holds: 102 to 104, with its middle at 103. The area takes the
    //   row above, then the next above, the upper of two that are the same each time: 6 of 8.
    // - 102 to 104 on 6 lies in that row: 2, 8, 2, 2. With the row above, the area holds 10 of 14.
    // - 108 to 112 on 4 is a new high: rows of 3 from 100. The first bar puts 3, 3 and 2 in the
    //   first three, the second 3 and 3 in the first two, and this one 1 and 3 in the last two:
    //   6, 6, 3, 3. Of the two of 6 the second is nearer the middle: 103 to 106, at 104.5. The
    //   area takes the row below, which is the fuller, and then the row above: 15 of 18.
    // - 103 on 10 has no range and is on the line between two rows, so it is in the upper: 6,
    //   16, 3, 3. With the row below, the area holds 22 of 28.
    // - 94 to 100 on 9 is a new low: rows of 4.5 from 94. The bars put 3, 4.5 and 0.5 in the
    //   last three; 3 and 3 in the middle two; 4 in the last; 10 in the third, where 103 now is;
    //   and 6.75 and 2.25 in the first two: 6.75, 8.25, 17.5, 4.5. The third holds, at 105.25,
    //   and the area takes the two below it: 32.5 of 37.
    // The third day has one price only, and its second bar has no volume. The fourth begins on a
    // bar with no volume, so it has no profile yet; then 59 to 61 on 2, in rows of 0.75 from 58:
    // 0, 0.5, 0.75, 0.75. Of the two of 0.75 the lower is nearer the middle, at 59.875, and with
    // the row above the area holds 1.5 of 2 and ends at the high of the day.
    expect(levels(small, FOUR)).toEqual([_, [103, 108, 102], [103, 106, 102], [104.5, 109, 100], [104.5, 106, 100], [105.25, 107.5, 94], [50, 50, 50], [50, 50, 50], _, [59.875, 61, 59.5]]);
  });

  it('gives the levels the day before ended on, held through the day', () => {
    // The second day has none: the day before it is the first, which is not used.
    const ended = [105.25, 107.5, 94];
    expect(levels({...small, session: 'previous'}, FOUR)).toEqual([_, _, _, _, _, _, ended, ended, [50, 50, 50], [50, 50, 50]]);
  });

  it('stops the value area at the first row that brings it to its percent, and not one after', () => {
    // The first bar of the second day puts 2 in each of four rows, and the area grows from the
    // second: a quarter of the volume, then a half with the third, then three quarters with the top.
    const first = (valueArea: number) => levels({rows: 4, valueArea}, FOUR)[1];
    expect(first(25)).toEqual([103, 104, 102]);
    expect(first(26)).toEqual([103, 106, 102]);
    expect(first(50)).toEqual([103, 106, 102]);
    expect(first(51)).toEqual([103, 108, 102]);
    expect(first(75)).toEqual([103, 108, 102]);
    expect(first(76)).toEqual([103, 108, 100]);
    // At the end of the day the rows are 6.75, 8.25, 17.5 and 4.5, of 37.
    const last = (valueArea: number) => levels({rows: 4, valueArea}, FOUR)[5];
    expect(last(47)).toEqual([105.25, 107.5, 103]);
    expect(last(48)).toEqual([105.25, 107.5, 98.5]);
    expect(last(88)).toEqual([105.25, 112, 94]);
    expect(last(100)).toEqual([105.25, 112, 94]);
  });

  it('cuts the range of the day into as many rows as it is asked for', () => {
    // With one row the point of control is the middle of the range and the area is all of it.
    expect(levels({rows: 1, valueArea: 70}, FOUR)).toEqual([_, [104, 108, 100], [104, 108, 100], [106, 112, 100], [106, 112, 100], [103, 112, 94], [50, 50, 50], [50, 50, 50], _, [59.5, 61, 58]]);
    // With two, the first bar puts 4 in each, the lower holds, and the area takes the other.
    expect(levels({rows: 2, valueArea: 70}, FOUR)[1]).toEqual([102, 108, 100]);
    // With eight, the end of the day is rows of 2.25 from 94: the 10 at 103 are in the fifth.
    expect(levels({rows: 8, valueArea: 30}, FOUR)[5]).toEqual([104.125, 105.25, 103]);
  });

  it('puts a bar with no range that is at the high of the day in the top row', () => {
    // 100 to 108 on 8 puts 2 in each of four rows, and 108 on 5 is at the end of the last: 2, 2,
    // 2, 7. The area takes the two rows below it: 11 of 13.
    const data = traded([
      [105, 95, 3, A],
      [108, 100, 8, B],
      [108, 108, 5, B],
    ]);
    expect(levels(small, data)[2]).toEqual([107, 108, 102]);
  });

  it('has no profile for a day in which nothing has traded, and hands none on', () => {
    const quiet = traded([
      [105, 95, 3, A],
      [108, 100, 0, B],
      [112, 104, -5, B],
      [60, 58, 2, C],
      [70, 62, 4, D],
    ]);
    // A volume below zero is counted as none. The one bar of each of the last two days puts the
    // same in each of its four rows.
    expect(levels(small, quiet)).toEqual([_, _, _, [58.75, 60, 58.5], [65, 70, 64]]);
    expect(levels({...small, session: 'previous'}, quiet)).toEqual([_, _, _, _, [58.75, 60, 58.5]]);
  });

  /** Thirty hourly bars for each of six trading days: prices on a walk, volumes from `least` to 9. */
  function walked(least = 0): SessionBars {
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const rows: Traded[] = [];
    let price = 100;
    [20260302, 20260303, 20260304, 20260305, 20260306, 20260309].forEach(day => {
      for (let i = 0; i < 30; i++) {
        const open = price;
        price = open + (rand() - 0.5) * 4;
        rows.push([Math.max(open, price) + rand(), Math.min(open, price) - rand(), least + Math.floor(rand() * (10 - least)), day]);
      }
    });
    return traded(rows);
  }

  /** The three levels at bar `i`, counted over again from every bar of its day with nothing carried from the bar before. */
  function recount(data: SessionBars, i: number, rows: number, percent: number): number[] | null {
    let start = i;
    while (start > 0 && data.d[start - 1] === data.d[i]) start--;
    const top = Math.max(...data.h.slice(start, i + 1));
    const bottom = Math.min(...data.l.slice(start, i + 1));
    const step = (top - bottom) / rows;
    const volumes = Array.from({length: rows}, (_row, k) => {
      let sum = 0;
      for (let j = start; j <= i; j++) sum += (data.v[j]! * Math.max(0, Math.min(data.h[j]!, bottom + (k + 1) * step) - Math.max(data.l[j]!, bottom + k * step))) / (data.h[j]! - data.l[j]!);
      return sum;
    });
    const total = volumes.reduce((a, b) => a + b, 0);
    if (total === 0) return null;
    // Rows within a billionth of the volume of the day of each other are the same.
    const slack = total * 1e-9;
    const middle = (rows - 1) / 2;
    const fullest = volumes.map((_volume, k) => k).filter(k => volumes[k]! >= Math.max(...volumes) - slack);
    const most = fullest.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || a - b)[0]!;
    let from = most;
    let to = most;
    let area = volumes[most]!;
    while (area < (percent / 100) * total - slack && (from > 0 || to < rows - 1)) {
      if (to < rows - 1 && (from === 0 || volumes[to + 1]! >= volumes[from - 1]! - slack)) area += volumes[++to]!;
      else area += volumes[--from]!;
    }
    return [bottom + (most + 0.5) * step, bottom + (to + 1) * step, bottom + from * step];
  }

  it('holds to a count made over again from every bar of the day, whatever the rows and the area', () => {
    const data = walked();
    let compared = 0;
    for (const [rows, valueArea] of [
      [24, 70],
      [7, 50],
      [3, 90],
      [100, 68],
    ] as const) {
      const got = levels({rows, valueArea}, data);
      const before = levels({rows, valueArea, session: 'previous'}, data);
      for (let i = 0; i < data.t.length; i++) {
        const what = `${rows} rows, ${valueArea} percent, bar ${i}`;
        // The first day is not used, and the day after it has no day before.
        const expected = i < 30 ? null : recount(data, i, rows, valueArea);
        const ended = i < 60 ? null : recount(data, i - (i % 30) - 1, rows, valueArea);
        if (expected === null) expect(got[i], what).toBeNull();
        else expected.forEach((level, k) => expect(got[i]![k], `${what}, level ${k}`).toBeCloseTo(level, 9));
        if (ended === null) expect(before[i], what).toBeNull();
        else ended.forEach((level, k) => expect(before[i]![k], `${what}, level ${k} of the day before`).toBeCloseTo(level, 9));
        if (expected) compared++;
      }
    }
    expect(compared).toBeGreaterThan(550);
  });

  it('takes rows that are the same on paper as the same, whatever the last digits of their sums', () => {
    // One bar spread over the whole range puts the same in every row, but for a digit or two at
    // the end of each sum. So the row just under the middle holds, and the area runs up from it
    // to the high before it runs down: 13 rows of 24 to the top, and 4 more below, are the first
    // to hold 70 percent. Each bar of the walk is tried as the only bar of a day.
    const data = walked(1);
    for (let i = 0; i < data.t.length; i++) {
      const [high, low] = [data.h[i]!, data.l[i]!];
      const alone = traded([[1, 0.5, 1, A], [high, low, data.v[i]!, B]]);
      const [poc, vah, val] = levels({}, alone)[1] as number[];
      expect(poc, `bar ${i}`).toBeCloseTo(low + (11.5 * (high - low)) / 24, 10);
      expect(vah, `bar ${i}`).toBe(high);
      expect(val, `bar ${i}`).toBeCloseTo(low + (7 * (high - low)) / 24, 10);
      // A share that is the percent itself is enough: three rows of four are 75 percent, and the fourth is not taken.
      expect(levels({rows: 4, valueArea: 75}, alone)[1]![2], `bar ${i}`).toBeCloseTo(low + (high - low) / 4, 10);
    }
  });

  it('keeps its levels in order and inside the range of the day, with the whole range at 100 percent', () => {
    // Every bar here has traded, so the rows at the two ends of the range hold volume.
    const data = walked(1);
    const got = levels({rows: 24, valueArea: 70}, data);
    const whole = levels({rows: 24, valueArea: 100}, data);
    for (let i = 30; i < data.t.length; i++) {
      const start = i - (i % 30);
      const top = Math.max(...data.h.slice(start, i + 1));
      const bottom = Math.min(...data.l.slice(start, i + 1));
      const [poc, vah, val] = got[i] as number[];
      expect(val! >= bottom && val! < poc! && poc! < vah! && vah! <= top, `bar ${i}`).toBe(true);
      // The area that holds all of the volume ends at the high and the low of the day themselves.
      expect([whole[i]![1], whole[i]![2]], `bar ${i}`).toEqual([top, bottom]);
    }
    expect(got.filter(v => v !== null)).toHaveLength(150);
    // The top row ends at the high of the day itself. Counted up from the low in steps, the top
    // of the 718 rows of this day falls one digit short of it.
    const [low, high] = [0.5220537185668945, 0.8882701541983912];
    expect(low + 718 * ((high - low) / 718)).toBeLessThan(high);
    expect(levels({rows: 718, valueArea: 100}, traded([[1, 0.5, 1, A], [high, low, 5, B]]))[1]!.slice(1)).toEqual([high, low]);
  });

  it('is as it was where every bar is replaced twice, the first bar of a day among them', () => {
    // The bars of the day are kept apart from what the library copies before each input, and
    // this holds them to it. Every bar is given first as a bar of a day of its own, far outside
    // the range. In one reading that is replaced by the bar itself, so that the bars of the day
    // it had ended come back. In the other it is replaced by a bar of the day of the bar before,
    // which for the first bar of a day is the day that had ended, and that by the bar itself.
    const data = walked();
    const bar = (i: number) => ({high: data.h[i]!, low: data.l[i]!, close: data.c[i]!, volume: data.v[i]!, day: data.d[i]!});
    for (const session of ['today', 'previous']) {
      const plain = new SessionProfile(7, 70, session);
      const once = new SessionProfile(7, 70, session);
      const twice = new SessionProfile(7, 70, session);
      let values = 0;
      for (let i = 0; i < data.t.length; i++) {
        const expected = plain.add(bar(i));
        const far = {...bar(i), high: 500, low: 1, volume: 50, day: 20270101};
        once.add(far);
        expect(once.replace(bar(i)), `${session} at bar ${i}, replaced once`).toEqual(expected);
        twice.add(far);
        twice.replace({...bar(i), high: data.h[i]! + 3, low: data.l[i]! - 2, volume: 7, day: data.d[Math.max(i - 1, 0)]!});
        expect(twice.replace(bar(i)), `${session} at bar ${i}, replaced twice`).toEqual(expected);
        if (expected) values++;
      }
      expect(values, session).toBeGreaterThan(110);
    }
  });

  it('goes back to the result before where the last bar is replaced by one with no value', () => {
    const bar = (price: number, volume: number, day: number) => ({high: price + 1, low: price - 1, close: price, volume, day});
    const profile = new SessionProfile(4, 70);
    expect(profile.add(bar(5, 1, A))).toBeNull();
    expect(profile.add(bar(10, 1, B))!.poc).toBe(9.75);
    expect(profile.add(bar(20, 1, C))!.poc).toBe(19.75);
    // Nothing traded on the bar that takes its place, so its day has no profile yet.
    expect(profile.replace(bar(20, 0, C))).toBeNull();
    expect(profile.getResult()!.poc).toBe(9.75);
    expect(profile.replace(bar(30, 2, C))!.poc).toBe(29.75);
  });

  it('refuses rows that are not a whole number of at least 1, an area that is not a percent, and a session it does not have', () => {
    expect(() => new SessionProfile(0, 70)).toThrow('the rows must be a whole number of at least 1, not 0');
    expect(() => new SessionProfile(2.5, 70)).toThrow('the rows must be a whole number of at least 1, not 2.5');
    expect(() => new SessionProfile(24, 0)).toThrow('the value area must be above 0 and at most 100, not 0');
    expect(() => new SessionProfile(24, 100.5)).toThrow('the value area must be above 0 and at most 100, not 100.5');
    expect(() => new SessionProfile(24, NaN)).toThrow('the value area must be above 0 and at most 100, not NaN');
    expect(() => new SessionProfile(24, 70, 'tomorrow')).toThrow('unknown session: tomorrow');
    expect(new SessionProfile(24, 100).session).toBe('today');
  });

  it('says how many bars it needs before its first value', () => {
    // A bar of the first day, which is not used, and one of the next; for the day before, one of the day after that as well.
    expect([new SessionProfile(24, 70).getRequiredInputs(), new SessionProfile(24, 70, 'previous').getRequiredInputs()]).toEqual([2, 3]);
  });

  it('is drawn over the price as three lines, shaded between the two ends of the value area', () => {
    const def = findIndicator('volume-profile');
    expect(def.descriptor.class).toBe('SessionProfile');
    expect([def.name, def.group, def.pane, def.input]).toEqual(['Session Volume Profile', 'session', 'price', 'high-low-close-volume']);
    expect(def.params.map(p => [p.key, p.label, p.type, p.default])).toEqual([
      ['rows', 'Rows', 'integer', 24],
      ['valueArea', 'Value Area', 'number', 70],
      ['session', 'Session', 'choice', 'today'],
    ]);
    expect(def.params.map(p => (p.type === 'choice' ? p.options : p.type === 'time' ? null : [p.min, p.max]))).toEqual([
      [1, 1000],
      [1, 100],
      ['today', 'previous'],
    ]);
    expect(def.outputs.map(o => [o.key, o.label, o.kind])).toEqual([
      ['poc', 'Point of Control', 'number'],
      ['vah', 'Value Area High', 'number'],
      ['val', 'Value Area Low', 'number'],
    ]);
    expect(def.descriptor.fills).toEqual([{between: ['vah', 'val']}]);
    expect(def.descriptor.levels).toBeUndefined();
  });

  const candle = (i: number) => ({high: FOUR.h[i]!, low: FOUR.l[i]!, close: FOUR.c[i]!, volume: FOUR.v[i]!, day: FOUR.d[i]!});
  // The last bar is the new high of the second day; the bar put in its place first is a new low.
  describe('of the day so far', () => testIndicatorContract({create: () => new SessionProfile(4, 70), inputs: [0, 1, 2, 3].map(candle), divergentInput: {...candle(3), high: 99, low: 90}}));
  // The last bar begins the third day; the bar put in its place first is one more of the second.
  describe('of the day before', () => testIndicatorContract({create: () => new SessionProfile(4, 70, 'previous'), inputs: [0, 1, 2, 3, 4, 5, 6].map(candle), divergentInput: {...candle(6), day: B}}));
});

describe('linear regression channel', () => {
  // Six closes on the line 10 + 2x, moved off it by 1, -1, -1, 1, 0 and 0. Moves like these leave
  // the least squares line where it was: they add up to nought, and so do they each times its
  // place (0 - 1 - 2 + 3). Their squares add up to 4, and 4 over 6 - 2 is 1, so the standard error
  // of the line is 1, and the line ends at 20. The next six are on 30 - 3x, moved by 0, 0, 2, -2,
  // -2 and 2: squares of 16, a standard error of 2, and a line that ends at 15.
  const TWO = closes([11, 11, 13, 17, 18, 20, 30, 27, 26, 19, 16, 17]);
  const lines = (params: Record<string, number>, data: SessionBars = TWO) => {
    const out = computeIndicator(findIndicator('linreg-channel'), params, data);
    return data.t.map((_t, i) => (out.middle![i] === null ? null : [out.middle![i]!, out.upper![i]!, out.lower![i]!]));
  };

  /** Closes on a walk, far enough from nought that a sum of them loses digits. */
  function walk(length: number): number[] {
    let seed = 11;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let price = 0.65;
    return Array.from({length}, () => (price += (rand() - 0.5) * 0.004));
  }

  /** The end of the least squares line through the values and its standard error, about the two means. */
  function fitted(values: number[]): [end: number, error: number] {
    const n = values.length;
    const my = values.reduce((a, b) => a + b, 0) / n;
    const mx = (n - 1) / 2;
    let [xy, xx] = [0, 0];
    values.forEach((y, x) => {
      xy += (x - mx) * (y - my);
      xx += (x - mx) ** 2;
    });
    const slope = xy / xx;
    const squares = values.reduce((sum, y, x) => sum + (y - my - slope * (x - mx)) ** 2, 0);
    return [my + slope * (n - 1 - mx), Math.sqrt(squares / (n - 2))];
  }

  it('gives the end of the line and a channel of standard errors about it, worked by hand', () => {
    const got = lines({period: 6, width: 2});
    expect(got.slice(0, 5)).toEqual([_, _, _, _, _]);
    expect(got[5]).toEqual([20, 22, 18]);
    expect(got[11]).toEqual([15, 19, 11]);
    // The width is a number of standard errors.
    expect(lines({period: 6, width: 0.5})[5]).toEqual([20, 20.5, 19.5]);
    expect(lines({period: 6, width: 3})[11]).toEqual([15, 21, 9]);
    // Three is the shortest period: the squares are over 3 - 2. The last three closes, 19, 16 and
    // 17, are on 18.333 - x, off it by 2/3, -4/3 and 2/3: squares of 8/3.
    const short = lines({period: 3, width: 1})[11]!;
    expect(short[0]).toBeCloseTo(16 + 1 / 3, 12);
    expect(short[1]! - short[0]!).toBeCloseTo(Math.sqrt(8 / 3), 12);
    expect(short[0]! - short[2]!).toBeCloseTo(Math.sqrt(8 / 3), 12);
  });

  it('is the line itself where the closes are on one, and the close where they do not move', () => {
    expect(lines({period: 4, width: 2}, closes([3, 5, 7, 9, 11, 13]))).toEqual([_, _, _, [9, 9, 9], [11, 11, 11], [13, 13, 13]]);
    for (const row of lines({period: 5, width: 2}, closes(Array.from({length: 9}, () => 0.65))).slice(4)) row!.forEach(v => expect(v).toBeCloseTo(0.65, 12));
  });

  it('holds its middle to the intercept and slope of the regression of the library on every bar', () => {
    const data = walk(400);
    for (const period of [3, 14, 100]) {
      const channel = new RegressionChannel(period, 2);
      const line = new LinearRegression(period);
      let values = 0;
      data.forEach((close, i) => {
        const got = channel.add(close);
        const fit = line.add(close);
        if (fit === null) {
          expect(got, `period ${period}, bar ${i}`).toBeNull();
          return;
        }
        expect(got!.middle, `period ${period}, bar ${i}`).toBe(fit.intercept + fit.slope * (period - 1));
        // The forecast of the library is the same line one bar further on.
        expect(got!.middle + fit.slope, `period ${period}, bar ${i}`).toBeCloseTo(fit.prediction, 12);
        values++;
      });
      expect(values).toBe(401 - period);
    }
  });

  it('holds to a line fitted over again about the means, with its squares over the period less two', () => {
    const data = walk(400);
    for (const [period, width] of [
      [3, 1],
      [20, 2],
      [100, 2.5],
    ] as const) {
      const got = lines({period, width}, closes(data));
      for (let i = 0; i < data.length; i++) {
        const what = `period ${period}, bar ${i}`;
        if (i < period - 1) {
          expect(got[i], what).toBeNull();
          continue;
        }
        const [end, error] = fitted(data.slice(i - period + 1, i + 1));
        expect(got[i]![0], what).toBeCloseTo(end, 10);
        expect(got[i]![1]! - got[i]![0]!, what).toBeCloseTo(width * error, 10);
        expect(got[i]![0]! - got[i]![2]!, what).toBeCloseTo(width * error, 10);
        expect(error, what).toBeGreaterThan(0);
      }
    }
  });

  it('is as it was where every bar is replaced twice', () => {
    const data = walk(120);
    const plain = new RegressionChannel(20, 2);
    const replaced = new RegressionChannel(20, 2);
    let values = 0;
    data.forEach((close, i) => {
      const expected = plain.add(close);
      replaced.add(close + 5);
      replaced.replace(close - 0.01);
      expect(replaced.replace(close), `bar ${i}`).toEqual(expected);
      if (expected) values++;
    });
    expect(values).toBe(101);
  });

  it('refuses a period below 3 and a width that is not above nought', () => {
    expect(() => new RegressionChannel(2, 2)).toThrow('the period must be a whole number of at least 3, not 2');
    expect(() => new RegressionChannel(20.5, 2)).toThrow('the period must be a whole number of at least 3, not 20.5');
    expect(() => new RegressionChannel(20, 0)).toThrow('the width must be above 0, not 0');
    expect(() => new RegressionChannel(20, -1)).toThrow('the width must be above 0, not -1');
    expect(() => new RegressionChannel(20, NaN)).toThrow('the width must be above 0, not NaN');
    expect([new RegressionChannel(3, 0.1).width, new RegressionChannel(3, 0.1).getRequiredInputs(), new RegressionChannel(100, 2).getRequiredInputs()]).toEqual([0.1, 3, 100]);
  });

  it('is drawn over the price as three lines, shaded between the outer two', () => {
    const def = findIndicator('linreg-channel');
    expect(def.descriptor.class).toBe('RegressionChannel');
    expect([def.name, def.group, def.pane, def.input]).toEqual(['Linear Regression Channel', 'trend', 'price', 'price']);
    expect(def.params.map(p => [p.key, p.label, p.type, p.default, p.type === 'choice' || p.type === 'time' ? null : [p.min, p.max]])).toEqual([
      ['period', 'Period', 'integer', 100, [3, 1000]],
      ['width', 'Width', 'number', 2, [0.1, 10]],
    ]);
    expect(def.outputs.map(o => [o.key, o.label, o.kind, o.pane])).toEqual([
      ['middle', 'Middle', 'number', undefined],
      ['upper', 'Upper', 'number', undefined],
      ['lower', 'Lower', 'number', undefined],
    ]);
    expect(def.descriptor.fills).toEqual([{between: ['upper', 'lower']}]);
    expect(def.descriptor.levels).toBeUndefined();
  });

  describe('contract', () => testIndicatorContract({create: () => new RegressionChannel(6, 2), inputs: TWO.c.slice(0, 8), divergentInput: 40}));
});

describe('hurst exponent', () => {
  // Closes that go up or down by one percent a bar, so that every change in the log is one size
  // and only its sign differs. The steps come in two runs of eight, the second the first turned
  // over: up, up, up, down, up, up, up, down, and then down, down, down, up, down, down, down, up.
  const P = [1, 1, 1, -1, 1, 1, 1, -1];
  const signs = (runs: number) => Array.from({length: runs}, (_run, r) => P.map(s => (r % 2 ? -s : s))).flat();
  const stepped = (steps: number[], from = 100) => {
    const out = [from];
    for (const s of steps) out.push(s > 0 ? out.at(-1)! * 1.01 : out.at(-1)! / 1.01);
    return out;
  };
  const hurst = (period: number, data: number[]) => computeIndicator(findIndicator('hurst'), {period}, closes(data)).value!;
  /** The slope of the least squares line through points given as a length and a rescaled range, on their logs. */
  const slope = (points: [length: number, range: number][]) => {
    const xs = points.map(p => Math.log(p[0]));
    const ys = points.map(p => Math.log(p[1]));
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    return xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i]! - my), 0) / xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
  };

  /** Closes on a walk, with moves of about a tenth of a percent. */
  function walk(length: number, seed = 5): number[] {
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let price = 0.65;
    return Array.from({length}, () => (price *= 1 + (rand() - 0.5) * 0.002));
  }

  /** The exponent of the changes up to bar `i`, worked over again from the definition with nothing kept. */
  function recount(data: number[], i: number, period: number): number {
    const changes = data.slice(i - period, i + 1).map((c, k, all) => (k === 0 ? NaN : Math.log(c / all[k - 1]!))).slice(1);
    const points: [number, number][] = [];
    for (let size = period, blocks = 1; size >= 8; size = Math.floor(size / 2), blocks *= 2) {
      let sum = 0;
      for (let b = 1; b <= blocks; b++) {
        const block = changes.slice(period - b * size, period - (b - 1) * size);
        const mean = block.reduce((a, v) => a + v, 0) / size;
        const runs = block.map((_v, k) => block.slice(0, k + 1).reduce((a, v) => a + v - mean, 0));
        const deviation = Math.sqrt(block.reduce((a, v) => a + (v - mean) ** 2, 0) / size);
        sum += (Math.max(0, ...runs) - Math.min(0, ...runs)) / deviation;
      }
      points.push([size, sum / blocks]);
    }
    return slope(points);
  }

  it('gives the rescaled range of a block: the range of its running sum about its mean, over its deviation', () => {
    // 2, 0, 2, 0 ... has a mean of 1, so it runs 1, 0, 1, 0: a range of 1 over a deviation of 1.
    expect(rescaledRange([2, 0, 2, 0, 2, 0, 2, 0], 0, 8)).toBe(1);
    // The eight steps of the first run add up to 4, a mean of 0.5. About it they run 0.5, 1, 1.5,
    // 0, 0.5, 1, 1.5, 0: a range of 1.5. Six are 0.5 from the mean and two are 1.5, squares of 6,
    // and the root of 6 over 8 is the root of 0.75. So the rescaled range is the root of 3.
    expect(rescaledRange(P, 0, 8)).toBeCloseTo(Math.sqrt(3), 14);
    // The two runs together add up to nought and run up to 5 and down to -1: a range of 6, over a
    // deviation of 1. A block is read from where it starts, for as many as it is long.
    expect(rescaledRange(signs(2), 0, 16)).toBe(6);
    expect(rescaledRange([9, 9, ...signs(2), 9], 2, 16)).toBe(6);
    expect(rescaledRange(signs(2), 8, 8)).toBeCloseTo(Math.sqrt(3), 14);
    // 3, -1, -1, -1 has a mean of 0 and runs 3, 2, 1, 0, over a deviation of the root of 3. Turned
    // over it runs -3, -2, -1, 0, and the range is the same.
    expect(rescaledRange([3, -1, -1, -1], 0, 4)).toBeCloseTo(Math.sqrt(3), 14);
    expect(rescaledRange([-3, 1, 1, 1], 0, 4)).toBeCloseTo(Math.sqrt(3), 14);
    // Values that are all the same have no deviation to measure in.
    expect(rescaledRange([0.1, 0.1, 0.1, 0.1, 0.1, 0.1], 0, 6)).toBeNaN();
    expect(rescaledRange([0.1, 0.1, 0.1, 0.1, 0.1, 0.2], 0, 5)).toBeNaN();
    expect(rescaledRange([0.1, 0.1, 0.1, 0.1, 0.1, 0.2], 1, 5)).toBeGreaterThan(0);
  });

  it('gives the slope of the log of the rescaled range on the log of the length, worked by hand', () => {
    // 32 changes are two pairs of runs. Whole, and as two blocks of 16, each block is pairs of
    // runs: a rescaled range of 6. As four blocks of 8 each is one run: the root of 3. Three
    // lengths that double each time, so the slope is the rise from the first to the last over two
    // doublings: log(6 / root 3) over 2 log 2, which is 0.5 + log 3 / (4 log 2), or 0.896.
    const data = stepped(signs(8));
    const got = hurst(32, data);
    expect(got.slice(0, 32)).toEqual(Array.from({length: 32}, () => _));
    expect(got[32]).toBeCloseTo(0.5 + Math.log(3) / (4 * Math.log(2)), 12);
    expect(got[32]).toBeCloseTo(0.8962, 4);
    // Sixteen bars on, the last 32 changes are the same two pairs of runs again. One bar on they
    // are not: no block begins where a run does.
    expect(got[48]).toBeCloseTo(got[32]!, 12);
    expect(Math.abs(got[33]! - got[32]!)).toBeGreaterThan(0.01);
    // 64 changes: a rescaled range of 6 at 64, 32 and 16, and the root of 3 at 8. Four lengths
    // that double: the line through 0, 0, 0 and -d at -1.5, -0.5, 0.5 and 1.5 doublings back has
    // a slope of 0.3 d, with d the log of 6 over root 3 in doublings: 0.3 (1 + log 3 / (2 log 2)).
    expect(hurst(64, data)[64]).toBeCloseTo(0.3 * (1 + Math.log(3) / (2 * Math.log(2))), 12);
    expect(hurst(64, data)[64]).toBeCloseTo(0.5377, 4);
    // Steps that turn back every bar run to one step and no further, whatever the length: a
    // rescaled range of 1 at each, and a slope of nought.
    expect(hurst(32, stepped(Array.from({length: 40}, (_step, i) => (i % 2 ? -1 : 1))))[40]).toBeCloseTo(0, 12);
  });

  it('rounds a length that does not divide down, and counts its blocks back from the newest change', () => {
    // 33 changes: the last step of the run before, which is up, and then two pairs of runs. Halved
    // and rounded down the lengths are 16 and 8, and their blocks are the last 32 changes: 6, and
    // the root of 3. The whole 33 add up to one step, a mean of 1/33. Their running sum is at 6
    // after 8 changes and at nought after 32, so about the mean it runs from 6 - 8/33 down to
    // -32/33: a range of 74/11, over a deviation of the root of 1 - 1/1089.
    const data = stepped(signs(6));
    const whole = 74 / 11 / Math.sqrt(1 - 1 / 1089);
    expect(hurst(33, data)[48]).toBeCloseTo(
      slope([
        [33, whole],
        [16, 6],
        [8, Math.sqrt(3)],
      ]),
      12,
    );
    // Counted from the oldest change instead, the blocks of 16 would begin one step early, and no
    // block of 8 would be one run.
    expect(hurst(33, data)[48]).toBeCloseTo(0.9519, 4);
  });

  it('holds to a count made over again from the definition, on every bar and at any period', () => {
    const data = walk(400);
    let compared = 0;
    for (const period of [32, 39, 64, 100, 128, 255]) {
      const got = hurst(period, data);
      for (let i = 0; i < data.length; i++) {
        if (i < period) expect(got[i], `period ${period}, bar ${i}`).toBeNull();
        else {
          expect(got[i], `period ${period}, bar ${i}`).toBeCloseTo(recount(data, i, period), 10);
          compared++;
        }
      }
    }
    expect(compared).toBe(6 * 400 - 32 - 39 - 64 - 100 - 128 - 255);
  });

  it('reads about a half on a walk with no memory, more on one that carries on and less on one that turns back', () => {
    // Each change is a draw of its own; then a share of the change before is added to it, or taken from it.
    const made = (carry: number) => {
      let seed = 77;
      const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      const out = [100];
      let before = 0;
      for (let i = 0; i < 3000; i++) {
        before = (rand() - 0.5) * 0.002 + carry * before;
        out.push(out.at(-1)! * Math.exp(before));
      }
      return out;
    };
    const average = (carry: number) => {
      const values = hurst(128, made(carry)).filter(v => v !== null);
      return values.reduce((a, b) => a + b, 0) / values.length;
    };
    const [back, none, on] = [average(-0.5), average(0), average(0.5)];
    // The plain estimate reads a little above a half where there is no memory.
    expect(none).toBeGreaterThan(0.52);
    expect(none).toBeLessThan(0.62);
    expect(on).toBeGreaterThan(none + 0.08);
    expect(back).toBeLessThan(none - 0.08);
  });

  it('has no value where the changes of a block are all the same', () => {
    // Nine closes that do not move are eight changes of nought. They are the newest block of 8 on
    // their last bar and are not a block on the bars either side of it.
    const data = walk(60);
    for (let i = 41; i <= 49; i++) data[i] = data[41]!;
    const got = hurst(32, data);
    expect([got[48], got[50]].every(v => v !== null)).toBe(true);
    expect(got[49]).toBeNull();
    // The block of 8 before the newest is those eight changes again, eight bars on.
    expect(got[57]).toBeNull();
    expect(got.filter(v => v === null)).toHaveLength(32 + 2);
    // A close that doubles every bar has the same change in every block of every length.
    expect(hurst(32, Array.from({length: 41}, (_close, i) => 2 ** i)).every(v => v === null)).toBe(true);
  });

  it('is as it was where every bar is replaced twice', () => {
    const data = walk(120);
    const plain = new Hurst(32);
    const replaced = new Hurst(32);
    let values = 0;
    data.forEach((close, i) => {
      const expected = plain.add(close);
      replaced.add(close * 3);
      replaced.replace(close * 0.9);
      expect(replaced.replace(close), `bar ${i}`).toEqual(expected);
      if (expected !== null) values++;
    });
    expect(values).toBe(88);
  });

  it('refuses a period below 32, which would leave fewer than three lengths, and says what it needs', () => {
    expect(() => new Hurst(31)).toThrow('the period must be a whole number of at least 32, not 31');
    expect(() => new Hurst(64.5)).toThrow('the period must be a whole number of at least 32, not 64.5');
    // The period is in changes, and the first close has none.
    expect([new Hurst(32).getRequiredInputs(), new Hurst(1024).getRequiredInputs()]).toEqual([33, 1025]);
  });

  it('is one line in a pane of its own, with a level at a half and no reading', () => {
    const def = findIndicator('hurst');
    expect(def.descriptor.class).toBe('Hurst');
    expect([def.name, def.group, def.pane, def.input]).toEqual(['Hurst Exponent', 'statistics', 'separate', 'price']);
    expect(def.params.map(p => [p.key, p.label, p.type, p.default, p.type === 'choice' || p.type === 'time' ? null : [p.min, p.max]])).toEqual([['period', 'Period', 'integer', 128, [32, 1024]]]);
    expect(def.outputs.map(o => [o.key, o.label, o.kind])).toEqual([['value', 'Hurst', 'number']]);
    expect(def.descriptor.levels).toEqual([{value: 0.5}]);
    expect(def.descriptor.fills).toBeUndefined();
  });

  describe('contract', () => testIndicatorContract({create: () => new Hurst(32), inputs: walk(40), divergentInput: 0.9}));
});

describe('kalman filter', () => {
  /** The level and the slope on every bar. */
  const kalman = (levelNoise: number, slopeNoise: number, data: number[]) => {
    const out = computeIndicator(findIndicator('kalman'), {levelNoise, slopeNoise}, closes(data));
    return data.map((_close, i) => [out.level![i]!, out.slope![i]!] as const);
  };
  /** The shares the level and the slope take of a surprise of 1 on bar `i`, after closes that have not moved. */
  const gains = (i: number, levelNoise = 0.01, slopeNoise = 0.001) => {
    const [level, slope] = kalman(levelNoise, slopeNoise, Array.from({length: i + 1}, (_close, k) => (k === i ? 101 : 100)))[i]!;
    return [level - 100, slope] as const;
  };

  /** Closes on a walk, with moves of about a tenth of a percent. */
  function walk(length: number, seed = 9): number[] {
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let price = 0.65;
    return Array.from({length}, () => (price *= 1 + (rand() - 0.5) * 0.002));
  }

  type Matrix = number[][];
  const times = (a: Matrix, b: Matrix): Matrix => a.map(row => b[0]!.map((_v, j) => row.reduce((sum, v, k) => sum + v * b[k]![j]!, 0)));
  const turned = (a: Matrix): Matrix => a[0]!.map((_v, j) => a.map(row => row[j]!));
  const plus = (a: Matrix, b: Matrix): Matrix => a.map((row, i) => row.map((v, j) => v + b[i]![j]!));
  const scaled = (a: Matrix, by: number): Matrix => a.map(row => row.map(v => v * by));

  /**
   * The filter worked again as it is written in matrices, with nothing of the class in it: the
   * state is the level over the slope, and how unsure it is of them is a two by two matrix, which
   * is brought up to date after each close the long way round (the form that stays true whatever
   * the gains are).
   */
  function recount(data: number[], levelNoise: number, slopeNoise: number): (readonly [number, number])[] {
    const onward = [[1, 1], [0, 1]];
    const seen = [[1, 0]];
    const noise = [[levelNoise, 0], [0, slopeNoise]];
    const same = [[1, 0], [0, 1]];
    let state = [[data[0]!], [0]];
    let unsure = [[0, 0], [0, 0]];
    const out: (readonly [number, number])[] = [[data[0]!, 0]];
    for (const close of data.slice(1)) {
      state = times(onward, state);
      unsure = plus(times(times(onward, unsure), turned(onward)), noise);
      const spread = times(times(seen, unsure), turned(seen))[0]![0]! + 1;
      const gain = scaled(times(unsure, turned(seen)), 1 / spread);
      state = plus(state, scaled(gain, close - times(seen, state)[0]![0]!));
      const kept = plus(same, scaled(times(gain, seen), -1));
      unsure = plus(times(times(kept, unsure), turned(kept)), times(gain, turned(gain)));
      out.push([state[0]![0]!, state[1]![0]!]);
    }
    return out;
  }

  it('starts at the first close with a slope of 0, and gives each a share of every surprise after it', () => {
    // With both noises at 1, the shares of the first four surprises are a half and nothing, then
    // 5/7 and 2/7, then 4/5 and 2/5, then 158/193 and 81/193. The level looks for 10 and sees 12:
    // it takes 1 of the 2. It looks for 11 and sees 18: it takes 5 of the 7 and the slope 2. It
    // looks for 16 + 2 and sees 23: 4 and 2 of the 5. It looks for 22 + 4 and sees 45.3: 15.8 and
    // 8.1 of the 19.3.
    const D = closes([10, 12, 18, 23, 45.3]);
    expectOutput('kalman', {levelNoise: 1, slopeNoise: 1}, D, 'level', [10, 11, 16, 22, 41.8]);
    expectOutput('kalman', {levelNoise: 1, slopeNoise: 1}, D, 'slope', [0, 0, 2, 4, 12.1]);
  });

  it('with no slope noise keeps the slope at 0, and the level is an average of the closes', () => {
    // The shares of the level are then a half, 3/5, 8/13 and 21/34, and settle at the golden
    // ratio less 1. It sees 2 over 0 and takes 1, 5 over 1 and takes 3, 13 over 4 and takes 8,
    // 34 over 12 and takes 21.
    const D = closes([0, 2, 6, 17, 46]);
    expectOutput('kalman', {levelNoise: 1, slopeNoise: 0}, D, 'level', [0, 1, 4, 12, 33]);
    expectOutput('kalman', {levelNoise: 1, slopeNoise: 0}, D, 'slope', [0, 0, 0, 0, 0]);
    expectOutput('kalman', {levelNoise: 1, slopeNoise: 0}, D, 'reading', [0, 0, 0, 0, 0]);
    expect(gains(60, 1, 0)[0]).toBeCloseTo((Math.sqrt(5) - 1) / 2, 12);
    expect(gains(60, 1, 0)[1]).toBe(0);
  });

  it('with no level noise moves the level only as the slope has, and with neither stays where it began', () => {
    // It is sure of the first close and of a slope of 0, so the second close tells it nothing:
    // only the slope can have moved, and no close has seen that yet. With the slope noise at 1,
    // the third takes a half and a half (16 over 10: 3 and 3), and the fourth 3/4 and a half (20
    // over 13 + 3: 3 and 2).
    const D = closes([10, 14, 16, 20]);
    expectOutput('kalman', {levelNoise: 0, slopeNoise: 1}, D, 'level', [10, 10, 13, 19]);
    expectOutput('kalman', {levelNoise: 0, slopeNoise: 1}, D, 'slope', [0, 0, 3, 5]);
    expectOutput('kalman', {levelNoise: 0, slopeNoise: 0}, D, 'level', [10, 10, 10, 10]);
    expectOutput('kalman', {levelNoise: 0, slopeNoise: 0}, D, 'slope', [0, 0, 0, 0]);
  });

  it('comes to a straight line and its slope, and is on closes that do not move from the first bar', () => {
    const line = Array.from({length: 301}, (_close, i) => 100 + 0.5 * i);
    const got = kalman(0.01, 0.001, line);
    // It begins with a slope of 0, so it is behind at first.
    expect(got[5]![0]).toBeLessThan(line[5]! - 1);
    expect(got[5]![1]).toBeLessThan(0.1);
    expect(got[300]![0]).toBeCloseTo(250, 9);
    expect(got[300]![1]).toBeCloseTo(0.5, 9);
    // Falling, it comes to a slope below 0.
    expect(kalman(0.01, 0.001, line.map(v => 400 - v))[300]![1]).toBeCloseTo(-0.5, 9);
    for (const [level, slope] of kalman(0.01, 0.001, Array.from({length: 50}, () => 0.6543))) {
      expect(level).toBe(0.6543);
      expect(slope).toBe(0);
    }
  });

  it('holds to the filter worked again in matrices, on every bar and at any settings', () => {
    const data = walk(400);
    for (const [levelNoise, slopeNoise] of [[0.01, 0.001], [1, 1], [0, 0.05], [0.3, 0], [25, 0.0001], [100, 100]] as const) {
      const got = kalman(levelNoise, slopeNoise, data);
      const expected = recount(data, levelNoise, slopeNoise);
      for (let i = 0; i < data.length; i++) {
        expect(got[i]![0], `the level at ${i} with ${levelNoise} and ${slopeNoise}`).toBeCloseTo(expected[i]![0], 10);
        expect(got[i]![1], `the slope at ${i} with ${levelNoise} and ${slopeNoise}`).toBeCloseTo(expected[i]![1], 10);
      }
    }
  });

  it('has gains that come from the settings alone, so it reads the same on a series of any size', () => {
    const data = walk(300);
    const got = kalman(0.01, 0.001, data);
    const large = kalman(0.01, 0.001, data.map(v => v * 1000));
    const moved = kalman(0.01, 0.001, data.map(v => v + 500));
    for (let i = 0; i < data.length; i++) {
      expect(large[i]![0] / 1000, `the level at ${i}`).toBeCloseTo(got[i]![0], 10);
      expect(large[i]![1] / 1000, `the slope at ${i}`).toBeCloseTo(got[i]![1], 10);
      expect(moved[i]![0] - 500, `the level at ${i}`).toBeCloseTo(got[i]![0], 9);
      expect(moved[i]![1], `the slope at ${i}`).toBeCloseTo(got[i]![1], 9);
    }
    // More level noise keeps the level closer to the close, and more slope noise moves the slope further.
    const away = (levelNoise: number, slopeNoise: number) => kalman(levelNoise, slopeNoise, data).reduce((sum, [level], i) => sum + Math.abs(level - data[i]!), 0);
    const turns = (levelNoise: number, slopeNoise: number) => kalman(levelNoise, slopeNoise, data).reduce((sum, [, slope]) => sum + Math.abs(slope), 0);
    expect(away(0.1, 0.001)).toBeLessThan(away(0.01, 0.001));
    expect(turns(0.01, 0.01)).toBeGreaterThan(turns(0.01, 0.001));
  });

  it('grows its gains from nothing to where they settle, which is within one percent from the 25th bar', () => {
    // The second bar: the level is unsure by its noise alone, and the slope not at all.
    expect(gains(1)[0]).toBeCloseTo(0.01 / 1.01, 12);
    expect(gains(1)[1]).toBe(0);
    const settled = gains(400);
    expect(settled[0]).toBeCloseTo(0.2373, 4);
    expect(settled[1]).toBeCloseTo(0.0276, 4);
    expect(gains(399)[0]).toBeCloseTo(settled[0], 12);
    const off = (i: number) => gains(i).map((gain, k) => Math.abs(gain / settled[k]! - 1));
    expect(Math.max(...off(24))).toBeLessThan(0.01);
    expect(Math.max(...off(23))).toBeGreaterThan(0.01);
  });

  it('reads bullish with the slope above 0, bearish with it below, and neither at 0', () => {
    // The last close is 22 under the 22 + 4 it looked for, and the slope gives up 81/193 of that.
    const D = closes([10, 12, 18, 23, 4]);
    expectOutput('kalman', {levelNoise: 1, slopeNoise: 1}, D, 'slope', [0, 0, 2, 4, 4 - (81 * 22) / 193]);
    expectOutput('kalman', {levelNoise: 1, slopeNoise: 1}, D, 'reading', [0, 0, 1, 1, -1]);
    const out = computeIndicator(findIndicator('kalman'), {}, closes(walk(400)));
    out.reading!.forEach((reading, i) => expect(reading, `bar ${i}`).toBe(Math.sign(out.slope![i]!)));
    expect([...new Set(out.reading)].sort()).toEqual([-1, 0, 1]);
  });

  it('is as it was where every bar is replaced twice', () => {
    const added = new KalmanTrend(0.01, 0.001);
    const replaced = new KalmanTrend(0.01, 0.001);
    walk(120).forEach((close, i) => {
      const expected = added.add(close);
      replaced.add(close * 3);
      replaced.replace(close * 0.9);
      expect(replaced.replace(close), `bar ${i}`).toEqual(expected);
      expect(replaced.getSignal(), `the reading at bar ${i}`).toEqual(added.getSignal());
      expect(replaced.getState(), `the state at bar ${i}`).toEqual(added.getState());
    });
  });

  it('refuses a noise below 0 and says what it needs, and has a value from the first input', () => {
    expect(() => new KalmanTrend(-0.01, 0.001)).toThrow('the level noise must be 0 or more, not -0.01');
    expect(() => new KalmanTrend(0.01, -1)).toThrow('the slope noise must be 0 or more, not -1');
    expect(() => new KalmanTrend(NaN, 0.001)).toThrow('the level noise must be 0 or more, not NaN');
    expect(() => new KalmanTrend(0.01, NaN)).toThrow('the slope noise must be 0 or more, not NaN');
    const filter = new KalmanTrend(0.01, 0.001);
    expect(filter.getRequiredInputs()).toBe(1);
    expect(filter.add(7)).toEqual({level: 7, slope: 0});
  });

  it('is a level over the price and a slope in a pane of its own, with settings that take any fraction', () => {
    const def = findIndicator('kalman');
    expect(def.descriptor.class).toBe('KalmanTrend');
    expect([def.name, def.group, def.pane, def.input]).toEqual(['Kalman Filter', 'trend', 'price', 'price']);
    // No step: with one, the settings box would refuse a number between two steps.
    expect(def.descriptor.params).toEqual([
      {key: 'levelNoise', label: 'Level Noise', type: 'number', default: 0.01, min: 0, max: 100},
      {key: 'slopeNoise', label: 'Slope Noise', type: 'number', default: 0.001, min: 0, max: 100},
    ]);
    expect(def.outputs.map(o => [o.key, o.label, o.kind, o.pane])).toEqual([
      ['level', 'Level', 'number', undefined],
      ['slope', 'Slope', 'number', 'separate'],
      ['reading', 'Reading', 'reading', undefined],
    ]);
    expect(def.descriptor.levels).toBeUndefined();
    expect(def.descriptor.fills).toBeUndefined();
  });

  describe('contract', () => testIndicatorContract({create: () => new KalmanTrend(1, 1), inputs: [10, 12, 18, 23], divergentInput: 99}));
});
