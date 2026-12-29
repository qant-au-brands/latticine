import {describe, expect, it} from 'vitest';
import {type Bars, Calendar} from '@latticine/core';
import {buildFrame, checkLookAhead, evaluate, type ExprContext, type Source, sourceAt} from '../src/index.ts';
import {sample, utc} from './fixtures.ts';

// The perfect equity curve is the one indicator allowed to look ahead, by one bar, in its
// position. These tests pin that down from both sides: it does look ahead, and by no more.

const UTC = new Calendar({id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00', weekdays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']});

function closes(values: number[]): Source {
  const bars: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  values.forEach((c, i) => {
    bars.t.push(utc(2026, 3, 2, 0) + i * 3600);
    for (const k of ['o', 'h', 'l', 'c'] as const) bars[k].push(c);
    bars.v.push(1);
  });
  return {symbol: 'TEST', bars, timeframe: 'H1', calendar: UTC};
}

const show = (v: Float64Array) => Array.from(v, x => (Number.isNaN(x) ? null : x));

describe('the perfect equity curve in expressions', () => {
  const source = closes([3, 8, 1, 9, 4, 4, 7, 2]);
  const ctx: ExprContext = {frame: buildFrame(source, {timeframe: 'H1'}), source};

  it('gives the equity first, and the position as a signal', () => {
    const result = evaluate('PERFECT_EQUITY()', ctx);
    expect(result.outputs.map(o => [o.label, o.kind])).toEqual([
      ['PERFECT_EQUITY().equity', 'number'],
      ['PERFECT_EQUITY().position', 'signal'],
    ]);
    expect(show(result.outputs[0]!.values)).toEqual([0, 5, 12, 20, 25, 25, 28, 33]);
    expect(show(result.outputs[1]!.values)).toEqual([1, -1, 1, -1, 0, 1, -1, null]);
  });

  it('looks one value ahead on a series too, skipping the bars where it has none', () => {
    // SMA(2): -, 5.5, 4.5, 5, 6.5, 4, 5.5, 4.5.
    expect(show(evaluate('PERFECT_EQUITY(SMA(2)).position', ctx).outputs[0]!.values)).toEqual([null, -1, 1, 1, -1, 1, -1, null]);
    expect(show(evaluate('PERFECT_EQUITY(SMA(2))', ctx).outputs[0]!.values)).toEqual([null, 0, 1, 1.5, 3, 5.5, 7, 8]);
  });

  it('feeds the correlation functions like any other series', () => {
    const r = show(evaluate('correl(close, PERFECT_EQUITY(), 4)', ctx).outputs[0]!.values);
    expect(r.slice(0, 3)).toEqual([null, null, null]);
    // Worked out here from the two series, four values at a time.
    const close = [3, 8, 1, 9, 4, 4, 7, 2];
    const equity = [0, 5, 12, 20, 25, 25, 28, 33];
    const pearson = (a: number[], b: number[]) => {
      const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
      const [ma, mb] = [mean(a), mean(b)];
      const sum = (f: (k: number) => number) => a.reduce((s, _, k) => s + f(k), 0);
      return sum(k => (a[k]! - ma) * (b[k]! - mb)) / Math.sqrt(sum(k => (a[k]! - ma) ** 2) * sum(k => (b[k]! - mb) ** 2));
    };
    for (let i = 3; i < close.length; i++) expect(r[i]).toBeCloseTo(pearson(close.slice(i - 3, i + 1), equity.slice(i - 3, i + 1)), 12);
    expect(r[3]).toBeCloseTo(0.37475, 5);
  });
});

describe('the perfect equity curve against the look-ahead check', () => {
  const aud = sample('AUDUSD-H1-2025-11-to-2026-10');
  const cuts = [utc(2026, 3, 6, 22, 0), utc(2026, 3, 9, 14, 30), utc(2026, 7, 15, 3, 0)];

  it('fails it in the position, on the last closed bar only, and passes it in the equity', () => {
    const differences = checkLookAhead(aud, {timeframe: 'H1', indicators: [{id: 'perfect-equity'}]}, cuts);
    expect(differences.length).toBe(cuts.length);
    for (const d of differences) {
      expect(d.column).toBe('perfect-equity.position');
      expect(Number.isNaN(d.atCut)).toBe(true);
      // The bar is the last one that had closed by the cut: its position needs the bar after it.
      const index = aud.bars.t.indexOf(d.bar);
      expect(aud.bars.t[index]! + 3600).toBeLessThanOrEqual(d.cut);
      expect(aud.bars.t[index + 1]! + 3600).toBeGreaterThan(d.cut);
    }
  });

  it('gives an expression the same one-bar look-ahead and no more', () => {
    const full = evaluate('PERFECT_EQUITY().position', {frame: buildFrame(aud, {timeframe: 'H1'}), source: aud}).outputs[0]!.values;
    for (const cut of cuts) {
      const part = sourceAt(aud, cut);
      const got = evaluate('PERFECT_EQUITY().position', {frame: buildFrame(part, {timeframe: 'H1'}), source: part}).outputs[0]!.values;
      const last = got.length - 1;
      for (let i = 0; i < last; i++) expect(got[i], `bar ${i}`).toBe(full[i]);
      expect(got[last]).toBeNaN();
      expect(full[last]).not.toBeNaN();
    }
  });
});

describe('a value that looks ahead is marked, wherever it goes', () => {
  const source = closes([3, 8, 1, 9, 4, 4, 7, 2]);
  const ctx: ExprContext = {frame: buildFrame(source, {timeframe: 'H1'}), source};
  const POSITION = 'PERFECT_EQUITY().position';
  /** For each output, what it read that looks ahead; and what the expression read, with its place in the text. */
  const marks = (text: string, on = ctx) => {
    const result = evaluate(text, on);
    return {outputs: result.outputs.map(o => o.looksAhead ?? null), read: result.looksAhead};
  };

  it('marks the position of the curve and not its equity', () => {
    expect(marks('PERFECT_EQUITY()')).toEqual({outputs: [null, [POSITION]], read: [{name: POSITION, at: 0}]});
    expect(marks('PERFECT_EQUITY().equity')).toEqual({outputs: [null], read: []});
    // With no field named, the first output is read: the equity.
    expect(marks('close > PERFECT_EQUITY()')).toEqual({outputs: [null], read: []});
    expect(marks('correl(close, PERFECT_EQUITY(), 4)')).toEqual({outputs: [null], read: []});
    expect(marks('close > SMA(2) and close[1] < 5')).toEqual({outputs: [null], read: []});
  });

  it('keeps the mark on everything built from the position', () => {
    for (const text of [
      'PERFECT_EQUITY().position',
      'PERFECT_EQUITY().position[1]',
      '-PERFECT_EQUITY().position',
      'PERFECT_EQUITY().position > 0',
      'close > 5 and PERFECT_EQUITY().position > 0',
      'not (close > 5 or PERFECT_EQUITY().position[2] > 0)',
      'if(close > 5, PERFECT_EQUITY().position, 0)',
      'if(PERFECT_EQUITY().position > 0, close, open)',
      'correl(close, PERFECT_EQUITY().position, 4)',
      'alpha(close, PERFECT_EQUITY().position, 4)',
      'resid(PERFECT_EQUITY().position, close, 4)',
      'stdErr(close, PERFECT_EQUITY().position, 4)',
      'orthoBeta(close, PERFECT_EQUITY().position, 4)',
      'concord(close, PERFECT_EQUITY().position, 4)',
      'quadrant(close, PERFECT_EQUITY().position, 4)',
      'xiCorrel(PERFECT_EQUITY().position, close, 4)',
      'ewCorrel(close, PERFECT_EQUITY().position, 3)',
      'ewCovar(PERFECT_EQUITY().position, close, 3)',
      'partialAutoCorrel(PERFECT_EQUITY().position, 6, 2)',
      'max(close, PERFECT_EQUITY().position)',
      'abs(sum(PERFECT_EQUITY().position, 3)) + 1',
      'SMA(2, PERFECT_EQUITY().position)',
      'RSI(2, SMA(2, PERFECT_EQUITY().position)).reading',
      'signal(long = PERFECT_EQUITY().position > 0)',
      'signal(long = close > 5, flat = PERFECT_EQUITY().position < 0)',
    ]) {
      const found = marks(text);
      expect(found.outputs, text).toEqual(found.outputs.map(() => [POSITION]));
      expect(found.read, text).toEqual([{name: POSITION, at: text.indexOf('PERFECT')}]);
    }
  });

  it('names each value that looks ahead once, at the first place it is read', () => {
    const text = 'PERFECT_EQUITY().position > 0 and PERFECT_EQUITY(SMA(2)).position > 0 and PERFECT_EQUITY().position[1] > 0';
    expect(marks(text)).toEqual({
      outputs: [[POSITION, 'PERFECT_EQUITY(SMA(2)).position']],
      read: [
        {name: POSITION, at: 0},
        {name: 'PERFECT_EQUITY(SMA(2)).position', at: 34},
      ],
    });
  });

  it('marks a frame column built from it, at any timeframe and from any instrument', () => {
    const other = {...source, symbol: 'OTHER'};
    const frame = buildFrame(source, {
      timeframe: 'H1',
      indicators: [{id: 'perfect-equity'}, {id: 'rsi', params: {period: 2}}],
      higher: [{timeframe: 'H4', indicators: [{id: 'perfect-equity'}]}],
      references: [{source: other, indicators: [{id: 'perfect-equity'}]}],
    });
    expect([...frame.columns.values()].filter(c => c.lookAhead).map(c => c.name)).toEqual(['perfect-equity.position', 'H4.perfect-equity.position', 'OTHER.perfect-equity.position']);
    const on: ExprContext = {frame, source};
    expect(marks("'perfect-equity.position' > 0", on)).toEqual({outputs: [['perfect-equity.position']], read: [{name: 'perfect-equity.position', at: 0}]});
    expect(marks("close > 5 and SMA(2, 'H4.perfect-equity.position') > 0", on).read).toEqual([{name: 'H4.perfect-equity.position', at: 21}]);
    expect(marks("'perfect-equity.equity' > 'rsi_2_70_30'", on)).toEqual({outputs: [null], read: []});
  });
});
