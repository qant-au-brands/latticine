// @vitest-environment jsdom
import {beforeEach, describe, expect, it} from 'vitest';
import {App} from '../src/App.tsx';
import {render, screen, serve, userEvent, within} from './page.ts';

// The chosen segment of a group (a timeframe, an instrument, a measure, a correction) was
// marked by colour alone: nothing said which one it was to someone who cannot see the colour.

const file = (id: string) => ({id, symbol: id, file: '' + id + '.csv', bytes: 1, defaultCalendar: 'utc', baseTimeframe: 'M15', first: 0, last: 1, bars: 2, large: false});
const eventTab = {kind: 'event', uid: 'e', datasets: ['A', 'B'], timeframe: 'H1', condition: 'close > open', horizons: [1, 5], simulations: 999, seed: 1};
const seasonTab = {kind: 'season', uid: 's', dataset: 'A', calendar: 'utc', timeframe: 'H1', simulations: 999, seed: 1};

const instrument = (symbol: string) => ({symbol, bars: 10, sample: 10, events: 2, share: 0.2, warmup: 0, minimumOffset: 1, eventBars: [], histograms: []});
const eventResult = {condition: 'close > open', timeframe: 'H1', horizons: [1, 5], seed: 1, simulations: 999, test: 'shift', rows: [], reads: [], ms: 1, instruments: [instrument('A'), instrument('B')]};
const measure = (key: string, label: string) => ({key, label, unit: '%', test: 'sign flips', overall: 0, tested: 0, figures: []});
const seasonResult = {
  symbol: 'A',
  calendar: {id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00'},
  timeframe: 'H1',
  from: 0,
  to: 86400,
  bars: 24,
  simulations: 999,
  seed: 1,
  minimumBars: 20,
  rows: [],
  columns: [],
  measures: [measure('return', 'Mean Return'), measure('range', 'Range')],
  notes: [],
  reads: [],
  ms: 1,
};

/** The app with an event study of two files and a seasonality grid saved, each run answered at once. The bars under an event study are never answered. */
function open(active: string) {
  localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [eventTab, seasonTab], active}));
  serve({
    '/api/exchanges': [],
    '/api/datasets': [file('A'), file('B')],
    '/api/imports': [],
    '/api/settings': {settings: {theme: 'system'}, home: 'home', data: ['data'], store: 'store', readBars: 1000, skipped: []},
    '/api/event-study': eventResult,
    '/api/seasonality': seasonResult,
  });
  render(<App />);
  return userEvent.setup();
}

const group = (name: string) => within(screen.getByRole('group', {name}));
/** The segments of a group that say they are the one chosen. */
const chosen = (name: string) =>
  group(name)
    .getAllByRole('button')
    .filter(b => b.getAttribute('aria-pressed') === 'true')
    .map(b => b.textContent);
/** How many segments of a group say nothing either way. */
const silent = (name: string) =>
  group(name)
    .getAllByRole('button')
    .filter(b => !['true', 'false'].includes(b.getAttribute('aria-pressed') ?? '')).length;
const run = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', {name: 'Run'}));
  await screen.findByText(/^Ran in/);
};

beforeEach(() => localStorage.clear());

describe('the segments of an event study', () => {
  it('say which timeframe is chosen, and which are not', async () => {
    const user = open('e');
    expect(chosen('Timeframe')).toEqual(['H1']);
    expect(silent('Timeframe')).toBe(0);
    await user.click(group('Timeframe').getByRole('button', {name: 'H4'}));
    expect(chosen('Timeframe')).toEqual(['H4']);
  });

  it('say which instrument is shown, and which are not', async () => {
    const user = open('e');
    await run(user);
    expect(chosen('Instrument')).toEqual(['A']);
    expect(silent('Instrument')).toBe(0);
    await user.click(group('Instrument').getByRole('button', {name: 'B'}));
    expect(chosen('Instrument')).toEqual(['B']);
  });
});

describe('the segments of a seasonality grid', () => {
  it('say which timeframe is chosen, and which are not', async () => {
    const user = open('s');
    expect(chosen('Timeframe')).toEqual(['H1']);
    expect(silent('Timeframe')).toBe(0);
    await user.click(group('Timeframe').getByRole('button', {name: 'M30'}));
    expect(chosen('Timeframe')).toEqual(['M30']);
  });

  it('say which measure is shown, and which are not', async () => {
    const user = open('s');
    await run(user);
    expect(chosen('Measure')).toEqual(['Mean Return']);
    expect(silent('Measure')).toBe(0);
    await user.click(group('Measure').getByRole('button', {name: 'Range'}));
    expect(chosen('Measure')).toEqual(['Range']);
  });

  it('say which correction is used, and which is not', async () => {
    const user = open('s');
    await run(user);
    expect(chosen('Correction')).toEqual(['Family-Wise 5%']);
    expect(silent('Correction')).toBe(0);
    await user.click(group('Correction').getByRole('button', {name: 'False Discovery 5%'}));
    expect(chosen('Correction')).toEqual(['False Discovery 5%']);
  });
});
