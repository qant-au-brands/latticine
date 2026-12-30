import {describe, expect, it} from 'vitest';
import {type Bars, Calendar} from '@latticine/core';
import {buildFrame, type Source, withPrices} from '../src/index.ts';
import {calendar, sample, utc} from './fixtures.ts';

const UTC = new Calendar({id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00', weekdays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']});

/** One-minute bars from `start` (UTC seconds), with closes 1, 2, 3 ... */
function minutes(start: number, count: number): Bars {
  const bars: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  for (let i = 0; i < count; i++) {
    bars.t.push(start + i * 60);
    bars.o.push(i + 1);
    bars.h.push(i + 1);
    bars.l.push(i + 1);
    bars.c.push(i + 1);
    bars.v.push(1);
  }
  return bars;
}

const at = (frame: ReturnType<typeof buildFrame>, column: string, open: number) =>
  frame.columns.get(column)!.values[frame.bars.t.indexOf(open)];

describe('longer timeframe columns', () => {
  const source: Source = {symbol: 'TEST', bars: minutes(utc(2026, 3, 2, 9), 180), timeframe: 'M1', calendar: UTC};
  const frame = buildFrame(source, {timeframe: 'M5', higher: [{timeframe: 'H1'}], session: []});

  it('reaches a five-minute bar only once its hour has closed', () => {
    // The 09:00 hour's close is minute 60. The 09:55 bar closes at 10:00, with the hour.
    expect(at(frame, 'H1.close', utc(2026, 3, 2, 9, 50))).toBeNaN();
    expect(at(frame, 'H1.close', utc(2026, 3, 2, 9, 55))).toBe(60);
    expect(at(frame, 'H1.close', utc(2026, 3, 2, 10, 50))).toBe(60);
    expect(at(frame, 'H1.close', utc(2026, 3, 2, 10, 55))).toBe(120);
  });

  it('reports how the hours met the bars', () => {
    expect(frame.joins).toEqual([{prefix: 'H1', fresh: 3, carried: 22, missing: 11}]);
  });
});

describe('the second instrument', () => {
  const aud = sample('AUDUSD-M1-2026-08-to-2026-10');
  const xau = sample('XAUUSD-M1-2026-08-to-2026-10');
  const frame = buildFrame(aud, {timeframe: 'M5', references: [{source: xau}], session: []});

  it('has no value while gold is in its daily pause, so nothing is carried across it', () => {
    // Wednesday 2 September 2026, 17:00 to 18:00 New York is 21:00 to 22:00 UTC.
    for (let m = 5; m < 60; m += 5) expect(at(frame, 'XAUUSD.close', utc(2026, 9, 2, 21, m))).toBeNaN();
    // The bar that opens as the pause starts closes five minutes in, and still sees gold's
    // last bar, closed five minutes before: one of gold's own bars old, the most allowed.
    const own = buildFrame(xau, {timeframe: 'M5', session: []});
    expect(at(frame, 'XAUUSD.close', utc(2026, 9, 2, 21, 0))).toBe(at(own, 'close', utc(2026, 9, 2, 20, 55)));
    // Gold reopens at 18:00 New York; that bar is fresh again.
    expect(at(frame, 'XAUUSD.close', utc(2026, 9, 2, 22, 0))).toBe(at(own, 'close', utc(2026, 9, 2, 22, 0)));
  });

  it('counts the bars with a fresh value, a carried value and none', () => {
    const [report] = frame.joins;
    expect(report!.fresh + report!.carried + report!.missing).toBe(frame.bars.t.length);
    expect(report!.missing).toBeGreaterThan(0);
    expect(report!.fresh).toBeGreaterThan(report!.missing);
  });
});

describe('session features', () => {
  const xau = sample('XAUUSD-H1-2025-11-to-2026-10');
  const aud = sample('AUDUSD-H1-2025-11-to-2026-10');
  const gold = buildFrame(xau, {timeframe: 'H1'});
  const fx = buildFrame(aud, {timeframe: 'H1'});

  it('counts minutes to the next pause or the end of the day', () => {
    // 2 March 2026 is in winter time: 16:00 New York is 21:00 UTC.
    expect(at(gold, 'session.minutesToEnd', utc(2026, 3, 2, 21))).toBe(0);
    expect(at(fx, 'session.minutesToEnd', utc(2026, 3, 2, 21))).toBe(0);
    expect(at(fx, 'session.minutesToEnd', utc(2026, 3, 2, 20))).toBe(60);
    // Gold stops at 13:45 on 24 December; the 12:00 bar closes at 13:00.
    expect(at(gold, 'session.minutesToEnd', utc(2025, 12, 24, 17))).toBe(45);
  });

  it('reads the weekday, local minute and trading day of the month from the calendar', () => {
    // Sunday 1 March 2026, 18:00 New York: the first gold bar of Monday 2 March.
    const open = utc(2026, 3, 1, 23);
    expect(at(gold, 'session.weekday', open)).toBe(1);
    expect(at(gold, 'session.minute', open)).toBe(18 * 60);
    expect(at(gold, 'session.tradingDayOfMonth', open)).toBe(1);
    expect(at(gold, 'session.barOfDay', open)).toBe(1);
    // After the clock change, 18:00 New York is 22:00 UTC and still bar 1 of the day.
    expect(at(gold, 'session.minute', utc(2026, 3, 9, 22))).toBe(18 * 60);
    expect(at(gold, 'session.barOfDay', utc(2026, 3, 9, 22))).toBe(1);
  });

  it('names indicator columns by their parameters', () => {
    const frame = buildFrame(aud, {timeframe: 'H4', indicators: [{id: 'rsi'}, {id: 'bbands', params: {period: 10}}], session: []});
    expect([...frame.columns.keys()]).toEqual(['open', 'high', 'low', 'close', 'volume', 'rsi_14_70_30', 'rsi_14_70_30.reading', 'bbands_10_2.upper', 'bbands_10_2.middle', 'bbands_10_2.lower', 'bbands_10_2.reading']);
    // The session VWAP is named with the widths of its two pairs of bands, which come at 0.
    const vwap = buildFrame(aud, {timeframe: 'H4', indicators: [{id: 'session-vwap'}, {id: 'session-vwap', params: {band2: 2.5}}], session: []});
    const outputs = ['', '.upper1', '.lower1', '.upper2', '.lower2'];
    expect([...vwap.columns.keys()].slice(5)).toEqual([...outputs.map(key => `session-vwap_0_0${key}`), ...outputs.map(key => `session-vwap_0_2.5${key}`)]);
  });

  it('refuses a timeframe shorter than the file holds', () => {
    expect(() => buildFrame(aud, {timeframe: 'M5'})).toThrow('AUDUSD holds H1 bars, so it cannot be built at M5');
    expect(() => buildFrame(aud, {timeframe: 'H4', higher: [{timeframe: 'H1'}]})).toThrow('H1 is not longer');
  });

  it('uses the calendar it is given', () => {
    const utcFrame = buildFrame({...aud, calendar: calendar('utc')}, {timeframe: 'D1', session: ['session.minute']});
    expect(utcFrame.columns.get('session.minute')!.values[0]).toBe(0);
  });
});

describe('a frame with other prices', () => {
  const aud = sample('AUDUSD-H1-2025-11-to-2026-10');
  const xau = sample('XAUUSD-H1-2025-11-to-2026-10');
  const frame = buildFrame(aud, {timeframe: 'H1', indicators: [{id: 'rsi'}], higher: [{timeframe: 'H4'}], references: [{source: xau}]});
  const doubled = {...frame.bars, o: frame.bars.o.map(x => x * 2), h: frame.bars.h.map(x => x * 2), l: frame.bars.l.map(x => x * 2), c: frame.bars.c.map(x => x * 2)};

  it('takes the new prices and keeps what depends only on time or on other instruments', () => {
    const swapped = withPrices(frame, doubled);
    expect(swapped.bars).toBe(doubled);
    expect(swapped.columns.get('close')!.values[100]).toBe(frame.bars.c[100]! * 2);
    expect(swapped.columns.get('session.minute')).toBe(frame.columns.get('session.minute'));
    expect(swapped.columns.get('XAUUSD.close')).toBe(frame.columns.get('XAUUSD.close'));
    expect(['rsi_14_70_30', 'H4.close'].filter(name => swapped.columns.has(name))).toEqual([]);
    expect(swapped.close).toBe(frame.close);
  });

  it('refuses prices on other bars', () => {
    expect(() => withPrices(frame, {...doubled, t: doubled.t.map(t => t + 60)})).toThrow('the same bars');
    expect(() => withPrices(frame, {...doubled, t: doubled.t.slice(1)})).toThrow('bars, not');
  });
});
