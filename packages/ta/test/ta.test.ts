import {describe, expect, it} from 'vitest';
import {type SessionBars, toYmd} from '@latticine/core';
import {computeIndicator, defaultParams, findIndicator, indicators, SessionVWAP} from '../src/index.ts';

function bars(closes: number[], days?: number[]): SessionBars {
  return {
    t: closes.map((_, i) => i * 60),
    o: closes,
    h: closes.map(c => c + 1),
    l: closes.map(c => c - 1),
    c: closes,
    v: closes.map(() => 1),
    d: days ?? closes.map(() => 20260302),
  };
}

describe('indicators', () => {
  it('computes a simple moving average aligned to the bars', () => {
    const out = computeIndicator(findIndicator('sma'), {period: 3}, bars([1, 2, 3, 4, 5]));
    expect(out.value).toEqual([null, null, 2, 3, 4]);
  });

  it('runs every registered indicator with its defaults', () => {
    // Twelve bars to a trading day, on the weekdays from Friday 27 February 2026: a day of February,
    // all of March and two days of April, so the indicators built on the day, week or month before have one.
    const closes = Array.from({length: 300}, (_, i) => 100 + Math.sin(i / 7) * 5 + i * 0.01);
    const weekday = (i: number) => Math.floor(i / 12) + 4;
    const series = bars(closes, closes.map((_, i) => toYmd(Date.UTC(2026, 1, 23 + Math.floor(weekday(i) / 5) * 7 + (weekday(i) % 5)))));
    expect([series.d[0], series.d[12], series.d[299]]).toEqual([20260227, 20260302, 20260402]);
    for (const def of indicators()) {
      // The bands of the session VWAP come at a width of 0, which is no band, so they are switched on.
      const out = computeIndicator(def, {...defaultParams(def), ...(def.id === 'session-vwap' ? {band1: 1, band2: 2} : {})}, series);
      for (const output of def.outputs) {
        expect(out[output.key], `${def.id}.${output.key}`).toHaveLength(300);
        // Some only give a value on the bar a pivot or count is confirmed, so any bar will do.
        expect(out[output.key]!.some(v => v !== null), `${def.id}.${output.key}`).toBe(true);
      }
    }
  });

  it('restarts the session VWAP on each trading day, and gives none for the first day it is given', () => {
    // The first day may have begun before the data did, so it has no session VWAP.
    const out = computeIndicator(findIndicator('session-vwap'), {}, bars([5, 7, 10, 20, 30, 40], [0, 0, 1, 1, 2, 2]));
    expect(out.value).toEqual([null, null, 10, 15, 30, 35]);
  });

  it('extends the vendored library without changing it', () => {
    const vwap = new SessionVWAP();
    expect(vwap.add({high: 6, low: 4, close: 5, volume: 1, day: 0})).toBeNull();
    expect(vwap.isStable).toBe(false);
    vwap.add({high: 11, low: 9, close: 10, volume: 1, day: 1});
    expect(vwap.add({high: 21, low: 19, close: 20, volume: 3, day: 1})).toBe(17.5);
    expect(vwap.replace({high: 31, low: 29, close: 30, volume: 1, day: 1})).toBe(20);
    expect(vwap.isStable).toBe(true);
  });
});
