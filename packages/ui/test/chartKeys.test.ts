import {describe, expect, it} from 'vitest';
import {chartKey, type ChartState, clampView, keptView, latestView} from '../src/chartKeys.ts';

// Picking a bar, panning and zooming a chart were pointer only. What each key does is worked out
// here, apart from the chart, which a test page cannot draw.

/** A chart of a thousand bars showing bars 100 to 200, with Path off. */
const plain: ChartState = {min: 100, max: 200, n: 1000, picked: null, canPick: false};
/** The same with Path on and no bar picked. */
const path: ChartState = {...plain, canPick: true};
const key = (k: string, state: ChartState = plain) => chartKey({key: k}, state);
const near = (got: unknown, min: number, max: number) => {
  const view = (got as {view: {min: number; max: number}}).view;
  expect(view.min).toBeCloseTo(min, 6);
  expect(view.max).toBeCloseTo(max, 6);
};

describe('a view of a chart', () => {
  it('is left alone when it is inside the bars', () => {
    expect(clampView(100, 200, 1000)).toEqual({min: 100, max: 200});
  });

  it('is never narrower than ten bars', () => {
    expect(clampView(100, 104, 1000)).toEqual({min: 100, max: 110});
  });

  it('is never wider than all the bars and a margin', () => {
    const view = clampView(-5000, 5000, 1000);
    expect(view.max - view.min).toBe(1020);
  });

  it('has no more than half of itself off either end of the bars', () => {
    expect(clampView(-500, -400, 1000)).toEqual({min: -50.5, max: 49.5});
    expect(clampView(5000, 5100, 1000)).toEqual({min: 949.5, max: 1049.5});
  });
});

describe('a key pressed on a chart', () => {
  it('pans a tenth of the view with Right and Left', () => {
    expect(key('ArrowRight')).toEqual({view: {min: 110, max: 210}});
    expect(key('ArrowLeft')).toEqual({view: {min: 90, max: 190}});
  });

  it('pans at least one bar, however few are shown', () => {
    expect(key('ArrowRight', {...plain, min: 100, max: 104})).toEqual({view: {min: 101, max: 111}});
    expect(key('ArrowLeft', {...plain, min: 100, max: 110})).toEqual({view: {min: 99, max: 109}});
  });

  it('stops at the ends of the bars', () => {
    expect(key('ArrowRight', {...plain, min: 945, max: 1045})).toEqual({view: {min: 949.5, max: 1049.5}});
    expect(key('ArrowLeft', {...plain, min: -48, max: 52})).toEqual({view: {min: -50.5, max: 49.5}});
  });

  it('zooms in about the middle of the view with + or =, and out with - or _', () => {
    near(key('+'), 150 - 50 / 1.15, 150 + 50 / 1.15);
    near(key('='), 150 - 50 / 1.15, 150 + 50 / 1.15);
    near(key('-'), 92.5, 207.5);
    near(key('_'), 92.5, 207.5);
  });

  it('does not move a view that is as far in or as far out as it goes', () => {
    expect(key('+', {...plain, min: 100, max: 110})).toEqual({view: {min: 100, max: 110}});
    expect(key('-', {...plain, min: -10, max: 1010})).toEqual({view: {min: -10, max: 1010}});
  });

  it('goes to the first bars with Home and the latest with End, as wide as the view was', () => {
    expect(key('Home')).toEqual({view: {min: -0.5, max: 99.5}});
    // The latest bars, with the same margin after the last one as a chart opens with.
    expect(key('End')).toEqual({view: {min: 902.5, max: 1002.5}});
  });

  it('picks the bar in the middle of the view with Enter, when Path is on', () => {
    expect(key('Enter', path)).toEqual({pick: 150});
    expect(key('Enter', {...path, min: 100.2, max: 201})).toEqual({pick: 151});
    // Path off: there is nothing to pick a bar for.
    expect(key('Enter')).toBeNull();
  });

  it('picks a bar that is there, when the middle of the view is off the end of the bars', () => {
    expect(key('Enter', {...path, n: 5, min: -30, max: 10})).toEqual({pick: 0});
    expect(key('Enter', {...path, n: 5, min: 0, max: 40})).toEqual({pick: 4});
  });

  it('moves the picked bar with Right and Left, in place of the view', () => {
    const picked = {...path, picked: 150};
    expect(key('ArrowRight', picked)).toEqual({pick: 151});
    expect(key('ArrowLeft', picked)).toEqual({pick: 149});
  });

  it('pans as ever with Path off, whatever bar was picked before', () => {
    expect(key('ArrowRight', {...plain, picked: 150})).toEqual({view: {min: 110, max: 210}});
    expect(key('Escape', {...plain, picked: 150})).toBeNull();
  });

  it('keeps the picked bar inside the bars', () => {
    expect(key('ArrowRight', {...path, picked: 999})).toEqual({pick: 999});
    expect(key('ArrowLeft', {...path, picked: 0})).toEqual({pick: 0});
  });

  it('lets the picked bar go with Escape, and leaves it where it is with Enter', () => {
    const picked = {...path, picked: 150};
    expect(key('Escape', picked)).toEqual({pick: null});
    expect(key('Enter', picked)).toBeNull();
    // With no bar picked, Escape is not the chart's.
    expect(key('Escape', path)).toBeNull();
    expect(key('Escape')).toBeNull();
  });

  it('still pans and zooms with a bar picked: only Right and Left change', () => {
    const picked = {...path, picked: 150};
    expect(key('Home', picked)).toEqual({view: {min: -0.5, max: 99.5}});
    expect(key('End', picked)).toEqual({view: {min: 902.5, max: 1002.5}});
    near(key('-', picked), 92.5, 207.5);
  });

  it('is left to the browser with Alt, Ctrl or the command key held, as its own zoom is', () => {
    for (const k of ['+', '=', '-', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', 'Escape']) {
      expect(chartKey({key: k, metaKey: true}, {...path, picked: 150})).toBeNull();
      expect(chartKey({key: k, ctrlKey: true}, {...path, picked: 150})).toBeNull();
      expect(chartKey({key: k, altKey: true}, {...path, picked: 150})).toBeNull();
    }
  });

  it('is no key of the chart when it is any other key', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'Tab', ' ', 'a', 'PageDown', 'Delete']) expect(key(k, {...path, picked: 150})).toBeNull();
  });

  it('does nothing on a chart with no bars', () => {
    for (const k of ['ArrowRight', '+', 'Home', 'Enter']) expect(key(k, {...path, n: 0})).toBeNull();
  });
});

// A line drawn ahead of its bar runs past the last bar, in empty places the view can reach.

describe('a chart with room after its last bar', () => {
  /** A thousand bars, and 26 empty places after them. */
  const ahead: ChartState = {...plain, ahead: 26};

  it('goes to the end of the room with End, and no further with Right', () => {
    expect(key('End', ahead)).toEqual({view: {min: 928.5, max: 1028.5}});
    expect(key('ArrowRight', {...ahead, min: 975.5, max: 1075.5})).toEqual({view: {min: 975.5, max: 1075.5}});
    expect(key('ArrowRight', {...plain, min: 949.5, max: 1049.5})).toEqual({view: {min: 949.5, max: 1049.5}});
    expect(key('Home', ahead)).toEqual({view: {min: -0.5, max: 99.5}});
  });

  it('zooms out to all the bars, the room and a margin', () => {
    expect(key('-', {...ahead, min: -10, max: 1036})).toEqual({view: {min: -10, max: 1036}});
    // Without the room it would stop at the bars and a margin: -10 to 1010.
    near(key('-', {...ahead, min: 0, max: 1000}), -23, 1023);
    near(key('-', {...plain, min: 0, max: 1000}), -10, 1010);
  });

  it('picks no place after the last bar', () => {
    const picking: ChartState = {...ahead, canPick: true};
    expect(key('Enter', {...picking, min: 980, max: 1060})).toEqual({pick: 999});
    expect(key('ArrowRight', {...picking, picked: 999})).toEqual({pick: 999});
  });

  it('is the chart it was with no such line', () => {
    for (const k of ['End', 'Home', 'ArrowRight', '-', '+']) expect(key(k, {...plain, ahead: 0})).toEqual(key(k));
  });
});

describe('the view a chart opens with, and comes back to', () => {
  it('is the latest bars, with a margin after the last', () => {
    expect(latestView(1000, 150)).toEqual({min: 849.5, max: 1002.5});
    // Fewer bars than it shows: all of them.
    expect(latestView(40, 150)).toEqual({min: -0.5, max: 42.5});
  });

  it('ends after the room of a line drawn ahead of the bars, with the room counted in', () => {
    expect(latestView(1000 + 26, 150)).toEqual({min: 875.5, max: 1028.5});
  });
});

describe('a view kept while the lines of a chart change', () => {
  it('moves with the room after the last bar when it reached the last bar', () => {
    // The latest hundred bars of a thousand. A line drawn 26 bars ahead is added, set to 10, then taken away.
    expect(keptView({min: 902.5, max: 1002.5}, 1000, 0, 26)).toEqual({min: 928.5, max: 1028.5});
    expect(keptView({min: 928.5, max: 1028.5}, 1000, 26, 10)).toEqual({min: 912.5, max: 1012.5});
    expect(keptView({min: 912.5, max: 1012.5}, 1000, 10, 0)).toEqual({min: 902.5, max: 1002.5});
    // The last bar is at 999, and ends at 999.5.
    expect(keptView({min: 899.5, max: 999.5}, 1000, 0, 26)).toEqual({min: 925.5, max: 1025.5});
  });

  it('stays where it is further back, and when the room is the same', () => {
    expect(keptView({min: 100, max: 200}, 1000, 0, 26)).toEqual({min: 100, max: 200});
    expect(keptView({min: 899, max: 999}, 1000, 0, 26)).toEqual({min: 899, max: 999});
    expect(keptView({min: 902.5, max: 1002.5}, 1000, 26, 26)).toEqual({min: 902.5, max: 1002.5});
  });
});
