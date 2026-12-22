import {describe, expect, it} from 'vitest';
import {chartArea, linesFor, NO_ERRORS, put, sideNotes} from '../src/chartRequests.ts';

// A chart makes four requests: its bars, the lines of its indicators, the shading of its path
// and the list of indicators. One failure was kept for all four and shown in place of the
// chart, so a failed shading request hid a chart that had loaded.

const failed = {bars: null, lines: 'the indicators stopped', shading: 'the shorter bars could not be read', list: 'the indicator files could not be read'};

describe('where the chart is drawn', () => {
  const loaded = {importing: false, errors: NO_ERRORS, loaded: true, bars: 3};

  it('stands the chart when its bars are in', () => {
    expect(chartArea(loaded)).toBe('chart');
  });

  it('stands the chart whatever became of the lines, the shading and the list', () => {
    expect(chartArea({...loaded, errors: failed})).toBe('chart');
  });

  it('gives the place of the chart to a failure of the bars alone', () => {
    expect(chartArea({...loaded, errors: {...NO_ERRORS, bars: 'no such file'}})).toBe('error');
    expect(chartArea({...loaded, loaded: false, errors: {...NO_ERRORS, bars: 'no such file'}})).toBe('error');
  });

  it('says the bars are being read until they are in', () => {
    expect(chartArea({...loaded, loaded: false, bars: 0})).toBe('loading');
    expect(chartArea({...loaded, loaded: false, bars: 0, errors: failed})).toBe('loading');
  });

  it('says a file with no bars has none', () => {
    expect(chartArea({...loaded, bars: 0})).toBe('empty');
  });

  it('says a file is still being imported before anything else', () => {
    expect(chartArea({...loaded, importing: true})).toBe('importing');
    expect(chartArea({importing: true, errors: {...NO_ERRORS, bars: 'no such file'}, loaded: false, bars: 0})).toBe('importing');
  });
});

describe('what is said beside the chart', () => {
  const wanted = {lines: true, shading: true};

  it('is nothing when every request worked', () => {
    expect(sideNotes(NO_ERRORS, wanted)).toEqual([]);
  });

  it('names each request that failed, with the reason it gave', () => {
    const notes = sideNotes(failed, wanted);
    expect(notes).toHaveLength(3);
    expect(notes.find(n => n.includes('list of indicators'))).toContain('the indicator files could not be read');
    expect(notes.find(n => n.includes('indicators could not be worked out'))).toContain('the indicators stopped');
    expect(notes.find(n => n.includes('shading'))).toContain('the shorter bars could not be read');
  });

  it('leaves out the failure of something that is no longer wanted', () => {
    expect(sideNotes(failed, {lines: true, shading: false}).some(n => n.includes('shading'))).toBe(false);
    expect(sideNotes(failed, {lines: false, shading: true}).some(n => n.includes('worked out'))).toBe(false);
    // The list is wanted for as long as the window is there.
    expect(sideNotes(failed, {lines: false, shading: false})).toHaveLength(1);
  });

  it('says nothing of the bars, whose failure stands where the chart would be', () => {
    expect(sideNotes({...NO_ERRORS, bars: 'no such file'}, wanted)).toEqual([]);
  });
});

describe('the failure kept for each request', () => {
  it('is set and cleared without touching the others', () => {
    const one = put('shading', 'the shorter bars could not be read')(NO_ERRORS);
    expect(one).toEqual({...NO_ERRORS, shading: 'the shorter bars could not be read'});
    const two = put('lines', 'the indicators stopped')(one);
    expect(two).toEqual({...NO_ERRORS, shading: 'the shorter bars could not be read', lines: 'the indicators stopped'});
    expect(put('shading', null)(two)).toEqual({...NO_ERRORS, lines: 'the indicators stopped'});
  });

  it('is the same object when nothing changes, so the window is not drawn again', () => {
    expect(put('lines', null)(NO_ERRORS)).toBe(NO_ERRORS);
    const one = put('lines', 'x')(NO_ERRORS);
    expect(put('lines', 'x')(one)).toBe(one);
  });
});

describe('the lines in hand', () => {
  const h1 = {name: 'H1 bars'};
  const d1 = {name: 'D1 bars'};
  const none: string[] = [];

  it('are those of the bars they were worked out for', () => {
    expect(linesFor({of: h1, items: ['sma']}, h1, none)).toEqual(['sma']);
  });

  it('are none over other bars, or before any bars', () => {
    expect(linesFor({of: h1, items: ['sma']}, d1, none)).toBe(none);
    expect(linesFor({of: null, items: ['sma']}, null, none)).toBe(none);
    expect(linesFor({of: null, items: ['sma']}, d1, none)).toBe(none);
  });
});
