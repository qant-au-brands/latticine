// @vitest-environment jsdom
import {useState} from 'react';
import {describe, expect, it} from 'vitest';
import type {DatasetInfo, IndicatorInfo} from '../src/api.ts';
import {ChartWindow} from '../src/ChartWindow.tsx';
import {EventWindow} from '../src/EventWindow.tsx';
import type {ChartDoc, EventDoc, SeasonDoc} from '../src/model.ts';
import {NumberField} from '../src/NumberField.tsx';
import {SeasonWindow} from '../src/SeasonWindow.tsx';
import {SettingsDialog} from '../src/SettingsDialog.tsx';
import {fireEvent, render, screen, serve, userEvent} from './page.ts';

// A number field once took an emptied field as its default, or as 0, on the same key press: so
// 14 could not be replaced by 5 with the backspace key. These tests type as a person does.

const file: DatasetInfo = {id: 'A', symbol: 'A', file: 'A.csv', bytes: 1, defaultCalendar: 'utc', baseTimeframe: 'M15', first: 0, last: 1, bars: 2, large: false};
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

describe('a number field', () => {
  function Field({seen, start = 14}: {seen: number[]; start?: number}) {
    const [value, setValue] = useState(start);
    return (
      <label>
        Period
        <NumberField min={2} max={1000} step={1} value={value} onChange={next => (seen.push(next), setValue(next))} />
      </label>
    );
  }

  it('can be emptied and typed in again', async () => {
    const seen: number[] = [];
    const user = userEvent.setup();
    render(<Field seen={seen} />);
    await user.type(field('Period'), '{Backspace}{Backspace}');
    expect(field('Period').value).toBe('');
    await user.type(field('Period'), '5');
    expect(field('Period').value).toBe('5');
    // The 1 that was left after the first backspace, then the 5: an empty field hands on nothing.
    expect(seen).toEqual([1, 5]);
  });

  it('shows the number held again when it is left empty or half typed', async () => {
    const seen: number[] = [];
    const user = userEvent.setup();
    render(<Field seen={seen} start={7} />);
    await user.clear(field('Period'));
    expect(field('Period').value).toBe('');
    fireEvent.blur(field('Period'));
    expect(field('Period').value).toBe('7');
    await user.clear(field('Period'));
    await user.type(field('Period'), '-');
    fireEvent.blur(field('Period'));
    expect(field('Period').value).toBe('7');
    expect(seen).toEqual([]);
  });

  it('goes back to the number held before the typing began when it is left empty', async () => {
    const seen: number[] = [];
    const user = userEvent.setup();
    render(<Field seen={seen} />);
    // 14, then 1, then nothing: left like that, it is 14 again and not the 1 passed on the way.
    await user.type(field('Period'), '{Backspace}{Backspace}');
    fireEvent.blur(field('Period'));
    expect(field('Period').value).toBe('14');
    expect(seen).toEqual([1, 14]);
    // A number typed and left stays.
    await user.type(field('Period'), '{Backspace}{Backspace}21');
    fireEvent.blur(field('Period'));
    expect(field('Period').value).toBe('21');
    expect(seen.at(-1)).toBe(21);
    // Emptied again and left: back to the 21 of this edit, not the 14 it began with.
    await user.type(field('Period'), '{Backspace}{Backspace}');
    fireEvent.blur(field('Period'));
    expect(field('Period').value).toBe('21');
  });

  it('hands on a number outside its range, so that what refuses it can say why', async () => {
    const seen: number[] = [];
    const user = userEvent.setup();
    render(<Field seen={seen} />);
    await user.clear(field('Period'));
    await user.type(field('Period'), '5000');
    fireEvent.blur(field('Period'));
    expect(field('Period').value).toBe('5000');
    expect(seen).toEqual([5, 50, 500, 5000]);
  });
});

describe.each([
  [
    'a seasonality tab',
    (seen: number[][]) => {
      function Season() {
        const [doc, setDoc] = useState<SeasonDoc>({kind: 'season', uid: 's', dataset: 'A', calendar: 'utc', timeframe: 'H1', simulations: 999, seed: 1});
        return <SeasonWindow doc={doc} datasets={[file]} calendars={[]} onChange={next => (seen.push([next.simulations, next.seed]), setDoc(next))} />;
      }
      return <Season />;
    },
  ],
  [
    'an event study tab',
    (seen: number[][]) => {
      function Events() {
        const [doc, setDoc] = useState<EventDoc>({kind: 'event', uid: 'e', datasets: ['A'], timeframe: 'H1', condition: '', horizons: [1, 5, 20], simulations: 999, seed: 1});
        return <EventWindow doc={doc} datasets={[file]} calendars={[]} onChange={next => (seen.push([next.simulations, next.seed]), setDoc(next))} />;
      }
      return <Events />;
    },
  ],
])('Simulations and Seed in %s', (_name, window) => {
  it('can be emptied and typed in again, and never become 0 on the way', async () => {
    const seen: number[][] = [];
    const user = userEvent.setup();
    render(window(seen));
    await user.clear(field('Simulations'));
    expect(field('Simulations').value).toBe('');
    await user.type(field('Simulations'), '5000');
    expect(field('Simulations').value).toBe('5000');
    await user.clear(field('Seed'));
    expect(field('Seed').value).toBe('');
    await user.type(field('Seed'), '42');
    expect(field('Seed').value).toBe('42');
    expect(seen.map(s => s[0])).not.toContain(0);
    expect(seen.map(s => s[1])).not.toContain(0);
    expect(seen.at(-1)).toEqual([5000, 42]);
  });
});

describe('the settings of an indicator on a chart', () => {
  const rsi: IndicatorInfo = {
    id: 'rsi',
    name: 'Relative Strength Index',
    group: 'momentum',
    pane: 'separate',
    input: 'price',
    params: [{key: 'period', label: 'Period', type: 'integer', default: 14, min: 2, max: 1000}],
    outputs: [{key: 'value', label: 'RSI', kind: 'number'}],
  };

  it('takes 5 where 14 was, typed with the backspace key', async () => {
    // The list of indicators is answered; the bars are not, so no chart is drawn.
    serve({'/api/indicators': [rsi]});
    const seen: ChartDoc[] = [];
    function Chart() {
      const [doc, setDoc] = useState<ChartDoc>({kind: 'chart', uid: 'c', dataset: 'A', calendar: 'utc', timeframe: 'H1', indicators: [{uid: 'i', id: 'rsi', params: {period: 14}}]});
      return <ChartWindow doc={doc} datasets={[file]} calendars={[]} generation={0} onChange={next => (seen.push(next), setDoc(next))} />;
    }
    const user = userEvent.setup();
    render(<Chart />);
    await user.click(await screen.findByRole('button', {name: 'RSI(14)'}));
    await user.type(field('Period'), '{Backspace}{Backspace}');
    // It was given its default back here, so that the 5 typed next made 145.
    expect(field('Period').value).toBe('');
    await user.type(field('Period'), '5');
    expect(field('Period').value).toBe('5');
    await user.click(screen.getByRole('button', {name: 'Apply'}));
    expect(seen.at(-1)!.indicators[0]!.params).toEqual({period: 5});
    expect(screen.getByRole('button', {name: 'RSI(5)'})).toBeTruthy();
  });
});

describe('the days from Easter of a holiday, in Settings', () => {
  it('can be emptied and typed in again', async () => {
    serve({
      '/api/settings': {settings: {theme: 'system'}, home: 'home', data: ['data'], store: 'store', readBars: 1000, skipped: []},
      '/api/exchanges': [{source: 'user', spec: {id: 'x', name: 'X', timezone: 'UTC', dayStart: '00:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], holidays: [{name: 'Good Friday', easter: -2}]}}],
      '/api/instruments': [],
    });
    const user = userEvent.setup();
    render(<SettingsDialog datasets={[]} onChanged={() => {}} onClose={() => {}} />);
    await user.click(await screen.findByRole('tab', {name: 'Exchanges'}));
    const days = (await screen.findByLabelText(/days from Easter Sunday/)) as HTMLInputElement;
    expect(days.value).toBe('-2');
    await user.clear(days);
    // It became 0 here.
    expect(days.value).toBe('');
    await user.type(days, '-3');
    expect(days.value).toBe('-3');
  });
});
