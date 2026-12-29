import {describe, expect, it} from 'vitest';
import {afterLast, legendBar} from '../src/legend.ts';

// The legend of a chart reads the bar under the pointer. The pointer index once outlived the
// bars it was an index into, and a time that was not there was formatted: a RangeError, which
// took the page with it.

describe('the bar the legend of a chart reads', () => {
  const bars = {name: 'these'};
  const other = {name: 'those'};

  it('is the bar under the pointer', () => {
    expect(legendBar({of: bars, i: 3}, bars, 10)).toBe(3);
    expect(legendBar({of: bars, i: 0}, bars, 10)).toBe(0);
  });

  it('is the latest bar when the pointer is not on the chart', () => {
    expect(legendBar(null, bars, 10)).toBe(9);
  });

  it('is the latest bar when the pointer was last over other bars', () => {
    // Bar 400 of a long series, then a shorter series arrives.
    expect(legendBar({of: other, i: 400}, bars, 10)).toBe(9);
    expect(legendBar({of: other, i: 3}, bars, 10)).toBe(9);
  });

  it('is held to the bars there are', () => {
    expect(legendBar({of: bars, i: 400}, bars, 10)).toBe(9);
    expect(legendBar({of: bars, i: -1}, bars, 10)).toBe(0);
  });

  it('is none when there are no bars', () => {
    expect(legendBar(null, bars, 0)).toBeNull();
    expect(legendBar({of: bars, i: 0}, bars, 0)).toBeNull();
  });
});

// A chart with a line drawn ahead of its bars has empty places after the last bar, and the legend
// reads the lines there as well.

describe('the legend of a chart with room after its last bar', () => {
  const bars = {name: 'these'};
  const other = {name: 'those'};

  it('reads a place after the last bar when the pointer is over it', () => {
    // Ten bars, and five places after them.
    expect(legendBar({of: bars, i: 12}, bars, 10, 5)).toBe(12);
    expect(legendBar({of: bars, i: 400}, bars, 10, 5)).toBe(14);
    expect(legendBar({of: bars, i: 3}, bars, 10, 5)).toBe(3);
  });

  it('reads the latest bar, not the last place, when the pointer is not on the chart', () => {
    expect(legendBar(null, bars, 10, 5)).toBe(9);
    expect(legendBar({of: other, i: 12}, bars, 10, 5)).toBe(9);
    expect(legendBar(null, bars, 0, 5)).toBeNull();
  });

  it('says how far after the last bar a place is, where there is no time to write', () => {
    expect(afterLast(10, 10)).toBe('1 bar after the last');
    expect(afterLast(12, 10)).toBe('3 bars after the last');
  });
});
