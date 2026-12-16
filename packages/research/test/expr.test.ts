import {describe, expect, it} from 'vitest';
import {type Bars, Calendar, type Timeframe} from '@latticine/core';
import {buildFrame, evaluate, type ExprContext, instrumentsIn, parse, SIGNAL, type Source, sourceAt} from '../src/index.ts';
import {sample, utc} from './fixtures.ts';

const UTC = new Calendar({id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00', weekdays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']});

/** Hourly bars from given highs and lows; open and close sit midway. */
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

const context = (source: Source, timeframe: Timeframe = source.timeframe, instruments?: Map<string, Source>): ExprContext => ({
  frame: buildFrame(source, {timeframe}),
  source,
  instruments,
});
const values = (text: string, ctx: ExprContext, output = 0) => Array.from(evaluate(text, ctx).outputs[output]!.values, v => (Number.isNaN(v) ? null : v));

describe('expressions on hand-built bars', () => {
  const ctx = context(hours([5, 7, 6, 9, 8, 10], [1, 3, 2, 4, 5, 6]));

  it('looks back with [n], and refuses to look forward', () => {
    expect(values('high[2]', ctx)).toEqual([null, null, 5, 7, 6, 9]);
    expect(values('H[0]', ctx)).toEqual([5, 7, 6, 9, 8, 10]);
    expect(() => parse('close[-1]')).toThrow('a value from a later bar is not known yet');
  });

  it('gives the highest high and lowest low over a period', () => {
    expect(values('HH(3)', ctx)).toEqual([null, null, 7, 9, 9, 10]);
    expect(values('LL(3)', ctx)).toEqual([null, null, 1, 2, 2, 4]);
  });

  it('compares bars as price-action conditions: true 1, false 0, unknown empty', () => {
    expect(values('H[1] > H[2]', ctx)).toEqual([null, null, 1, 0, 1, 0]);
    expect(values('HH(3) > HH(3)[1] and L > L[1]', ctx)).toEqual([null, null, 0, 1, 0, 1]);
    expect(values('not (H > 6)', ctx)).toEqual([1, 0, 1, 0, 0, 0]);
  });

  it('feeds one indicator into another', () => {
    // HH(2) is 7, 7, 9, 9, 10 from the second bar; its two-bar average follows a bar later.
    expect(values('SMA(2, HH(2))', ctx)).toEqual([null, null, 7, 8, 9, 9.5]);
    expect(evaluate('SMA(2, HH(2))', ctx).outputs[0]!.label).toBe('SMA(2, HH(2, high))');
  });

  it('does arithmetic, crossings and signals', () => {
    expect(values('(H - L) / 2', ctx)).toEqual([2, 2, 2, 2.5, 1.5, 2]);
    expect(values('crossesAbove(H, 6.5)', ctx)).toEqual([null, 1, 0, 1, 0, 0]);
    expect(values('signal(long = H > 8, short = L < 2)', ctx)).toEqual([SIGNAL.short, SIGNAL.hold, SIGNAL.hold, SIGNAL.long, SIGNAL.hold, SIGNAL.long]);
    expect(evaluate('signal(long = H > 8)', ctx).outputs[0]!.kind).toBe('signal');
  });

  it('says what is wrong, and where', () => {
    expect(() => evaluate('RSI(14', ctx)).toThrow('expected ")"');
    expect(() => evaluate('ATR(14, close)', ctx)).toThrow('its input must be bars');
    expect(() => evaluate('RSI(0)', ctx)).toThrow('from 1 to 1000');
    expect(() => evaluate('FOO(1)', ctx)).toThrow('unknown function FOO');
    expect(() => evaluate('XAUUSD.close', ctx)).toThrow('unknown name XAUUSD');
    expect(() => evaluate('BBANDS(20, 2).nope', ctx)).toThrow('this has upper, middle, lower');
    try {
      parse('SMA(14,, close)');
    } catch (e) {
      expect((e as {at: number}).at).toBe(7);
    }
  });
});

describe('expressions on the sample data', () => {
  const aud = sample('AUDUSD-H1-2025-11-to-2026-10');
  const xau = sample('XAUUSD-H1-2025-11-to-2026-10');
  const instruments = new Map([['XAUUSD', xau]]);
  const ctx = context(aud, 'H1', instruments);
  const frame = buildFrame(aud, {
    timeframe: 'H1',
    higher: [{timeframe: 'H4', indicators: [{id: 'rsi'}]}],
    references: [{source: xau, indicators: [{id: 'sma'}, {id: 'atr'}]}],
  });
  const column = (name: string) => Array.from(frame.columns.get(name)!.values, v => (Number.isNaN(v) ? null : v));

  it('lines another instrument up exactly as a frame does', () => {
    expect(values('XAUUSD.close', ctx)).toEqual(column('XAUUSD.close'));
    expect(values('SMA(20, XAUUSD)', ctx)).toEqual(column('XAUUSD.sma_20'));
    expect(values('ATR(14, XAUUSD)', ctx)).toEqual(column('XAUUSD.atr_14'));
  });

  it('takes an input with the parameters left at their defaults', () => {
    expect(values('ATR(XAUUSD)', ctx)).toEqual(column('XAUUSD.atr_14'));
    expect(evaluate('MACD(XAUUSD)', ctx).outputs[0]!.label).toBe('MACD(12, 26, 9, XAUUSD).macd');
    expect(() => evaluate('MACD(XAUUSD, H4)', ctx)).toThrow('must be a number written out');
  });

  it('lines a longer timeframe up exactly as a frame does', () => {
    expect(values('H4.close', ctx)).toEqual(column('H4.close'));
    expect(values('RSI(14, H4)', ctx)).toEqual(column('H4.rsi_14'));
  });

  it('reads named columns and session features', () => {
    expect(values("'session.weekday'", ctx)).toEqual(values('session.weekday', ctx));
    expect(new Set(values('session.weekday', ctx))).toEqual(new Set([1, 2, 3, 4, 5]));
  });

  it('finds the instruments an expression names', () => {
    expect(instrumentsIn('SMA(14, ATR(24, XAUUSD)) > XAUUSD.close[1] and close > EURUSD.close', ['XAUUSD', 'EURUSD', 'GBPUSD'])).toEqual(['XAUUSD', 'EURUSD']);
  });

  it('never uses anything not yet known', () => {
    // Cut every source at a moment, evaluate again, and nothing that had closed by then may change.
    const expressions = [
      'SMA(14, HH(12)) - LL(12)[3]',
      'ATR(24, XAUUSD) / XAUUSD.close',
      'RSI(14, H4) > 50 and crossesAbove(close, EMA(20))',
      'signal(long = STREAK(5, SMA(10)).reading == 1, short = STREAK(5, SMA(10)).reading == -1)',
      'H4.high[1] - D1.low',
    ];
    const full = expressions.map(e => evaluate(e, context(aud, 'H1', instruments)).outputs[0]!.values);
    const cuts = [utc(2026, 3, 6, 22, 0), utc(2026, 3, 9, 14, 30), utc(2026, 7, 15, 3, 0)];
    for (const cut of cuts) {
      const cutCtx = context(sourceAt(aud, cut), 'H1', new Map([['XAUUSD', sourceAt(xau, cut)]]));
      expressions.forEach((e, k) => {
        const part = evaluate(e, cutCtx).outputs[0]!.values;
        let checked = 0;
        for (let i = 0; i < part.length; i++) {
          if (cutCtx.frame.close[i]! > cut) continue;
          checked++;
          const a = part[i]!;
          const b = full[k]![i]!;
          expect(a === b || (Number.isNaN(a) && Number.isNaN(b)), `${e} at bar ${i}, cut ${cut}`).toBe(true);
        }
        expect(checked).toBeGreaterThan(50);
      });
    }
  });
});
