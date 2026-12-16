import {describe, expect, it} from 'vitest';
import type {SessionBars} from '@latticine/core';
import {RSI, TradingSignal} from 'trading-signals';
import {testIndicatorContract} from '../../../vendor/trading-signals/src/fixtures/testIndicatorContract.ts';
import {computeIndicator, findIndicator, readingOf, readingValue, Streak} from '../src/index.ts';

function closes(values: number[]): SessionBars {
  return {t: values.map((_, i) => i * 60), o: values, h: values, l: values, c: values, v: values.map(() => 1), d: values.map(() => 20260302)};
}

describe('streak', () => {
  it('counts rises and falls in a row, and reads them against the bar count', () => {
    const streak = new Streak(2);
    const seen = [5, 6, 7, 7, 6, 5, 4, 5].map(v => [streak.add(v), streak.getSignal().state]);
    expect(seen).toEqual([
      [null, TradingSignal.UNKNOWN],
      [1, TradingSignal.SIDEWAYS],
      [2, TradingSignal.BULLISH],
      [0, TradingSignal.SIDEWAYS],
      [-1, TradingSignal.SIDEWAYS],
      [-2, TradingSignal.BEARISH],
      [-3, TradingSignal.BEARISH],
      [1, TradingSignal.SIDEWAYS],
    ]);
  });

  it('says when its reading changes', () => {
    const streak = new Streak(2);
    [1, 2].forEach(v => streak.add(v));
    expect(streak.getSignal()).toEqual({state: TradingSignal.SIDEWAYS, hasChanged: true});
    streak.add(3);
    expect(streak.getSignal()).toEqual({state: TradingSignal.BULLISH, hasChanged: true});
    streak.add(4);
    expect(streak.getSignal()).toEqual({state: TradingSignal.BULLISH, hasChanged: false});
  });

  it('refuses a bar count that is not a whole number of at least 1', () => {
    expect(() => new Streak(0)).toThrow('at least 1');
    expect(() => new Streak(2.5)).toThrow('whole number');
  });

  // The library's own contract for every indicator: warm-up, and replace() restoring state exactly.
  testIndicatorContract({create: () => new Streak(2), inputs: [10, 11, 12, 11], divergentInput: 15});

  it('replaces the last input the way the library indicators do', () => {
    const streak = new Streak(2);
    [1, 2, 3].forEach(v => streak.add(v));
    expect(streak.replace(1)).toBe(-1);
    expect(streak.getSignal().state).toBe(TradingSignal.SIDEWAYS);
    expect(streak.replace(3)).toBe(2);
    expect(streak.getSignal().state).toBe(TradingSignal.BULLISH);
  });
});

describe('stacking and readings', () => {
  it('runs the streak on a moving average, not on the price', () => {
    // SMA(3) of 1..5 then back down is 2, 3, 4, 4.33, 4, 3, 2 from the third bar. The streak
    // starts on the second average and counts its rises and falls; with 2 bars it reads
    // bullish from +2 and bearish from -2.
    const sma = computeIndicator(findIndicator('sma'), {period: 3}, closes([1, 2, 3, 4, 5, 4, 3, 2, 1])).value!;
    const step = findIndicator('streak').createSeries({bars: 2});
    const out = sma.map(v => (v === null ? null : step(v)));
    expect(out.map(r => r?.value ?? null)).toEqual([null, null, null, 1, 2, 3, -1, -2, -3]);
    expect(out.map(r => r?.reading ?? null)).toEqual([null, null, null, 0, 1, 1, 0, -1, -1]);
  });

  it('reads one of our indicators and one of the library\'s the same way', () => {
    // Both sit on the library's base class for indicators with a reading, so a caller holding
    // either gets a reading from getSignal() without knowing which package it came from.
    const indicators = [new Streak(3), new RSI(3)];
    for (const v of [10, 11, 12, 13, 14, 15]) indicators.forEach(i => i.add(v));
    expect(indicators.map(i => readingValue(i.getSignal().state))).toEqual([1, 1]);
  });

  it('turns readings into column values and back', () => {
    for (const state of Object.values(TradingSignal)) expect(readingOf(readingValue(state))).toBe(state);
    expect(readingValue(TradingSignal.UNKNOWN)).toBeNaN();
  });
});
