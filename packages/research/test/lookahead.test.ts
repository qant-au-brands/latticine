import {describe, expect, it} from 'vitest';
import {type Timeframe, TIMEFRAME_SECONDS} from '@latticine/core';
import {buildFrame, checkLookAhead, type FrameSpec, type IndicatorRef, type Source} from '../src/index.ts';
import {sample, utc} from './fixtures.ts';

// Cut the data at a moment, rebuild every column from what was known then, and nothing that
// had already closed may change. Run with each instrument as the traded one and the other as
// the reference, at timeframes built from the one-minute files and from the hourly files.

const INDICATORS: IndicatorRef[] = [
  {id: 'sma'},
  {id: 'rsi'},
  {id: 'bbands'},
  {id: 'atr'},
  {id: 'macd'},
  {id: 'session-vwap'},
  {id: 'streak'},
  {id: 'pivots'},
  {id: 'previous-day'},
  {id: 'opening-range'},
  {id: 'yang-zhang'},
  {id: 'heikin-ashi'},
  {id: 'percentile-rank'},
  {id: 'anchored-vwap'},
];
const LONGER: Timeframe[] = ['H1', 'H4', 'D1'];

function spec(timeframe: Timeframe, other: Source): FrameSpec {
  return {
    timeframe,
    indicators: INDICATORS,
    higher: LONGER.filter(tf => TIMEFRAME_SECONDS[tf] > TIMEFRAME_SECONDS[timeframe]).map(tf => ({timeframe: tf, indicators: [{id: 'sma'}, {id: 'rsi'}]})),
    references: [{source: other, indicators: [{id: 'sma'}]}],
  };
}

/**
 * Cut points spread through the data and placed on the awkward moments: part way through a
 * bar, on an hour, a four-hour and a day boundary, inside gold's 17:00 to 18:00 pause, and
 * either side of the March clock change where the data covers it.
 */
function cuts(source: Source, extra: number[]): number[] {
  const t = source.bars.t;
  const first = t[0]!;
  const last = t.at(-1)!;
  const spread = [0.13, 0.37, 0.61, 0.89].map(f => Math.floor((first + (last - first) * f) / 60) * 60 + 7 * 60);
  return [...spread, ...extra].filter(c => c > first && c < last);
}

const MINUTE_FILES = {aud: 'AUDUSD-M1-2026-08-to-2026-10', xau: 'XAUUSD-M1-2026-08-to-2026-10'};
const HOUR_FILES = {aud: 'AUDUSD-H1-2025-11-to-2026-10', xau: 'XAUUSD-H1-2025-11-to-2026-10'};

const MINUTE_EDGES = [
  utc(2026, 9, 16, 14, 30), // half past an hour
  utc(2026, 9, 16, 13, 0), // an hour that is not a four-hour boundary
  utc(2026, 9, 16, 21, 0), // 17:00 New York: a day boundary, and gold's pause begins
  utc(2026, 9, 16, 21, 30), // inside gold's pause
  utc(2026, 9, 16, 22, 0), // gold reopens
  utc(2026, 10, 2, 21, 0), // Friday close
  utc(2026, 10, 4, 21, 3), // Sunday reopen
];
const HOUR_EDGES = [
  utc(2026, 3, 6, 22, 0), // Friday close before the clock change (17:00 New York, winter)
  utc(2026, 3, 8, 21, 0), // Sunday 17:00 New York after it, summer time
  utc(2026, 3, 9, 14, 30),
  utc(2026, 3, 9, 21, 30), // inside gold's pause, summer time
  utc(2026, 1, 13, 1, 0), // a four-hour boundary in winter (20:00 New York)
];

const CASES: {files: {aud: string; xau: string}; timeframes: Timeframe[]; edges: number[]}[] = [
  {files: MINUTE_FILES, timeframes: ['M5', 'M15', 'H1'], edges: MINUTE_EDGES},
  {files: HOUR_FILES, timeframes: ['H4', 'D1'], edges: HOUR_EDGES},
];

describe('no column uses anything not yet known', () => {
  for (const {files, timeframes, edges} of CASES) {
    for (const [traded, other] of [
      [files.aud, files.xau],
      [files.xau, files.aud],
    ] as const) {
      for (const timeframe of timeframes) {
        it(`${traded.slice(0, 6)} ${timeframe}, with ${other.slice(0, 6)} lined up on it`, () => {
          const source = sample(traded);
          const frameSpec = spec(timeframe, sample(other));
          const full = buildFrame(source, frameSpec);
          const cutPoints = cuts(source, edges);
          expect(cutPoints.length).toBeGreaterThanOrEqual(8);
          expect(full.columns.size).toBeGreaterThan(25);
          expect(checkLookAhead(source, frameSpec, cutPoints, full)).toEqual([]);
          // Each case rebuilds the whole frame at every cut, which on five-minute bars takes some seconds.
        }, 30000);
      }
    }
  }

  it('catches a column that reads the next bar', () => {
    const source = sample(MINUTE_FILES.aud);
    const frameSpec: FrameSpec = {
      timeframe: 'H1',
      session: [],
      custom: [{name: 'nextClose', compute: bars => bars.c.map((_, i) => bars.c[i + 1] ?? null)}],
    };
    const found = checkLookAhead(source, frameSpec, [utc(2026, 9, 16, 14, 30)]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({column: 'nextClose', bar: utc(2026, 9, 16, 13, 0)});
    // At the cut, the next bar is the hour still forming, so the value was not yet its close.
    expect(found[0]!.atCut).not.toBe(found[0]!.full);
  });

  it('catches a longer timeframe joined by its opening time instead of its close', () => {
    const source = sample(MINUTE_FILES.aud);
    // An hour's close placed on every five-minute bar of that same hour: known too early.
    const frameSpec: FrameSpec = {
      timeframe: 'M5',
      session: [],
      custom: [
        {
          name: 'hourCloseTooEarly',
          compute: bars => {
            const out: number[] = new Array(bars.t.length);
            for (let i = 0; i < bars.t.length; i++) {
              let j = i;
              while (j + 1 < bars.t.length && Math.floor(bars.t[j + 1]! / 3600) === Math.floor(bars.t[i]! / 3600)) j++;
              out[i] = bars.c[j]!;
            }
            return out;
          },
        },
      ],
    };
    expect(checkLookAhead(source, frameSpec, [utc(2026, 9, 16, 14, 30)]).length).toBeGreaterThan(0);
  });
});
