import {describe, expect, it} from 'vitest';
import {buildFrame, type PositionSpec} from '../src/index.ts';
import {sample} from './fixtures.ts';

describe('signal stubs', () => {
  it('puts an indicator reading in a frame column a signal source can name', () => {
    const frame = buildFrame(sample('AUDUSD-H1-2025-11-to-2026-10'), {timeframe: 'H1', indicators: [{id: 'ma-streak'}], session: []});
    const reading = frame.columns.get('ma-streak_20_14.reading')!.values;
    const seen = new Set(Array.from(reading, v => (Number.isNaN(v) ? 'NaN' : String(v))));
    expect([...seen].sort()).toEqual(['-1', '0', '1', 'NaN']);
  });

  it('can state the three kinds of rule asked for', () => {
    // Types only for now; this checks the shape can say each of them.
    const spec = {
      sources: [
        {id: 'trend', column: 'ma-streak_20_14.reading'},
        {id: 'momentum', column: 'rsi_14.reading'},
        {id: 'stretch', column: 'zscore_20.reading', votes: {bullish: 'short', bearish: 'long', sideways: 'hold'}},
      ],
      rules: [
        {sources: ['trend', 'momentum'], vote: 'short', atLeast: 1, then: 'flat'}, // flat if these two vote short
        {vote: 'long', atLeast: 1}, // all agree
        {vote: 'long', atLeast: 0.75}, // 75% vote long
      ],
      otherwise: 'hold',
    } satisfies PositionSpec;
    expect(spec.rules).toHaveLength(3);
  });
});
