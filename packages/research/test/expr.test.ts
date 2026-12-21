import {describe, expect, it} from 'vitest';
import {type Bars, Calendar, type Timeframe} from '@latticine/core';
import {INDICATORS} from '@latticine/ta';
import {buildFrame, CHAIN_LIMIT, evaluate, type ExprContext, ExprError, FUNCTIONS, instrumentsIn, NEST_LIMIT, parse, SIGNAL, type Source, sourceAt} from '../src/index.ts';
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

  it('reports the longest warm-up of any part, even where the whole is known sooner as false', () => {
    const result = evaluate('H > 6 and H[2] > H[1]', ctx);
    // H > 6 is 0, 1, 0, 1, 1, 1 and H[2] > H[1] is -, -, 0, 1, 0, 1: known on the first bar
    // because H > 6 is false there, while a true value needs two bars back.
    expect(Array.from(result.outputs[0]!.values, v => (Number.isNaN(v) ? null : v))).toEqual([0, null, 0, 1, 0, 1]);
    expect(result.warmup).toBe(2);
    expect(evaluate('HH(3) > 0', ctx).warmup).toBe(2);
    expect(evaluate('H > 6', ctx).warmup).toBe(0);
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

  /** Values to 12 places, with null for unknown. */
  const near = (text: string, expected: (number | null)[]) => {
    const got = values(text, ctx);
    expect(got.length, text).toBe(expected.length);
    got.forEach((v, i) => (expected[i] === null ? expect(v, `${text} [${i}]`).toBeNull() : expect(v, `${text} [${i}]`).toBeCloseTo(expected[i]!, 12)));
  };

  it('compares with = and <> as well as == and !=', () => {
    // The closes are 3, 5, 4, 6.5, 6.5, 8.
    expect(values('close = 6.5', ctx)).toEqual([0, 0, 0, 1, 1, 0]);
    expect(values('close == 6.5', ctx)).toEqual(values('close = 6.5', ctx));
    expect(values('close <> 6.5', ctx)).toEqual([1, 1, 1, 0, 0, 1]);
    expect(values('close != 6.5', ctx)).toEqual(values('close <> 6.5', ctx));
    expect(values('C >= 6.5', ctx)).toEqual([0, 0, 0, 1, 1, 1]);
    expect(values('C <= 4', ctx)).toEqual([1, 0, 1, 0, 0, 0]);
  });

  it('reads name = value inside a call as a comparison when the name is not an argument', () => {
    expect(values('SMA(2, close = 6.5)', ctx)).toEqual([null, 0, 0, 0.5, 1, 0.5]);
    expect(values('signal(close = 6.5)', ctx)).toEqual([SIGNAL.hold, SIGNAL.hold, SIGNAL.hold, SIGNAL.long, SIGNAL.long, SIGNAL.hold]);
    expect(values('max(H, close = 8)', ctx)).toEqual([5, 7, 6, 9, 8, 10]);
  });

  it('takes the remainder with % and powers with ^', () => {
    expect(values('H % 4', ctx)).toEqual([1, 3, 2, 1, 0, 2]);
    expect(values('2 ^ 3 ^ 2', ctx)[0]).toBe(512);
    expect(values('-2 ^ 2', ctx)[0]).toBe(-4);
    expect(values('(H - L) ^ 2 * 2', ctx)).toEqual([32, 32, 32, 50, 18, 32]);
    expect(values('H % 0', ctx)[0]).toBeNull();
  });

  it('rounds half away from zero, on the decimal value as written', () => {
    near('round(close / 3, 2)', [1, 1.67, 1.33, 2.17, 2.17, 2.67]);
    expect(values('round(1.005, 2)', ctx)[0]).toBe(1.01);
    expect(values('round(-2.5)', ctx)[0]).toBe(-3);
    expect(values('round(2.5)', ctx)[0]).toBe(3);
    expect(values('round(1234.5678, -2)', ctx)[0]).toBe(1200);
    expect(values('round(0.0000001234, 9)', ctx)[0]).toBeCloseTo(1.23e-7, 20);
    expect(() => evaluate('round(close, 1.5)', ctx)).toThrow('number of decimals must be a whole number');
  });

  it('has the basic maths', () => {
    expect(values('floor(close / 2)', ctx)).toEqual([1, 2, 2, 3, 3, 4]);
    expect(values('ceil(close / 2)', ctx)).toEqual([2, 3, 2, 4, 4, 4]);
    expect(values('abs(L - 4)', ctx)).toEqual([3, 1, 2, 0, 1, 2]);
    expect(values('sign(L - 4)', ctx)).toEqual([-1, -1, -1, 0, 1, 1]);
    near('sqrt(H - 6)', [null, 1, 0, Math.sqrt(3), Math.sqrt(2), 2]);
    near('log(exp(H))', [5, 7, 6, 9, 8, 10]);
    near('log10(H * 10)', [5, 7, 6, 9, 8, 10].map(h => Math.log10(h * 10)));
    expect(values('log(L - 2)', ctx)).toEqual([null, 0, null, Math.log(2), Math.log(3), Math.log(4)]);
    expect(values('pow(2, 10)', ctx)[0]).toBe(1024);
    expect(values('mod(H, 4)', ctx)).toEqual(values('H % 4', ctx));
    expect(values('min(H, L, 3)', ctx)).toEqual([1, 3, 2, 3, 3, 3]);
    expect(values('max(H, 8)', ctx)).toEqual([8, 8, 8, 9, 8, 10]);
    expect(values('avg(H, L)', ctx)).toEqual(values('close', ctx));
    expect(values('clamp(H, 6, 8)', ctx)).toEqual([6, 7, 6, 8, 8, 8]);
    expect(values('if(H > 6, H, L)', ctx)).toEqual([1, 7, 2, 9, 8, 10]);
    expect(values('nz(SMA(3))', ctx)).toEqual([0, 0, 4, 5.166666666666667, 5.666666666666667, 7]);
    expect(values('nz(SMA(3), -1)', ctx).slice(0, 2)).toEqual([-1, -1]);
  });

  it('keeps the price scale only when the result is in price units', () => {
    expect(evaluate('if(H > 6, H, L)', ctx).pane).toBe('price');
    expect(evaluate('min(H, L, 3)', ctx).pane).toBe('price');
    expect(evaluate('round(close, 1)', ctx).pane).toBe('price');
    expect(evaluate('abs(L - 4)', ctx).pane).toBe('separate');
    expect(evaluate('sum(H, 3)', ctx).pane).toBe('separate');
    expect(evaluate('if(H > 6, 1, 0)', ctx).outputs[0]!.kind).toBe('number');
    expect(evaluate('if(H > 6, L > 2, H < 9)', ctx).outputs[0]!.kind).toBe('bool');
  });

  it('sums, counts and measures change over a window', () => {
    expect(values('sum(H, 3)', ctx)).toEqual([null, null, 18, 22, 23, 27]);
    // H > 6 is false, true, false, true, true, true.
    expect(values('count(H > 6, 3)', ctx)).toEqual([null, null, 1, 2, 2, 3]);
    expect(values('barsSince(H > 8)', ctx)).toEqual([null, null, null, 0, 1, 0]);
    expect(values('change(H)', ctx)).toEqual([null, 2, -1, 3, -1, 2]);
    expect(values('change(H, 2)', ctx)).toEqual([null, null, 1, 2, 2, 1]);
    near('pctChange(H)', [null, 40, -100 / 7, 50, -100 / 9, 25]);
    expect(() => evaluate('sum(close)', ctx)).toThrow('sum takes 2 inputs');
  });

  it('measures correlation and beta between two series', () => {
    // Expected values from numpy's corrcoef, and its covariance over the sample variance.
    near('correl(H, L, 3)', [null, null, 1, 0.9819805060619659, 0.7857142857142859, 0.5]);
    near('beta(L, H, 3)', [null, null, 1, 0.6428571428571429, 0.7857142857142859, 0.5]);
    expect(values('correl(H, 5, 3)', ctx)[2]).toBeNull();
    expect(() => evaluate('correl(H, L, 1)', ctx)).toThrow('period must be a whole number from 2');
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

it('has no function named like an indicator, which the function would hide', () => {
  const ids = new Set(INDICATORS.map(d => d.id.replace(/-/g, '')));
  expect(Object.keys(FUNCTIONS).filter(f => ids.has(f))).toEqual([]);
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

  it("says whether it reads the instrument's own prices", () => {
    const own = (text: string) => evaluate(text, ctx).readsOwnPrices;
    for (const text of ['RSI(14) < 30', 'H4.close > H4.open', 'C > C[1] and C[1] > C[2]', "'close' > 1", 'HH(12) > 0', 'H1.close > 0', 'volume > 0']) {
      expect(own(text), text).toBe(true);
    }
    for (const text of ['session.minute == 600', 'XAUUSD.close > XAUUSD.close[1]', 'ATR(14, XAUUSD) > SMA(20, XAUUSD.close)', "'session.weekday' == 1 and 2 > 1", 'HH(12, XAUUSD) > 0']) {
      expect(own(text), text).toBe(false);
    }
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

describe('an expression too deep to read', () => {
  const ctx = context(hours([5, 7, 6, 9, 8, 10], [1, 3, 2, 4, 5, 6]));
  const refusal = (text: string): ExprError => {
    try {
      evaluate(text, ctx);
    } catch (e) {
      // A stack fault is a RangeError with no position, which is what these once gave.
      expect(e).toBeInstanceOf(ExprError);
      return e as ExprError;
    }
    throw new Error('it was taken');
  };
  const nested = (open: string, close: string, n: number) => open.repeat(n) + '1' + close.repeat(n);
  const chain = (term: string, op: string, n: number) => Array(n).fill(term).join(op);

  it('names the limit on nesting, for brackets, calls, signs, nots and powers', () => {
    const tooDeep = `the expression nests more than ${NEST_LIMIT} levels deep`;
    for (const text of [nested('(', ')', 20_000), nested('abs(', ')', 20_000), nested('- ', '', 20_000), nested('not ', '', 20_000), chain('1', ' ^ ', 20_000)]) {
      expect(refusal(text).message, text.slice(0, 12)).toBe(tooDeep);
    }
    // The position is the bracket, call or sign that goes one level too far.
    expect(refusal(nested('(', ')', NEST_LIMIT + 1)).at).toBe(NEST_LIMIT);
    expect(refusal(nested('abs(', ')', NEST_LIMIT + 1)).at).toBe(4 * NEST_LIMIT);
  });

  it('names the limit on a chain, for operators, shifts and fields', () => {
    const tooLong = `the expression chains more than ${CHAIN_LIMIT} operations, one inside the next`;
    for (const text of [chain('1', ' + ', 20_000), chain('close > 0', ' and ', 20_000), chain('1', ' * ', 20_000), 'close' + '[1]'.repeat(20_000)]) {
      expect(refusal(text).message, text.slice(0, 12)).toBe(tooLong);
    }
    // The operator that makes the chain one too long: the 501st plus sign, after 501 terms.
    expect(refusal(chain('1', ' + ', CHAIN_LIMIT + 2)).at).toBe(4 * (CHAIN_LIMIT + 1) - 2);
  });

  it('counts what is inside a bracket towards the chain it sits in', () => {
    // 60 levels, each a chain of 10: inside both limits one by one, 600 operations deep together.
    let text = chain('1', ' + ', 10);
    for (let i = 1; i < 60; i++) text = `(${text}) + ${chain('1', ' + ', 10)}`;
    expect(refusal(text).message).toContain('chains more than');
    // The right-hand side counts as well as the left.
    expect(refusal(`1 + (${chain('1', ' + ', CHAIN_LIMIT + 1)})`).message).toContain('chains more than');
  });

  it('takes an expression that is at the limits', () => {
    expect(values(nested('(', ')', NEST_LIMIT), ctx)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(values(nested('abs(', ')', NEST_LIMIT), ctx)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(values(chain('1', ' + ', CHAIN_LIMIT + 1), ctx)).toEqual(Array(6).fill(CHAIN_LIMIT + 1));
    expect(instrumentsIn(chain('1', ' + ', CHAIN_LIMIT + 1), ['TEST'])).toEqual([]);
  });
});
