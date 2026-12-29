import {describe, expect, it} from 'vitest';
import type {SeriesOutput} from '../src/api.ts';
import {bandsOf, byPane, drawnAt, levelsOf, levelText, paneNumber, placed, roomAhead, shiftOf, spanWith} from '../src/panes.ts';

const line = (key: string, pane?: 'price' | 'separate'): SeriesOutput => ({key, label: `LINREG(14).${key}`, kind: 'number', values: [1, 2, 3], ...(pane ? {pane} : {})});
const reading: SeriesOutput = {key: 'reading', label: 'Reading', kind: 'reading', values: [1, 0, -1]};

describe('the panes one chart item is drawn in', () => {
  it('leaves an item whose lines belong together as it is', () => {
    const over = {uid: 'a', title: 'BBANDS(20, 2)', pane: 'price' as const, outputs: [line('upper'), line('middle'), line('lower')]};
    expect(byPane(over)).toEqual([over]);
    const below = {uid: 'b', title: 'RSI(14)', pane: 'separate' as const, outputs: [line('value'), reading]};
    expect(byPane(below)).toEqual([below]);
    // A price read by itself out of an indicator with a pane of its own is an item over the price already.
    const picked = {uid: 'c', title: 'ELDER_RAY(13).average', pane: 'price' as const, outputs: [line('average', 'price')]};
    expect(byPane(picked)).toEqual([picked]);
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

  it('takes a price out of a pane of its own, to draw it over the bars', () => {
    const levels = [{value: 0, label: 'Zero'}];
    const item = {uid: 'a', title: 'ELDER_RAY(13)', pane: 'separate' as const, outputs: [line('bullPower'), line('bearPower'), line('average', 'price'), reading], levels};
    expect(byPane(item)).toEqual([
      // The levels are lines across the pane of its own, and stay there.
      {uid: 'a', title: 'ELDER_RAY(13)', pane: 'separate', outputs: [line('bullPower'), line('bearPower'), reading], levels},
      {uid: 'a', title: 'ELDER_RAY(13)', pane: 'price', outputs: [line('average', 'price')]},
    ]);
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

describe('the levels of an indicator in its pane', () => {
  const mfi = {
    params: [
      {key: 'period', label: 'Period', type: 'integer', default: 14},
      {key: 'overbought', label: 'Overbought', type: 'number', default: 80},
      {key: 'oversold', label: 'Oversold', type: 'number', default: 20},
    ],
    levels: [{value: '$overbought', label: 'Overbought'}, {value: '$oversold', label: 'Oversold'}, {value: 50}],
  };

  it('are at the settings of the item, so a level follows its field', () => {
    expect(levelsOf(mfi, {period: 14, overbought: 90, oversold: 10})).toEqual([{value: 90, label: 'Overbought'}, {value: 10, label: 'Oversold'}, {value: 50}]);
  });

  it('are at the default of a setting the item does not hold', () => {
    expect(levelsOf(mfi, {period: 14})).toEqual([{value: 80, label: 'Overbought'}, {value: 20, label: 'Oversold'}, {value: 50}]);
  });

  it('are none for an indicator that declares none, and none at what is not a number', () => {
    expect(levelsOf({params: mfi.params}, {period: 14})).toEqual([]);
    expect(levelsOf(mfi, {overbought: 'high', oversold: 20})).toEqual([{value: 20, label: 'Oversold'}, {value: 50}]);
  });

  it('are held by the scale of the pane, wherever its lines are', () => {
    const levels = [{value: 70}, {value: 30}];
    expect(spanWith(levels, 40, 60)).toEqual([30, 70]);
    expect(spanWith(levels, 10, 95)).toEqual([10, 95]);
    expect(spanWith(levels, 45, 95)).toEqual([30, 95]);
    // No line in view: the levels alone.
    expect(spanWith(levels, null, null)).toEqual([30, 70]);
    expect(spanWith([], 40, 60)).toEqual([40, 60]);
    expect(spanWith([], null, null)).toEqual([null, null]);
  });

  it('are named beside their line, with the value', () => {
    expect(levelText({value: 70, label: 'Overbought'})).toBe('Overbought 70');
    expect(levelText({value: -0.2})).toBe('-0.2');
  });
});

describe('the shading between two lines of an indicator', () => {
  const fills = [{between: ['upper', 'lower'] as [string, string]}];

  it('lies between the series of the two lines, counted from the first series of the item', () => {
    // Over the price the time, the high and the low come first, so the first line of the first item is series 3.
    expect(bandsOf(fills, ['upper', 'middle', 'lower'], 3)).toEqual([[3, 5]]);
    expect(bandsOf(fills, ['upper', 'middle', 'lower'], 6)).toEqual([[6, 8]]);
    expect(bandsOf([{between: ['lower', 'upper']}], ['upper', 'middle', 'lower'], 1)).toEqual([[3, 1]]);
  });

  it('is two shadings for a fill in two tones: its first tone from the first line down to the second, its second the other way round', () => {
    const toned = [{between: ['spanA', 'spanB'] as [string, string], tones: ['up', 'down'] as ['up', 'down']}];
    expect(bandsOf(toned, ['base', 'spanA', 'spanB'], 3)).toEqual([
      [4, 5, 'up'],
      [5, 4, 'down'],
    ]);
    expect(bandsOf([{between: ['spanA', 'spanB'], tones: ['down', 'up']}], ['spanA', 'spanB'], 1)).toEqual([
      [1, 2, 'down'],
      [2, 1, 'up'],
    ]);
    // A fill with no tones is one shading, in the colour of its item, as it was.
    expect(bandsOf([...fills, ...toned], ['upper', 'lower', 'spanA', 'spanB'], 1)).toEqual([
      [1, 2],
      [3, 4, 'up'],
      [4, 3, 'down'],
    ]);
    expect(bandsOf(toned, ['spanA', 'base'], 3)).toEqual([]);
  });

  it('is left out where either line is not drawn in the pane, and where there is none to draw', () => {
    expect(bandsOf(fills, ['upper', 'middle'], 3)).toEqual([]);
    expect(bandsOf(fills, ['middle', 'lower'], 3)).toEqual([]);
    expect(bandsOf(undefined, ['upper', 'lower'], 3)).toEqual([]);
    expect(bandsOf([], ['upper', 'lower'], 3)).toEqual([]);
  });

  it('goes with the lines of an item into each pane the item is drawn in', () => {
    const item = {uid: 'a', title: 'X(5)', pane: 'price' as const, outputs: [line('upper'), line('lower'), line('fast', 'separate'), line('slow', 'separate')], fills};
    const [over, below] = byPane(item);
    expect(over!.fills).toEqual(fills);
    expect(below!.fills).toEqual(fills);
    // An item that has none is given none.
    expect(byPane({...item, fills: undefined}).map(p => 'fills' in p && p.fills !== undefined)).toEqual([false, false]);
    // The same the other way, for prices taken out of a pane of its own.
    const [own, price] = byPane({uid: 'b', title: 'Y(5)', pane: 'separate' as const, outputs: [line('fast'), line('slow'), line('upper', 'price'), line('lower', 'price')], fills});
    expect([own!.pane, price!.pane]).toEqual(['separate', 'price']);
    expect(own!.fills).toEqual(fills);
    expect(price!.fills).toEqual(fills);
  });
});

describe('a line drawn ahead of its bar, or behind it', () => {
  const values = [1, 2, null, 4, 5];

  const cloud = {
    params: [
      {key: 'period', default: 9},
      {key: 'displacement', default: 26},
    ],
    outputs: [{key: 'base'}, {key: 'span', ahead: '$displacement'}, {key: 'lagging', behind: '$displacement'}, {key: 'fixed', ahead: 3}],
  };

  it('is drawn as many bars to the right as its indicator says, at the settings of its item, or to the left', () => {
    expect(shiftOf(cloud, 'span', {period: 9, displacement: 10})).toBe(10);
    expect(shiftOf(cloud, 'lagging', {period: 9, displacement: 10})).toBe(-10);
    expect(shiftOf(cloud, 'fixed', {displacement: 10})).toBe(3);
    // A line that says neither is at its own bar, and so is one the indicator does not list.
    expect(shiftOf(cloud, 'base', {displacement: 10})).toBe(0);
    expect(shiftOf(cloud, 'nope', {displacement: 10})).toBe(0);
    // An item saved before the setting was there is at the default of the setting.
    expect(shiftOf(cloud, 'span', {period: 9})).toBe(26);
    expect(shiftOf(cloud, 'lagging', {period: 9})).toBe(-26);
    // What is not a whole number of bars moves nothing.
    expect(shiftOf(cloud, 'span', {displacement: 2.5})).toBe(0);
    expect(shiftOf(cloud, 'span', {displacement: 'far'})).toBe(0);
  });

  it('draws at each place the value of the bar that many places back', () => {
    // Two ahead: the value of the first bar is at the third place, and the last value is two places after the last bar.
    expect(placed(values, 2, 7)).toEqual([null, null, 1, 2, null, 4, 5]);
    // Two behind: the first two values are off the chart, and the last two bars have none drawn at them yet.
    expect(placed(values, -2, 5)).toEqual([null, 4, 5, null, null]);
    expect(placed(values, 0, 5)).toEqual(values);
    // A line at its own bar has nothing in the room after the last bar.
    expect(placed(values, 0, 7)).toEqual([1, 2, null, 4, 5, null, null]);
    expect(drawnAt(values, 2, 6)).toBe(5);
    expect(drawnAt(values, 2, 1)).toBeNull();
    expect(drawnAt(values, 2, 7)).toBeNull();
    expect(drawnAt(values, -2, 1)).toBe(4);
    expect(drawnAt(values, -2, 0)).toBeNull();
    expect(drawnAt(values, -2, 4)).toBeNull();
  });

  it('gives a chart as many empty places after its last bar as its furthest line ahead', () => {
    const item = (...shifts: (number | undefined)[]) => ({outputs: shifts.map(shift => (shift === undefined ? {} : {shift}))});
    expect(roomAhead([])).toBe(0);
    expect(roomAhead([item(undefined, -26)])).toBe(0);
    expect(roomAhead([item(26, 26, -26), item(9), item(undefined)])).toBe(26);
  });
});
