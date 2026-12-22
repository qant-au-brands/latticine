// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SettingsDialog} from '../src/SettingsDialog.tsx';
import {render, screen, serve, userEvent} from './page.ts';

// Choosing another entry and closing the dialog both asked before an unsaved draft was dropped.
// The three section buttons did not: the draft was gone without a word, and its mark stayed, so
// that closing the dialog later asked about changes that were no longer there.

const exchange = {id: 'x', name: 'Exchange X', timezone: 'UTC', dayStart: '00:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri']};
const instrument = {symbol: 'ABC', name: 'Instrument ABC', exchange: 'x', kind: 'fx', priceBasis: 'bid', tickSize: 0.01, tickValue: 1, currency: 'USD', digits: 2};

let asked: string[];
let answer: boolean;
let closed: number;

beforeEach(() => {
  serve({
    '/api/settings': {settings: {theme: 'system'}, home: 'home', data: ['data'], store: 'store', readBars: 1000, skipped: []},
    '/api/exchanges': [{source: 'user', spec: exchange}],
    '/api/instruments': [{source: 'user', spec: instrument}],
  });
  asked = [];
  answer = false;
  closed = 0;
  vi.spyOn(window, 'confirm').mockImplementation(question => (asked.push(String(question)), answer));
});
afterEach(() => vi.restoreAllMocks());

const tab = (name: string) => screen.getByRole('tab', {name});
const selected = () => screen.getAllByRole('tab').find(t => t.getAttribute('aria-selected') === 'true')!.textContent;

/** Opens Settings on Exchanges and changes the name of the exchange, which leaves a draft that is not saved. */
async function withDraft() {
  const user = userEvent.setup();
  render(<SettingsDialog datasets={[]} onChanged={() => {}} onClose={() => closed++} />);
  await user.click(await screen.findByRole('tab', {name: 'Exchanges'}));
  await user.type(await screen.findByDisplayValue('Exchange X'), ' changed');
  expect(screen.getByDisplayValue('Exchange X changed')).toBeTruthy();
  return user;
}

describe('a draft in Settings that is not saved', () => {
  it.each(['Instruments', 'General'])('is asked about before the %s section takes its place', async section => {
    const user = await withDraft();
    await user.click(tab(section));
    expect(asked).toEqual(['Discard your changes?']);
    // Refused: the section and the draft are as they were.
    expect(selected()).toBe('Exchanges');
    expect(screen.getByDisplayValue('Exchange X changed')).toBeTruthy();
  });

  it('goes when the question is accepted, and closing then asks about nothing', async () => {
    const user = await withDraft();
    answer = true;
    await user.click(tab('Instruments'));
    expect(asked).toEqual(['Discard your changes?']);
    expect(selected()).toBe('Instruments');
    expect(await screen.findByDisplayValue('Instrument ABC')).toBeTruthy();
    // The draft is gone, so there is nothing left to ask about.
    answer = false;
    await user.click(screen.getByRole('button', {name: 'Close settings'}));
    expect(asked).toEqual(['Discard your changes?']);
    expect(closed).toBe(1);
    // And the exchange is as it was saved.
    await user.click(tab('Exchanges'));
    expect(await screen.findByDisplayValue('Exchange X')).toBeTruthy();
  });

  it('is not asked about when the section pressed is the one shown', async () => {
    const user = await withDraft();
    await user.click(tab('Exchanges'));
    expect(asked).toEqual([]);
    expect(screen.getByDisplayValue('Exchange X changed')).toBeTruthy();
  });

  it('is still asked about when the dialog is closed', async () => {
    const user = await withDraft();
    await user.click(screen.getByRole('button', {name: 'Close settings'}));
    expect(asked).toEqual(['Close without saving your changes?']);
    expect(closed).toBe(0);
  });
});

describe('Settings with nothing changed', () => {
  it('moves between its sections and closes without a question', async () => {
    const user = userEvent.setup();
    render(<SettingsDialog datasets={[]} onChanged={() => {}} onClose={() => closed++} />);
    await user.click(await screen.findByRole('tab', {name: 'Exchanges'}));
    await screen.findByDisplayValue('Exchange X');
    await user.click(tab('Instruments'));
    await screen.findByDisplayValue('Instrument ABC');
    await user.click(tab('General'));
    await user.click(screen.getByRole('button', {name: 'Close settings'}));
    expect(asked).toEqual([]);
    expect(closed).toBe(1);
  });
});
