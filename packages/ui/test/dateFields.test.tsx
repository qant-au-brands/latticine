// @vitest-environment jsdom
import {useState} from 'react';
import {describe, expect, it} from 'vitest';
import type {DatasetInfo} from '../src/api.ts';
import {DateField} from '../src/DateField.tsx';
import {EventWindow} from '../src/EventWindow.tsx';
import type {EventDoc, SeasonDoc} from '../src/model.ts';
import {SeasonWindow} from '../src/SeasonWindow.tsx';
import {fireEvent, render, screen} from './page.ts';

// A date field reports a whole value as soon as its year holds one digit, so a year typed by
// hand arrives as 0002, 0020, 0202 and then 2026. These tests send a window those events.

const file: DatasetInfo = {id: 'BIG', symbol: 'BIG', file: 'BIG.csv', bytes: 1, defaultCalendar: 'utc', baseTimeframe: 'M1', first: 0, last: 1, bars: 2, large: true};
const TYPED = ['0002-09-11', '0020-09-11', '0202-09-11', '2026-09-11'];

function Season({seen}: {seen: SeasonDoc[]}) {
  const [doc, setDoc] = useState<SeasonDoc>({kind: 'season', uid: 's', dataset: 'BIG', calendar: 'utc', timeframe: 'H1', simulations: 999, seed: 1});
  const change = (next: SeasonDoc) => (seen.push(next), setDoc(next));
  return <SeasonWindow doc={doc} datasets={[file]} calendars={[]} onChange={change} />;
}

function Events({seen}: {seen: EventDoc[]}) {
  const [doc, setDoc] = useState<EventDoc>({kind: 'event', uid: 'e', datasets: ['BIG'], timeframe: 'H1', condition: '', horizons: [1, 5, 20], simulations: 999, seed: 1});
  const change = (next: EventDoc) => (seen.push(next), setDoc(next));
  return <EventWindow doc={doc} datasets={[file]} calendars={[]} onChange={change} />;
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, {target: {value}});

describe.each([
  ['a seasonality tab', (seen: (SeasonDoc | EventDoc)[]) => <Season seen={seen as SeasonDoc[]} />],
  ['an event study tab', (seen: (SeasonDoc | EventDoc)[]) => <Events seen={seen as EventDoc[]} />],
])('a date typed by hand in %s', (_name, window) => {
  it('stays in the field while its year is typed, and is saved once it is whole', () => {
    const seen: (SeasonDoc | EventDoc)[] = [];
    render(window(seen));
    for (const value of TYPED) {
      type(field('From'), value);
      // The field keeps what was typed: written back in any other form, the browser empties it.
      expect(field('From').value).toBe(value);
    }
    // No half-typed year reached the tab, which is saved as it changes.
    expect(seen.map(d => d.from)).toEqual([20260911]);
    expect(field('From').value).toBe('2026-09-11');
  });

  it('keeps the last whole date when the field is left with a year half typed', () => {
    const seen: (SeasonDoc | EventDoc)[] = [];
    render(window(seen));
    type(field('To'), '2026-10-30');
    type(field('To'), '0002-10-30');
    expect(field('To').value).toBe('0002-10-30');
    fireEvent.blur(field('To'));
    expect(field('To').value).toBe('2026-10-30');
    expect(seen.map(d => d.to)).toEqual([20261030]);
  });

  it('clears the bound when the field is emptied', () => {
    const seen: (SeasonDoc | EventDoc)[] = [];
    render(window(seen));
    type(field('From'), '2026-09-11');
    type(field('From'), '');
    expect(seen.map(d => d.from)).toEqual([20260911, undefined]);
    expect(field('From').value).toBe('');
  });
});

describe('a date field that shows a date it does not hold', () => {
  // A chart of a large file shows the dates it read while the tab holds none.
  function Field({seen}: {seen: (number | undefined)[]}) {
    const [value, setValue] = useState<number | undefined>(undefined);
    return (
      <label>
        From
        <DateField value={value} shown={20260801} onChange={next => (seen.push(next), setValue(next))} />
      </label>
    );
  }

  it('shows it, never hands it on, and shows it again when the date held is cleared', () => {
    const seen: (number | undefined)[] = [];
    render(<Field seen={seen} />);
    expect(field('From').value).toBe('2026-08-01');
    fireEvent.blur(field('From'));
    expect(seen).toEqual([]);
    type(field('From'), '2026-09-11');
    fireEvent.blur(field('From'));
    expect(field('From').value).toBe('2026-09-11');
    type(field('From'), '');
    // Emptied, it stays empty while it has the pointer, and shows the date read once it is left.
    expect(field('From').value).toBe('');
    fireEvent.blur(field('From'));
    expect(field('From').value).toBe('2026-08-01');
    expect(seen).toEqual([20260911, undefined]);
  });
});
