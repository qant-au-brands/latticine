import {describe, expect, it} from 'vitest';
import {tabKey, takesPlace} from '../src/tabKeys.ts';

// The keys of the tab strip, as the tabs pattern has them: the arrows move along the strip and
// round its ends, Home and End go to the ends, and Delete closes the tab in focus. Enter and
// Space open it, which a button does by itself.

describe('a key pressed on a tab', () => {
  it('moves to the next tab with Right, and round to the first from the last', () => {
    expect(tabKey('ArrowRight', 0, 3)).toEqual({focus: 1});
    expect(tabKey('ArrowRight', 1, 3)).toEqual({focus: 2});
    expect(tabKey('ArrowRight', 2, 3)).toEqual({focus: 0});
  });

  it('moves to the tab before with Left, and round to the last from the first', () => {
    expect(tabKey('ArrowLeft', 2, 3)).toEqual({focus: 1});
    expect(tabKey('ArrowLeft', 1, 3)).toEqual({focus: 0});
    expect(tabKey('ArrowLeft', 0, 3)).toEqual({focus: 2});
  });

  it('goes to the ends with Home and End', () => {
    expect(tabKey('Home', 2, 3)).toEqual({focus: 0});
    expect(tabKey('End', 0, 3)).toEqual({focus: 2});
  });

  it('stays on the only tab', () => {
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) expect(tabKey(key, 0, 1)).toEqual({focus: 0});
  });

  it('closes the tab in focus with Delete', () => {
    expect(tabKey('Delete', 1, 3)).toEqual({close: 1});
  });

  it('is left alone when it is any other key', () => {
    for (const key of ['Enter', ' ', 'Tab', 'a', 'ArrowDown', 'ArrowUp', 'Backspace', 'Escape']) expect(tabKey(key, 1, 3)).toBeNull();
  });
});

describe('the tab that takes the place of a closed one', () => {
  it('is the one that followed it', () => {
    expect(takesPlace(0, 2)).toBe(0);
    expect(takesPlace(1, 2)).toBe(1);
  });

  it('is the last, when the last was closed', () => {
    expect(takesPlace(2, 2)).toBe(1);
  });

  it('is none, when no tab is left', () => {
    expect(takesPlace(0, 0)).toBeNull();
  });
});
