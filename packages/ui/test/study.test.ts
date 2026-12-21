import {describe, expect, it} from 'vitest';
import type {EventDoc} from '../src/model.ts';
import {eventRequest, readLine} from '../src/study.ts';

const doc: EventDoc = {kind: 'event', uid: 'u', datasets: ['GENSEC-S1', 'GENBAR-M1'], timeframe: 'M5', condition: 'close > close[1]', horizons: [1, 5], simulations: 999, seed: 1};

describe('the request of an event study', () => {
  it('carries the dates of the tab as UTC seconds, both days whole', () => {
    expect(eventRequest({...doc, from: 20240501, to: 20240531}, [1, 5, 20])).toEqual({
      datasets: ['GENSEC-S1', 'GENBAR-M1'],
      timeframe: 'M5',
      condition: 'close > close[1]',
      horizons: [1, 5, 20],
      simulations: 999,
      seed: 1,
      from: Date.UTC(2024, 4, 1) / 1000,
      to: Date.UTC(2024, 4, 31) / 1000 + 86_399,
    });
  });

  it('leaves out a date that is not set', () => {
    expect(eventRequest(doc, [1])).toMatchObject({from: undefined, to: undefined});
    expect(eventRequest({...doc, to: 20240531}, [1])).toMatchObject({from: undefined, to: Date.UTC(2024, 4, 31) / 1000 + 86_399});
  });
});

describe('what a study says it read', () => {
  const read = {dataset: 'GENSEC-S1', file: 'GENSEC-S1.csv', first: Date.UTC(2024, 4, 8, 20, 26) / 1000, last: Date.UTC(2024, 5, 10, 23, 59) / 1000, bars: 2_000_000, inRange: 2_000_000, cut: false, limit: 2_000_000};

  it('gives the file, the bars and the span in UTC', () => {
    expect(readLine(read)).toBe('GENSEC-S1.csv: 2,000,000 bars read, 2024-05-08 20:26 to 2024-06-10 23:59 UTC.');
    expect(readLine({...read, bars: 1, inRange: 1, last: read.first})).toBe('GENSEC-S1.csv: 1 bar read, 2024-05-08 20:26 to 2024-05-08 20:26 UTC.');
  });

  it('says when the dates hold more bars than one read gives', () => {
    expect(readLine({...read, inRange: 2_592_001, cut: true})).toBe(
      'GENSEC-S1.csv: 2,000,000 bars read, 2024-05-08 20:26 to 2024-06-10 23:59 UTC. These are the latest of the 2,592,001 bars in its dates: one read gives 2,000,000.',
    );
  });

  it('says when the dates hold no bar', () => {
    expect(readLine({...read, first: null, last: null, bars: 0, inRange: 0})).toBe('GENSEC-S1.csv: no bars in these dates.');
  });
});
