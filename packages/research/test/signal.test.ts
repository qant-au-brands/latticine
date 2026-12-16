import {describe, expect, it} from 'vitest';
import {buildFrame, evaluate, type PositionSpec} from '../src/index.ts';
import {sample} from './fixtures.ts';

describe('signal stubs', () => {
  it('puts an indicator reading in a frame column a signal source can name', () => {
    const frame = buildFrame(sample('AUDUSD-H1-2025-11-to-2026-10'), {timeframe: 'H1', indicators: [{id: 'streak', params: {bars: 3}}], session: []});
    const reading = frame.columns.get('streak_3.reading')!.values;
    const seen = new Set(Array.from(reading, v => (Number.isNaN(v) ? 'NaN' : String(v))));
    expect([...seen].sort()).toEqual(['-1', '0', '1', 'NaN']);
  });

  it('can state the kinds of rule asked for, with sources that evaluate', () => {
    // The rules are types only for now; this checks the shape can say each of them.
    const spec = {
      sources: [
        {id: 'trend', expr: 'streak(14, SMA(20)).reading'},
        {id: 'momentum', expr: 'RSI(14).reading'},
        {id: 'stretch', expr: 'RSI(2).reading', votes: {bullish: 'short', bearish: 'long', sideways: 'hold'}},
        {id: 'cross', expr: 'signal(long = crossesAbove(close, SMA(50)), short = crossesBelow(close, SMA(50)))'},
      ],
      exits: [{sources: ['trend', 'momentum'], vote: 'short', atLeast: 1, then: 'flat'}], // flat if these two vote short
      rules: [
        {vote: 'long', atLeast: 1}, // all agree
        {vote: 'long', atLeast: 0.75}, // 75% vote long
      ],
      otherwise: 'hold',
    } satisfies PositionSpec;
    const source = sample('AUDUSD-H1-2025-11-to-2026-10');
    const ctx = {frame: buildFrame(source, {timeframe: 'H1'}), source};
    expect(spec.sources.map(s => evaluate(s.expr, ctx).outputs[0]!.kind)).toEqual(['reading', 'reading', 'reading', 'signal']);
  });
});
