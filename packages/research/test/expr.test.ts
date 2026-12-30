import {describe, expect, it} from 'vitest';
import {type Bars, Calendar, type Timeframe} from '@latticine/core';
import {indicators} from '@latticine/ta';
import {
  buildFrame,
  CHAIN_LIMIT,
  evaluate,
  type ExprContext,
  ExprError,
  FUNCTIONS,
  instrumentsIn,
  NEST_LIMIT,
  parse,
  Rng,
  rollingSum,
  SIGNAL,
  type Source,
  sourceAt,
  standardError,
} from '../src/index.ts';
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

  it('writes a label that reads back as the expression it names, with brackets where they are needed and nowhere else', () => {
    // An expression, and the label it is shown under. The parser groups sums and products to the
    // left and powers to the right, and takes one comparison at a time.
    const cases: [text: string, label: string][] = [
      ['(H - L) / 2', '(H - L) / 2'],
      ['H - L / 2', 'H - L / 2'],
      ['H - (L - 1)', 'H - (L - 1)'],
      ['(H - L) - 1', 'H - L - 1'],
      ['H / (L * 2)', 'H / (L * 2)'],
      ['(H * L) / 2', 'H * L / 2'],
      ['(H + L) * (H - L)', '(H + L) * (H - L)'],
      ['-(H + L)', '-(H + L)'],
      ['-H + L', '-H + L'],
      ['H * -L', 'H * -L'],
      ['(H + L)[1]', '(H + L)[1]'],
      ['(-H) ^ 2', '(-H) ^ 2'],
      ['-H ^ 2', '-H ^ 2'],
      ['2 ^ (H - L)', '2 ^ (H - L)'],
      ['2 ^ -L', '2 ^ -L'],
      ['(H ^ 2) ^ 2', '(H ^ 2) ^ 2'],
      ['H ^ 2 ^ 2', 'H ^ 2 ^ 2'],
      ['H + L > 9', 'H + L > 9'],
      ['(H > L) == (L > 1)', '(H > L) == (L > 1)'],
      ['H > L and L > 1 or H > 9', 'H > L and L > 1 or H > 9'],
      ['H > L and (L > 1 or H > 9)', 'H > L and (L > 1 or H > 9)'],
      ['(H > 6 or L > 4) and H > 5', '(H > 6 or L > 4) and H > 5'],
      ['not (H > 6 and L > 2)', 'not (H > 6 and L > 2)'],
      ['not H > 6', 'not H > 6'],
      ['(not H > 6) and L > 2', 'not H > 6 and L > 2'],
      ['SMA(2, (H + L) / 2) - (L - 1)', 'SMA(2, (H + L) / 2) - (L - 1)'],
    ];
    for (const [text, label] of cases) {
      expect(evaluate(text, ctx).outputs[0]!.label, text).toBe(label);
      // The label is the same series as what was typed, and is its own label.
      expect(values(label, ctx), text).toEqual(values(text, ctx));
      expect(evaluate(label, ctx).outputs[0]!.label, text).toBe(label);
    }
    // Brackets change what these are, so a label without them named another series.
    expect(values('(H - L) / 2', ctx)).not.toEqual(values('H - L / 2', ctx));
    expect(values('-(H + L)', ctx)).not.toEqual(values('-H + L', ctx));
    expect(values('(H + L)[1]', ctx)).not.toEqual(values('H + L[1]', ctx));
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

  it('refuses the settings of an indicator a rule forbids, at the indicator', () => {
    const refused = (text: string) => {
      try {
        evaluate(text, ctx);
      } catch (error) {
        return [(error as Error).message, error instanceof ExprError ? error.at : 'no place'];
      }
      return 'taken';
    };
    expect(refused('close > AO(40, 34)')).toEqual(["Awesome Oscillator's short (40) must be below its long (34)", 8]);
    expect(refused('MFI(3, oversold = 90)')).toEqual(["Money Flow Index's oversold (90) must be at most its overbought (80)", 0]);
    expect(refused('RSI(14, oversold = 80)')).toEqual(["Relative Strength Index's oversold (80) must be at most its overbought (70)", 0]);
    expect(refused('CCI(20, 50, 60)')).toEqual(["Commodity Channel Index's oversold (60) must be at most its overbought (50)", 0]);
    expect(refused('STOCH(14, 3, 3, 10, 90)')).toEqual(["Stochastic Oscillator's oversold (90) must be at most its overbought (10)", 0]);
    expect(refused('AO(2, 3)')).toBe('taken');
    // A period of 1 gives an RSI nothing to average, so the range starts at 2.
    expect(refused('RSI(1)')).toEqual(["Relative Strength Index's period must be from 2 to 1000", 4]);
    expect(refused('IQR(1)')).toEqual(["Interquartile Range's period must be from 2 to 1000", 4]);
  });

  it('keeps the price scale only when the result is in price units', () => {
    expect(evaluate('if(H > 6, H, L)', ctx).pane).toBe('price');
    expect(evaluate('min(H, L, 3)', ctx).pane).toBe('price');
    expect(evaluate('round(close, 1)', ctx).pane).toBe('price');
    expect(evaluate('abs(L - 4)', ctx).pane).toBe('separate');
    expect(evaluate('sum(H, 3)', ctx).pane).toBe('separate');
    expect(evaluate('if(H > 6, 1, 0)', ctx).outputs[0]!.kind).toBe('number');
    // A regression line is over the price; its slope is not a price and has a pane of its own,
    // whether it is read with the line, by itself or through something else.
    const line = evaluate('LINREG(3)', ctx);
    expect(line.pane).toBe('price');
    expect(line.outputs.map(o => [o.key, o.pane])).toEqual([
      ['prediction', undefined],
      ['slope', 'separate'],
      ['intercept', undefined],
      ['reading', undefined],
    ]);
    expect(evaluate('LINREG(3).prediction', ctx).pane).toBe('price');
    expect(evaluate('LINREG(3).slope', ctx).pane).toBe('separate');
    expect(evaluate('LINREG(3).slope[1]', ctx).pane).toBe('separate');
    expect(evaluate('SMA(2, LINREG(3).slope)', ctx).pane).toBe('separate');
    expect(evaluate('SMA(2, LINREG(3).intercept)', ctx).pane).toBe('price');
    expect(evaluate('max(LINREG(3).slope, 0)', ctx).pane).toBe('separate');
    // The other way: the Elder Ray Index has a pane of its own, and its average is a price.
    const ray = evaluate('ELDER_RAY(3)', ctx);
    expect(ray.pane).toBe('separate');
    expect(ray.outputs.map(o => [o.key, o.pane])).toEqual([
      ['bullPower', undefined],
      ['bearPower', undefined],
      ['average', 'price'],
      ['reading', undefined],
    ]);
    expect(evaluate('ELDER_RAY(3).average', ctx).pane).toBe('price');
    expect(evaluate('ELDER_RAY(3).bullPower', ctx).pane).toBe('separate');
    expect(evaluate('ELDER_RAY(3).reading', ctx).pane).toBe('separate');
    expect(evaluate('SMA(2, ELDER_RAY(3).average)', ctx).pane).toBe('price');
    expect(evaluate('ELDER_RAY(3).average - close', ctx).pane).toBe('separate');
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
    expect(() => evaluate('RSI(0)', ctx)).toThrow('from 2 to 1000');
    expect(() => evaluate('FOO(1)', ctx)).toThrow('unknown function FOO');
    expect(() => evaluate('XAUUSD.close', ctx)).toThrow('unknown name XAUUSD');
    expect(() => evaluate('BBANDS(20, 2).nope', ctx)).toThrow('this has upper, middle, lower');
    try {
      parse('SMA(14,, close)');
    } catch (e) {
      expect((e as {at: number}).at).toBe(7);
    }
  });

  it('takes a name that every object has for no price, no function and no bar field', () => {
    // The tables of names were looked in for anything they had or inherited, so constructor
    // passed for a function and a price, and was answered with "spec.run is not a function".
    for (const name of ['constructor', '__proto__']) {
      expect(() => evaluate(`${name}(close)`, ctx), name).toThrow(`unknown function ${name}`);
    }
    for (const name of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
      expect(() => evaluate(name, ctx), name).toThrow(`unknown name ${name}`);
      expect(() => evaluate(`${name} + 1`, ctx), name).toThrow(`unknown name ${name}`);
      expect(() => evaluate(`H4.${name}`, ctx), name).toThrow(`${name} is not a bar field`);
    }
    // And such a name asks for no work, as any name that is no function.
    expect(() => evaluate('constructor(close, 50000)', ctx)).toThrow('unknown function constructor');
  });
});

it('has no function named like an indicator, which the function would hide', () => {
  const ids = new Set(indicators().map(d => d.id.replace(/-/g, '')));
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

  it('draws a price of another instrument in a pane of its own, with the rest of its indicator', () => {
    // The average of the Elder Ray Index goes over the chart's own price. Gold's average is not on that scale.
    expect(evaluate('ELDER_RAY(13)', ctx).outputs.map(o => o.pane)).toEqual([undefined, undefined, 'price', undefined]);
    expect(evaluate('ELDER_RAY(13).average', ctx).pane).toBe('price');
    expect(evaluate('ELDER_RAY(13, H4).average', ctx).pane).toBe('price');
    expect(evaluate('ELDER_RAY(13, XAUUSD)', ctx).outputs.map(o => o.pane)).toEqual([undefined, undefined, undefined, undefined]);
    expect(evaluate('ELDER_RAY(13, XAUUSD).average', ctx).pane).toBe('separate');
  });

  it('takes an input with the parameters left at their defaults', () => {
    expect(values('ATR(XAUUSD)', ctx)).toEqual(column('XAUUSD.atr_14'));
    expect(evaluate('MACD(XAUUSD)', ctx).outputs[0]!.label).toBe('MACD(12, 26, 9, XAUUSD).macd');
    expect(() => evaluate('MACD(XAUUSD, H4)', ctx)).toThrow('must be a number written out');
  });

  it('labels the fraction of the volatility-normalised MACD with its brackets', () => {
    const text = '(EMA(12) - EMA(26)) / ATR(26) * 100';
    expect(evaluate(text, ctx).outputs[0]!.label).toBe(text);
  });

  it('reads the volatility-normalised MACD as its own fraction written out', () => {
    const line = values('MACD_NORM()', ctx);
    const written = values('(EMA(12) - EMA(26)) / ATR(26) * 100', ctx);
    expect(line.findIndex(v => v !== null)).toBe(25);
    for (let i = 25; i < line.length; i++) expect(line[i], `bar ${i}`).toBeCloseTo(written[i]!, 9);
    const whole = evaluate('MACD_NORM()', ctx);
    expect(whole.outputs.map(o => o.label)).toEqual(['macd', 'signal', 'histogram', 'overbought', 'oversold', 'reading'].map(key => `MACD_NORM(12, 26, 9, 26, 150, -150).${key}`));
    expect(whole.pane).toBe('separate');
    // The two ends are settings, by place or by name, and are kept in order.
    const beyond = values('MACD_NORM(overbought = 50).overbought', ctx);
    expect(beyond).toEqual(line.map(v => (v === null ? null : v > 50 ? 1 : 0)));
    expect(beyond.filter(v => v === 1).length).toBeGreaterThan(0);
    expect(values('MACD_NORM(12, 26, 9, 26, 150, -50).oversold', ctx)).toEqual(line.map(v => (v === null ? null : v < -50 ? 1 : 0)));
    expect(() => evaluate('MACD_NORM(oversold = 200)', ctx)).toThrow("Volatility-Normalised MACD's oversold (200) must be at most its overbought (150)");
  });

  it('reads the previous week and month from the trading days of the chart, and pivots from either', () => {
    const {o, h, l, c, d} = ctx.frame.bars;
    /** The Monday a trading day's week begins on. */
    const monday = (day: number) => {
      const date = new Date(Date.UTC(Math.floor(day / 10000), (Math.floor(day / 100) % 100) - 1, day % 100));
      return date.getTime() - ((date.getUTCDay() + 6) % 7) * 86_400_000;
    };
    /** The open, high, low and close of the span before each bar's, where `key` changes with the span: none in the first two. */
    const before = (key: (day: number) => number) => {
      const spans: {key: number; open: number; high: number; low: number; close: number}[] = [];
      return Array.from(d, (day, i) => {
        const last = spans.at(-1);
        if (last?.key === key(day)) Object.assign(last, {high: Math.max(last.high, h[i]!), low: Math.min(last.low, l[i]!), close: c[i]!});
        else spans.push({key: key(day), open: o[i]!, high: h[i]!, low: l[i]!, close: c[i]!});
        return spans.length > 2 ? spans.at(-2)! : null;
      });
    };
    for (const [name, spans] of [
      ['PREVIOUS_WEEK', before(monday)],
      ['PREVIOUS_MONTH', before(day => Math.floor(day / 100))],
    ] as const) {
      for (const key of ['open', 'high', 'low', 'close'] as const) expect(values(`${name}().${key}`, ctx), `${name}.${key}`).toEqual(spans.map(span => span?.[key] ?? null));
    }
    // The file runs from November 2025 to October 2026: fifty weeks and ten months have a whole one before them.
    expect(new Set(values('PREVIOUS_WEEK().close', ctx)).size).toBeGreaterThan(45);
    expect(new Set(values('PREVIOUS_MONTH().close', ctx)).size).toBeGreaterThan(9);
    expect(evaluate('PREVIOUS_WEEK()', ctx).pane).toBe('price');

    // Pivot points are the day's as they come, and take the week or the month in its place, by place or by name.
    expect(evaluate('PIVOTS()', ctx).outputs[0]!.label).toBe('PIVOTS(classic, day).pivot');
    for (const key of ['pivot', 'r2', 's3', 'cprTop']) expect(values(`PIVOTS(classic).${key}`, ctx), key).toEqual(values(`PIVOTS(classic, day).${key}`, ctx));
    expect(values('PIVOTS(classic, week).pivot', ctx)).toEqual(values('(PREVIOUS_WEEK().high + PREVIOUS_WEEK().low + PREVIOUS_WEEK().close) / 3', ctx));
    expect(values('PIVOTS(woodie, month).pivot', ctx)).toEqual(values('(PREVIOUS_MONTH().high + PREVIOUS_MONTH().low + 2 * PREVIOUS_MONTH().close) / 4', ctx));
    expect(values('PIVOTS(period = week).r1', ctx)).toEqual(values('PIVOTS(classic, week).r1', ctx));
    expect(values('PIVOTS(classic, week).r1', ctx)).not.toEqual(values('PIVOTS(classic, day).r1', ctx));
    expect(() => evaluate('PIVOTS(classic, year)', ctx)).toThrow("Pivot Points's period must be one of day, week, month");
  });

  it('reads the opening range by minutes, and how far the close has broken out of it', () => {
    const {t, h, l, c, d} = ctx.frame.bars;
    /** Counted here: each day's range is its bars that open within the minutes of its first, known from the first bar that opens after them. */
    const byHand = (minutes: number) => {
      const out = {high: [] as (number | null)[], low: [] as (number | null)[], distance: [] as (number | null)[]};
      let start = 0;
      let days = 0;
      for (let i = 0; i < t.length; i++) {
        if (i === 0 || d[i] !== d[i - 1]) {
          start = i;
          days++;
        }
        const end = t[start]! + minutes * 60;
        // The first day of the file is not used.
        const known = days > 1 && t[i]! >= end;
        let high = -Infinity;
        let low = Infinity;
        for (let k = start; k <= i && t[k]! < end; k++) {
          high = Math.max(high, h[k]!);
          low = Math.min(low, l[k]!);
        }
        out.high.push(known ? high : null);
        out.low.push(known ? low : null);
        out.distance.push(known ? (c[i]! > high ? c[i]! - high : c[i]! < low ? c[i]! - low : 0) : null);
      }
      return out;
    };
    for (const minutes of [90, 240]) {
      const hand = byHand(minutes);
      for (const key of ['high', 'low', 'distance'] as const) expect(values(`OPENING_RANGE(2, ${minutes}).${key}`, ctx), `${minutes} ${key}`).toEqual(hand[key]);
      expect(hand.distance.filter(v => v !== null && v > 0).length, `${minutes} above`).toBeGreaterThan(500);
      expect(hand.distance.filter(v => v !== null && v < 0).length, `${minutes} below`).toBeGreaterThan(500);
      expect(hand.distance.filter(v => v === 0).length, `${minutes} inside`).toBeGreaterThan(500);
    }
    // By bars, as it comes, the range is what it was, and the distance is worked from it and the close.
    expect(evaluate('OPENING_RANGE()', ctx).outputs.map(o => o.label)).toEqual(['high', 'low', 'distance'].map(key => `OPENING_RANGE(2, 0).${key}`));
    expect(values('OPENING_RANGE(3)', ctx)).toEqual(values('OPENING_RANGE(3, 0).high', ctx));
    const [high, low] = [values('OPENING_RANGE(3).high', ctx), values('OPENING_RANGE(3).low', ctx)];
    expect(values('OPENING_RANGE(3).distance', ctx)).toEqual(high.map((top, i) => (top === null ? null : c[i]! > top ? c[i]! - top : c[i]! < low[i]! ? c[i]! - low[i]! : 0)));
    expect(values('OPENING_RANGE(minutes = 90).distance', ctx)).toEqual(byHand(90).distance);
    // The range is over the price and the distance in a pane of its own.
    expect(evaluate('OPENING_RANGE(2, 90)', ctx).pane).toBe('price');
    expect(evaluate('OPENING_RANGE(2, 90).distance', ctx).pane).toBe('separate');
    expect(() => evaluate('OPENING_RANGE(2, 1441)', ctx)).toThrow("Opening Range's minutes must be from 0 to 1440");
  });

  it('reads the volume profile of the day so far, and of the day before', () => {
    const {h, l, d} = ctx.frame.bars;
    const [poc, vah, val] = ['poc', 'vah', 'val'].map(key => values(`VOLUME_PROFILE().${key}`, ctx));
    expect(evaluate('VOLUME_PROFILE()', ctx).outputs.map(o => o.label)).toEqual(['poc', 'vah', 'val'].map(key => `VOLUME_PROFILE(24, 70, today).${key}`));
    expect(evaluate('VOLUME_PROFILE()', ctx).pane).toBe('price');
    expect(values('VOLUME_PROFILE()', ctx)).toEqual(poc);
    // The first day of the file is not used. From then on the three are in order, inside the range of
    // the day so far. The day before reads what the day so far read on its last bar, and the day
    // after the first has none. With one row and all of the volume, the three are the middle of the
    // day so far, its high and its low.
    const before = ['poc', 'vah', 'val'].map(key => values(`VOLUME_PROFILE(24, 70, previous).${key}`, ctx));
    const whole = ['poc', 'vah', 'val'].map(key => values(`VOLUME_PROFILE(1, 100).${key}`, ctx));
    const second = d.findIndex(day => day !== d[0]);
    expect(poc!.findIndex(v => v !== null)).toBe(second);
    expect(before[0]!.findIndex(v => v !== null)).toBe(d.findIndex((day, i) => i > second && day !== d[second]));
    const nothing: (number | null)[] = [null, null, null];
    let [top, bottom] = [-Infinity, Infinity];
    let last = nothing;
    let handed = nothing;
    for (let i = second; i < d.length; i++) {
      if (d[i] !== d[i - 1]) {
        [top, bottom] = [-Infinity, Infinity];
        handed = last;
      }
      top = Math.max(top, h[i]!);
      bottom = Math.min(bottom, l[i]!);
      expect(val![i]! >= bottom && val![i]! <= poc![i]! && poc![i]! <= vah![i]! && vah![i]! <= top, `bar ${i}`).toBe(true);
      expect([whole[0]![i], whole[1]![i], whole[2]![i]], `bar ${i}`).toEqual([bottom + (top - bottom) / 2, top, bottom]);
      expect([before[0]![i], before[1]![i], before[2]![i]], `bar ${i}`).toEqual(handed);
      last = [poc![i]!, vah![i]!, val![i]!];
    }
    expect(new Set(poc).size).toBeGreaterThan(1000);
    // A setting is given by place or by name.
    expect(values('VOLUME_PROFILE(session = previous).vah', ctx)).toEqual(before[1]);
    expect(values('VOLUME_PROFILE(1, valueArea = 100).vah', ctx)).toEqual(whole[1]);
    expect(evaluate('VOLUME_PROFILE(session = previous)', ctx).outputs[0]!.label).toBe('VOLUME_PROFILE(24, 70, previous).poc');
    expect(() => evaluate('VOLUME_PROFILE(0)', ctx)).toThrow("Session Volume Profile's rows must be from 1 to 1000");
    expect(() => evaluate('VOLUME_PROFILE(24, 101)', ctx)).toThrow("Session Volume Profile's value area must be from 1 to 100");
    expect(() => evaluate('VOLUME_PROFILE(24, 70, tomorrow)', ctx)).toThrow("Session Volume Profile's session must be one of today, previous");
  });

  it('reads the regression channel as the end of the least squares line, with its standard errors about it', () => {
    const {c, h} = ctx.frame.bars;
    const [middle, upper, lower] = ['middle', 'upper', 'lower'].map(key => values(`LINREG_CHANNEL().${key}`, ctx));
    expect(evaluate('LINREG_CHANNEL()', ctx).outputs.map(o => o.label)).toEqual(['middle', 'upper', 'lower'].map(key => `LINREG_CHANNEL(100, 2).${key}`));
    expect(evaluate('LINREG_CHANNEL()', ctx).pane).toBe('price');
    expect(values('LINREG_CHANNEL()', ctx)).toEqual(middle);
    // The middle is the line of LINREG at the newest bar, which is 99 bars on from its intercept.
    expect(values('LINREG(100).intercept + LINREG(100).slope * 99', ctx)).toEqual(middle);
    // The width is that many standard errors of the closes on the number of the bar, as stdErr counts them.
    const places = Array.from({length: 100}, (_place, i) => i);
    const high = values('LINREG_CHANNEL(20, 1, high).upper', ctx);
    const line = values('LINREG(20, high).intercept + LINREG(20, high).slope * 19', ctx);
    for (let i = 0; i < c.length; i++) {
      if (i < 99) {
        expect([middle![i], upper![i], lower![i]], `bar ${i}`).toEqual([null, null, null]);
        continue;
      }
      const error = standardError(c.slice(i - 99, i + 1), places);
      expect(upper![i]! - middle![i]!, `bar ${i}`).toBeCloseTo(2 * error, 10);
      expect(middle![i]! - lower![i]!, `bar ${i}`).toBeCloseTo(2 * error, 10);
      expect(error, `bar ${i}`).toBeGreaterThan(0);
      // It reads any series: the highs here, over 20 bars, at one standard error.
      const tops = h.slice(i - 19, i + 1);
      expect(high[i]! - line[i]!, `bar ${i}`).toBeCloseTo(standardError(tops, places.slice(0, 20)), 10);
    }
    // A setting is given by place or by name.
    expect(values('LINREG_CHANNEL(width = 1, period = 20, input = high).upper', ctx)).toEqual(high);
    expect(() => evaluate('LINREG_CHANNEL(2)', ctx)).toThrow("Linear Regression Channel's period must be from 3 to 1000");
    expect(() => evaluate('LINREG_CHANNEL(100, 0)', ctx)).toThrow("Linear Regression Channel's width must be from 0.1 to 10");
    expect(() => evaluate('LINREG_CHANNEL().reading', ctx)).toThrow('this has middle, upper, lower');
  });

  it('reads the Hurst exponent of the closes, or of any series that does not pass through nought', () => {
    const got = evaluate('HURST()', ctx);
    expect(got.outputs.map(o => [o.label, o.kind])).toEqual([['HURST(128)', 'number']]);
    expect(got.pane).toBe('separate');
    const values128 = values('HURST()', ctx);
    // 128 changes need 129 closes. On the sample hours it stays between 0.3 and 0.75, about 0.55.
    expect(values128.findIndex(v => v !== null)).toBe(128);
    const known = values128.slice(128) as number[];
    expect(known.every(v => v > 0.3 && v < 0.75)).toBe(true);
    const mean = known.reduce((a, b) => a + b, 0) / known.length;
    expect(mean).toBeGreaterThan(0.53);
    expect(mean).toBeLessThan(0.57);
    // A shorter period moves further, and it reads any series.
    const short = values('HURST(32, high)', ctx).slice(32) as number[];
    expect(Math.max(...short) - Math.min(...short)).toBeGreaterThan(Math.max(...known) - Math.min(...known));
    expect(values('HURST(period = 32, input = high)', ctx).slice(32)).toEqual(short);
    // The changes are in the log of each value over the one before, so a series that passes
    // through nought, as the change in the close does, has no value.
    expect(values('HURST(32, close - close[1])', ctx).every(v => v === null)).toBe(true);
    expect(() => evaluate('HURST(31)', ctx)).toThrow("Hurst Exponent's period must be from 32 to 1024");
    expect(() => evaluate('HURST(1025)', ctx)).toThrow("Hurst Exponent's period must be from 32 to 1024");
    expect(() => evaluate('HURST().reading', ctx)).toThrow();
  });

  it('reads the Kalman level over the price, and its slope in a pane of its own', () => {
    const {c, h} = ctx.frame.bars;
    const got = evaluate('KALMAN()', ctx);
    expect(got.pane).toBe('price');
    expect(got.outputs.map(o => [o.key, o.kind, o.pane])).toEqual([
      ['level', 'number', undefined],
      ['slope', 'number', 'separate'],
      ['reading', 'reading', undefined],
    ]);
    expect(got.outputs[0]!.label).toBe('KALMAN(0.01, 0.001).level');
    expect(evaluate('KALMAN().slope', ctx).pane).toBe('separate');
    const [level, slope, reading] = ['level', 'slope', 'reading'].map(key => values(`KALMAN().${key}`, ctx));
    expect(values('KALMAN()', ctx)).toEqual(level);
    // It begins at the first close with a slope of 0, and has a value on every bar.
    expect([level![0], slope![0], reading![0]]).toEqual([c[0], 0, 0]);
    expect(level!.every(v => v !== null)).toBe(true);
    // A level is the one before it moved on by its slope, and then by a share of the surprise:
    // once the gains have settled, 0.2373 of it to the level and 0.0276 to the slope.
    for (let i = 100; i < c.length; i++) {
      const surprise = c[i]! - (level![i - 1]! + slope![i - 1]!);
      expect(level![i]! - (level![i - 1]! + slope![i - 1]!), `the level at ${i}`).toBeCloseTo(0.237293 * surprise, 8);
      expect(slope![i]! - slope![i - 1]!, `the slope at ${i}`).toBeCloseTo(0.027617 * surprise, 8);
      expect(reading![i], `the reading at ${i}`).toBe(Math.sign(slope![i]!));
    }
    // It reads any series, and a setting is given by place or by name.
    const high = values('KALMAN(1, 0, high)', ctx);
    expect(high[0]).toBe(h[0]);
    expect(high[1]).toBeCloseTo((h[0]! + h[1]!) / 2, 12);
    expect(values('KALMAN(slopeNoise = 0, levelNoise = 1, input = high).level', ctx)).toEqual(high);
    expect(values('KALMAN(1, 0, high).slope', ctx).every(v => v === 0)).toBe(true);
    expect(() => evaluate('KALMAN(-0.01)', ctx)).toThrow("Kalman Filter's level noise must be from 0 to 100");
    expect(() => evaluate('KALMAN(0.01, 101)', ctx)).toThrow("Kalman Filter's slope noise must be from 0 to 100");
    expect(() => evaluate('KALMAN().gain', ctx)).toThrow('this has level, slope, reading');
  });

  it('reads the ATR percentile as a count over the ATR of the chart', () => {
    const rank = values('ATR_PERCENTILE(14, 50)', ctx);
    const range = values('ATR(14)', ctx);
    expect(rank.findIndex(v => v !== null)).toBe(63);
    for (const i of [63, 64, 500, 2000, rank.length - 1]) {
      const before = range.slice(i - 50, i) as number[];
      expect(rank[i], `bar ${i}`).toBe((100 * before.filter(v => v < range[i]!).length) / 50);
    }
    expect(evaluate('ATR_PERCENTILE()', ctx).outputs.map(o => o.label)).toEqual(['', '.high', '.low'].map(key => `ATR_PERCENTILE(14, 100, 80, 20)${key}`));
    expect(evaluate('ATR_PERCENTILE()', ctx).pane).toBe('separate');
    // The two levels are settings, by place or by name, and are kept in order.
    const high = values('ATR_PERCENTILE(14, 50, 90, 10).high', ctx);
    expect(high).toEqual(rank.map(v => (v === null ? null : v > 90 ? 1 : 0)));
    expect(high.filter(v => v === 1).length).toBeGreaterThan(0);
    expect(values('ATR_PERCENTILE(14, 50, low = 10).low', ctx)).toEqual(rank.map(v => (v === null ? null : v < 10 ? 1 : 0)));
    expect(() => evaluate('ATR_PERCENTILE(low = 90)', ctx)).toThrow("ATR Percentile's low (90) must be at most its high (80)");
  });

  it('takes the anchor of a VWAP by its name, and a moment in quotes on the clock of the exchange', () => {
    const {t, h, l, c, d} = ctx.frame.bars;
    const typical = (i: number) => (h[i]! + l[i]! + c[i]!) / 3;
    // 5 March 2026 at 09:30 in New York is 14:30 UTC, and the first hour to open at or after it opens at 15:00.
    const text = "ANCHORED_VWAP(time, '2026-03-05 09:30')";
    const anchored = evaluate(text, ctx);
    expect(anchored.pane).toBe('price');
    expect(anchored.outputs.map(o => o.key)).toEqual(['value', 'upper1', 'lower1', 'upper2', 'lower2']);
    const label = "ANCHORED_VWAP(time, '2026-03-05 09:30', 20, 1, 2)";
    expect(anchored.outputs.map(o => o.label)).toEqual([label, `${label}.upper1`, `${label}.lower1`, `${label}.upper2`, `${label}.lower2`]);
    const line = values(text, ctx);
    const first = t.findIndex(at => at >= utc(2026, 3, 5, 14, 30));
    expect(t[first]).toBe(utc(2026, 3, 5, 15, 0));
    expect(line.slice(0, first).every(v => v === null)).toBe(true);
    expect(line.slice(first).every(v => v !== null)).toBe(true);
    // Alone in it, the first bar is at its own typical price, and so are its bands.
    expect(line[first]).toBeCloseTo(typical(first), 12);
    expect(values(text, ctx, 1)[first]).toBeCloseTo(typical(first), 12);
    expect(values(text, ctx, 4)[first]).toBeCloseTo(typical(first), 12);
    // What it is shown as is taken back in, and so is the moment by its name.
    expect(values(label, ctx)).toEqual(line);
    expect(values("ANCHORED_VWAP(time = '2026-03-05 09:30', anchor = TIME)", ctx)).toEqual(line);
    expect(values(`${label}.upper2`, ctx)).toEqual(values(text, ctx, 3));

    // With the session it is the session VWAP, which is how it comes.
    expect(values('ANCHORED_VWAP(session)', ctx)).toEqual(values('SESSION_VWAP()', ctx));
    expect(values('ANCHORED_VWAP()', ctx)).toEqual(values('SESSION_VWAP()', ctx));
    expect(evaluate('ANCHORED_VWAP()', ctx).outputs[0]!.label).toBe("ANCHORED_VWAP(session, '2026-01-01 00:00', 20, 1, 2)");
    // The session VWAP has the same bands, which come at a width of 0: none.
    expect(evaluate('SESSION_VWAP()', ctx).outputs.map(o => o.label)).toEqual(['', '.upper1', '.lower1', '.upper2', '.lower2'].map(key => `SESSION_VWAP(0, 0)${key}`));
    expect(evaluate('SESSION_VWAP()', ctx).pane).toBe('price');
    expect(values('SESSION_VWAP().upper1', ctx).every(v => v === null)).toBe(true);
    for (const key of ['upper1', 'lower1', 'upper2', 'lower2']) expect(values(`SESSION_VWAP(1, 2).${key}`, ctx), key).toEqual(values(`ANCHORED_VWAP().${key}`, ctx));
    expect(values('SESSION_VWAP(band2 = 2).lower2', ctx)).toEqual(values('ANCHORED_VWAP().lower2', ctx));
    expect(values('SESSION_VWAP(1, 2).upper2', ctx).filter(v => v !== null).length).toBeGreaterThan(6000);

    // The week of the exchange: the trading day of Monday 9 March opens on the Sunday evening
    // in New York, the first Sunday of summer time, which is 21:00 UTC.
    const weekly = values('ANCHORED_VWAP(week)', ctx);
    const monday = d.indexOf(20260309);
    expect(t[monday]).toBe(utc(2026, 3, 8, 21, 0));
    expect(weekly[monday]).toBeCloseTo(typical(monday), 12);
    expect(weekly[monday - 1]).not.toBeCloseTo(typical(monday - 1), 6);
    // It does not begin again with the Tuesday.
    const tuesday = d.indexOf(20260310);
    expect(weekly[tuesday]).not.toBeCloseTo(typical(tuesday), 6);
    expect(values('ANCHORED_VWAP(session)', ctx)[tuesday]).toBeCloseTo(typical(tuesday), 12);

    // An extreme, with the bars it looks back over given by name; and another instrument or a longer timeframe after the settings.
    expect(evaluate('ANCHORED_VWAP(highest, bars = 30)', ctx).outputs[0]!.label).toBe("ANCHORED_VWAP(highest, '2026-01-01 00:00', 30, 1, 2)");
    expect(evaluate('ANCHORED_VWAP(week, XAUUSD)', ctx).outputs[0]!.label).toBe("ANCHORED_VWAP(week, '2026-01-01 00:00', 20, 1, 2, XAUUSD)");
    expect(evaluate('ANCHORED_VWAP(week, XAUUSD)', ctx).pane).toBe('separate');

    expect(() => evaluate('ANCHORED_VWAP(year)', ctx)).toThrow("Anchored VWAP's anchor must be one of time, session, week, month, highest, lowest");
    expect(() => evaluate('ANCHORED_VWAP(time, 20260305)', ctx)).toThrow("Anchored VWAP's time must be a date and time in quotes, such as '2026-01-01 00:00'");
    expect(() => evaluate("ANCHORED_VWAP(time, '2026-03-08 02:30')", ctx)).toThrow("Anchored VWAP's time: 2026-03-08 02:30 is not on the clock of America/New_York, which goes forward over it");
    expect(() => evaluate('ANCHORED_VWAP(highest, bars = 0)', ctx)).toThrow("Anchored VWAP's bars must be from 1 to 1000");
  });

  it('reads RSI, CCI and Stochastic written before their levels were settings, at the levels they had', () => {
    for (const [short, full, moved] of [
      ['RSI(14)', 'RSI(14, 70, 30)', 'RSI(14, 60, 40)'],
      ['CCI(20)', 'CCI(20, 100, -100)', 'CCI(20, 50, -50)'],
      ['STOCH(14, 3, 3)', 'STOCH(14, 3, 3, 80, 20)', 'STOCH(14, 3, 3, 60, 40)'],
    ] as const) {
      const [was, now, other] = [short, full, moved].map(text => evaluate(text, ctx));
      expect(was!.outputs.map(o => o.label), short).toEqual(now!.outputs.map(o => o.label));
      expect(was!.outputs[0]!.label.startsWith(full), `${short} is labelled ${was!.outputs[0]!.label}`).toBe(true);
      const columns = (r: typeof was) => r!.outputs.map(o => Array.from(o.values, v => (Number.isNaN(v) ? null : v)));
      expect(columns(was), short).toEqual(columns(now));
      // The levels move the reading, the last output, and no line.
      expect(columns(other).slice(0, -1), moved).toEqual(columns(was).slice(0, -1));
      expect(columns(other).at(-1), moved).not.toEqual(columns(was).at(-1));
    }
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
    expect(values('RSI(14, H4)', ctx)).toEqual(column('H4.rsi_14_70_30'));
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
      'resid(close, XAUUSD.close, 40) / stdErr(close, XAUUSD.close, 40) + alpha(pctChange(close), pctChange(XAUUSD.close), 30)',
      'orthoBeta(log(close), log(XAUUSD.close), 60)',
      'concord(close, SMA(20), 50)',
      'quadrant(pctChange(close), pctChange(XAUUSD.close), 45)',
      'xiCorrel(pctChange(XAUUSD.close), pctChange(close), 40)',
      'ewCorrel(pctChange(close), pctChange(XAUUSD.close), 30) + ewCovar(close, XAUUSD.close, 10)',
      'partialAutoCorrel(pctChange(XAUUSD.close), 50, 3)',
      'CHOP(14, 55, 45).choppy',
      'CHOP(14, 55, 45).trending',
      'SQUEEZE().fired',
      'ELDER_RAY(13).average',
      'ICHIMOKU(9, 26, 52, 26).cloudA',
      'ICHIMOKU(9, 26, 52, 26).cloudB',
      'ICHIMOKU(9, 26, 52, 26).lagging',
      'ICHIMOKU(9, 26, 52, 10).reading',
      'close > ICHIMOKU().cloudA and close > ICHIMOKU().cloudB',
      'ANCHORED_VWAP(session).upper2',
      "ANCHORED_VWAP(time, '2026-03-05 09:30').lower1",
      'ANCHORED_VWAP(week)',
      'ANCHORED_VWAP(month).lower2',
      'ANCHORED_VWAP(highest, bars = 30).upper1',
      'ANCHORED_VWAP(lowest, bars = 30)',
      'ANCHORED_VWAP(week, XAUUSD).upper1',
      "ANCHORED_VWAP(time, '2026-03-05 09:30', H4).upper2",
      'MACD_NORM().macd + MACD_NORM().signal + MACD_NORM().histogram + MACD_NORM().reading',
      'MACD_NORM(12, 26, 9, 26, 50, -50).overbought + MACD_NORM(12, 26, 9, 26, 50, -50).oversold',
      'ATR_PERCENTILE(14, 50) + ATR_PERCENTILE(14, 50, 60, 40).high + ATR_PERCENTILE(14, 50, 60, 40).low',
      'SESSION_VWAP(1, 2) + SESSION_VWAP(1, 2).upper1 + SESSION_VWAP(1, 2).lower2',
      'PREVIOUS_WEEK().high - PREVIOUS_WEEK().low + PREVIOUS_MONTH().open - PREVIOUS_MONTH().close',
      'PIVOTS(classic, week).r1 - PIVOTS(camarilla, month).s2 + PIVOTS(woodie, week).cprTop',
      'OPENING_RANGE(2, 90).high - OPENING_RANGE(2, 90).low + OPENING_RANGE(2, 90).distance',
      'OPENING_RANGE(3).distance',
      'VOLUME_PROFILE() + VOLUME_PROFILE().vah + VOLUME_PROFILE().val',
      'VOLUME_PROFILE(12, 50, previous).vah - VOLUME_PROFILE(12, 50, previous).val',
      'LINREG_CHANNEL() + LINREG_CHANNEL().upper + LINREG_CHANNEL().lower',
      'LINREG_CHANNEL(20, 1.5, high).upper - LINREG_CHANNEL(20, 1.5, low).lower',
      'HURST()',
      'HURST(32, high) - HURST(64)',
      'KALMAN() + KALMAN().slope + KALMAN().reading',
      'KALMAN(0.1, 0.01, high).slope',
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

describe('sum and count, carried from bar to bar', () => {
  /** Each window added afresh, as sum once did it: the reference the carried form is held to. */
  const afresh = (x: ArrayLike<number>, size: number, term: (v: number) => number = v => v): number[] =>
    Array.from({length: x.length}, (_, i) => {
      if (i < size - 1) return NaN;
      let total = 0;
      for (let j = i - size + 1; j <= i; j++) {
        if (Number.isNaN(x[j]!)) return NaN;
        total += term(x[j]!);
      }
      return total;
    });
  const same = (got: ArrayLike<number>, want: number[]) => Array.from(got).every((v, i) => Object.is(v, want[i]));

  it('gives the sum of every window exactly, for whole numbers with gaps', () => {
    const rng = Rng.fromSeed(11);
    const x = Float64Array.from({length: 3000}, () => (rng.below(12) === 0 ? NaN : rng.below(2001) - 1000));
    expect(x.filter(Number.isNaN).length).toBeGreaterThan(150);
    expect(afresh(x, 7).filter(v => !Number.isNaN(v)).length).toBeGreaterThan(1000);
    for (const size of [1, 2, 7, 50, 400]) expect(same(rollingSum(x, size), afresh(x, size)), `period ${size}`).toBe(true);
  });

  it('stays within rounding of a fresh sum for prices, however long it is carried', () => {
    const rng = Rng.fromSeed(12);
    let price = 2000;
    const prices = Float64Array.from({length: 1_000_000}, () => (price += rng.normal() * 0.37));
    for (const gap of [9, 7000, 7001, 31_000, 59_990]) prices[gap] = NaN;
    // A million bars for the short periods, the last gap 940,000 bars back; 60,000 for the long ones.
    for (const [size, x] of [[3, prices], [20, prices], [250, prices.subarray(0, 60_000)], [5000, prices.subarray(0, 60_000)]] as const) {
      const got = rollingSum(x, size);
      const want = afresh(x, size);
      let worst = 0;
      let known = 0;
      for (let i = 0; i < x.length; i++) {
        if (Number.isNaN(want[i]!)) {
          if (!Number.isNaN(got[i]!)) throw new Error(`bar ${i}, period ${size}: ${got[i]} where the window is empty`);
          continue;
        }
        known++;
        worst = Math.max(worst, Math.abs(got[i]! - want[i]!) / Math.abs(want[i]!));
      }
      expect(known, `period ${size}`).toBeGreaterThan(x.length / 2);
      // A fresh sum of this many prices is itself only good to about this.
      expect(worst, `period ${size}`).toBeLessThanOrEqual(1e-13);
    }
  });

  it('does not lose small values that shared a window with a huge one', () => {
    // Taking 2^60 back out of a plain running total leaves 1 here, where the three ones sum to 3.
    expect(Array.from(rollingSum(Float64Array.of(2 ** 60, 1, 1, 1, 1), 3))).toEqual([NaN, NaN, 2 ** 60, 3, 3]);
    expect(Array.from(rollingSum(Float64Array.of(0.1, 1e17, -1e17, 0.2, 0.3, 0.4), 2)).slice(3)).toEqual([0.2 - 1e17, 0.5, 0.7]);
  });

  it('gives what a fresh sum gives for an infinite value, and for a total too large to hold', () => {
    const odd = Float64Array.of(1, Infinity, 2, 3, 4, -Infinity, Infinity, 5, 6, 7, Infinity, Infinity, 8, 9, 10);
    for (const size of [1, 2, 3, 5]) expect(same(rollingSum(odd, size), afresh(odd, size)), `period ${size}`).toBe(true);
    expect(Array.from(rollingSum(odd, 3)).slice(2, 10)).toEqual([Infinity, Infinity, 9, -Infinity, NaN, NaN, Infinity, 18]);
    // Values that are finite and a total that is not: infinite while they share a window, and right again after.
    expect(Array.from(rollingSum(Float64Array.of(1e308, 1e308, 1, 2, 3), 2))).toEqual([NaN, Infinity, 1e308, 3, 5]);
    expect(Array.from(rollingSum(Float64Array.of(-1e308, -1e308, 8, 9), 2))).toEqual([NaN, -Infinity, -1e308, 17]);
    expect(Array.from(rollingSum(Float64Array.of(1e308, 1e308, -1e308, -1e308, 4, 5, 6, 7), 4)).slice(3)).toEqual([Infinity, -1e308, -Infinity, -1e308, 22]);
  });

  // Random hourly bars; a low below zero marks a bar the expressions below make unknown.
  const rng = Rng.fromSeed(13);
  const highs = Array.from({length: 600}, () => 1 + rng.below(9));
  const lows = highs.map(() => (rng.below(15) === 0 ? -1 : 0));
  const ctx = context(hours(highs, lows));
  const x = highs.map((h, i) => (lows[i]! < 0 ? NaN : h));
  const numbers = (text: string) => evaluate(text, ctx).outputs[0]!.values;

  it('is what sum(x, period) gives, a window holding an unknown value staying empty', () => {
    expect(new Set(highs).size).toBe(9);
    expect(afresh(x, 24).filter(Number.isNaN).length).toBeGreaterThan(100);
    expect(afresh(x, 24).filter(v => !Number.isNaN(v)).length).toBeGreaterThan(50);
    for (const size of [1, 3, 24, 100]) expect(same(numbers(`sum(if(L >= 0, H, sqrt(-1)), ${size})`), afresh(x, size)), `period ${size}`).toBe(true);
  });

  it('is what count(condition, period) gives', () => {
    const hit = (v: number) => (v > 5 ? 1 : 0);
    for (const size of [1, 3, 24, 100]) expect(same(numbers(`count(if(L >= 0, H > 5, sqrt(-1)), ${size})`), afresh(x, size, hit)), `period ${size}`).toBe(true);
    // Anything but zero counts as true, an infinite value included.
    expect(values('count(if(H > 8, exp(1000), H - 5), 2)', context(hours([5, 9, 5, 5, 7, 9], [1, 1, 1, 1, 1, 1])))).toEqual([null, 1, 1, 0, 1, 2]);
  });

  it('costs the same whatever the period: a 30,000-bar window over 60,000 bars in a few milliseconds', () => {
    // Adding each window afresh, each of these is nine hundred million additions and takes seconds.
    const long = context(hours(Array.from({length: 60_000}, (_, i) => 5 + (i % 7)), Array(60_000).fill(1)));
    const started = performance.now();
    const total = evaluate('sum(H, 30000)', long).outputs[0]!.values;
    const hits = evaluate('count(H > 8, 30000)', long).outputs[0]!.values;
    // An infinite value in every window is no dearer: it is counted, not added.
    const endless = evaluate('sum(if(H > 10, exp(1000), H), 30000)', long).outputs[0]!.values;
    expect(performance.now() - started).toBeLessThan(1000);
    expect(endless[29_998]).toBeNaN();
    expect(endless.subarray(29_999).every(v => v === Infinity)).toBe(true);
    expect(total[59_999]).toBe(afresh(Array.from({length: 30_000}, (_, i) => 5 + ((i + 30_000) % 7)), 30_000)[29_999]);
    expect(hits[59_999]).toBe(Array.from({length: 30_000}, (_, i) => (i + 30_000) % 7).filter(v => v > 3).length);

    // A total once too large to hold costs its own window and no more: the windows after it are carried again.
    const huge = Float64Array.from({length: 120_000}, (_, i) => (i < 2 ? 1e308 : 5 + (i % 7)));
    const startedHuge = performance.now();
    const after = rollingSum(huge, 60_000);
    expect(performance.now() - startedHuge).toBeLessThan(300);
    expect(Array.from(after.subarray(59_998, 60_001))).toEqual([NaN, Infinity, 1e308]);
    expect(after[119_999]).toBe(afresh(Array.from({length: 60_000}, (_, i) => 5 + ((i + 60_000) % 7)), 60_000)[59_999]);
  });
});
