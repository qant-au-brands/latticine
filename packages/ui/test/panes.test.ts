import {describe, expect, it} from 'vitest';
import type {SeriesOutput} from '../src/api.ts';
import {byPane, paneNumber} from '../src/panes.ts';

const line = (key: string, pane?: 'separate'): SeriesOutput => ({key, label: `LINREG(14).${key}`, kind: 'number', values: [1, 2, 3], ...(pane ? {pane} : {})});
const reading: SeriesOutput = {key: 'reading', label: 'Reading', kind: 'reading', values: [1, 0, -1]};

describe('the panes one chart item is drawn in', () => {
  it('leaves an item whose lines belong together as it is', () => {
    const over = {uid: 'a', title: 'BBANDS(20, 2)', pane: 'price' as const, outputs: [line('upper'), line('middle'), line('lower')]};
    expect(byPane(over)).toEqual([over]);
    const below = {uid: 'b', title: 'RSI(14)', pane: 'separate' as const, outputs: [line('value'), reading]};
    expect(byPane(below)).toEqual([below]);
  });

  it('takes an output that is not a price out of the price pane, into a pane named after it', () => {
    const item = {uid: 'a', title: 'LINREG(14)', pane: 'price' as const, outputs: [line('prediction'), line('slope', 'separate'), line('intercept'), reading]};
    expect(byPane(item)).toEqual([
      {uid: 'a', title: 'LINREG(14)', pane: 'price', outputs: [line('prediction'), line('intercept'), reading]},
      {uid: 'a', title: 'LINREG(14).slope', pane: 'separate', outputs: [line('slope', 'separate')]},
    ]);
  });

  it('keeps several such outputs together, under the item\'s own name', () => {
    const item = {uid: 'a', title: 'X(5)', pane: 'price' as const, outputs: [line('level'), line('slope', 'separate'), line('angle', 'separate')]};
    expect(byPane(item)).toEqual([
      {uid: 'a', title: 'X(5)', pane: 'price', outputs: [line('level')]},
      {uid: 'a', title: 'X(5)', pane: 'separate', outputs: [line('slope', 'separate'), line('angle', 'separate')]},
    ]);
  });

  it('does not split an item that already has a pane of its own', () => {
    const item = {uid: 'a', title: 'LINREG(14).slope', pane: 'separate' as const, outputs: [line('slope', 'separate')]};
    expect(byPane(item)).toEqual([item]);
  });
});

describe('a value of a pane below, in the legend', () => {
  it('keeps four decimals, and one for a large value', () => {
    expect(paneNumber(55.12346)).toBe('55.1235');
    expect(paneNumber(-0.0042)).toBe('-0.0042');
    expect(paneNumber(0)).toBe('0.0000');
    expect(paneNumber(12345.678)).toBe('12345.7');
  });

  it('shows three figures of a value four decimals would show as nothing', () => {
    // The slope of a regression line over a currency pair is a few hundred-thousandths a bar.
    expect(paneNumber(0.0000312)).toBe('0.0000312');
    expect(paneNumber(-0.00009876)).toBe('-0.0000988');
    expect(paneNumber(0.00099)).toBe('0.000990');
  });
});
