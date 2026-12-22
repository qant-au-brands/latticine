// @vitest-environment jsdom
import {beforeEach, describe, expect, it} from 'vitest';
import {SettingsDialog} from '../src/SettingsDialog.tsx';
import {render, screen, serve, userEvent, within} from './page.ts';

// The Field helper of Settings put the word of a field beside its control and not round it. So
// thirteen inputs and text areas had no name for a screen reader, and a click on the word did
// not reach the control.

const exchange = {
  id: 'x',
  name: 'Exchange X',
  description: 'An exchange',
  timezone: 'UTC',
  dayStart: '00:00',
  weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
  breaks: [{from: '12:00', to: '13:00'}],
  holidays: ['12-25', '2027-01-01', {name: 'Good Friday', easter: -2}, {name: 'Spring Day', month: 9, weekday: 'mon', nth: 1}],
  earlyCloses: [{date: '12-24', time: '13:00'}],
  symbols: ['^ABC'],
};
const instrument = {symbol: 'ABC', name: 'Instrument ABC', exchange: 'x', kind: 'fx', priceBasis: 'bid', tickSize: 0.01, tickValue: 1, currency: 'USD', contractSize: 100, digits: 2};

beforeEach(() => {
  serve({
    '/api/settings': {settings: {theme: 'system'}, home: 'home', data: ['data'], store: 'store', readBars: 1000, skipped: []},
    '/api/exchanges': [{source: 'user', spec: exchange}],
    '/api/instruments': [{source: 'user', spec: instrument}],
  });
});

async function open(section: 'General' | 'Exchanges' | 'Instruments') {
  const user = userEvent.setup();
  render(<SettingsDialog datasets={[]} onChanged={() => {}} onClose={() => {}} />);
  await user.click(await screen.findByRole('tab', {name: section}));
  if (section === 'Exchanges') await screen.findByDisplayValue('Exchange X');
  if (section === 'Instruments') await screen.findByDisplayValue('Instrument ABC');
  return user;
}

const CONTROLS = ['textbox', 'spinbutton', 'searchbox', 'combobox', 'button', 'listbox', 'option', 'radio', 'tab'];

/** Every control on the page that has no name, said as its role and what it holds. */
function withoutName(): string[] {
  const of = (el: HTMLElement) => `${el.tagName.toLowerCase()} "${(el as HTMLInputElement).value ?? el.textContent}"`;
  const byRole = CONTROLS.flatMap(role => {
    const named = new Set(screen.queryAllByRole(role, {name: /\S/}));
    return screen
      .queryAllByRole(role)
      .filter(el => !named.has(el))
      .map(el => `${role}: ${of(el)}`);
  });
  // A date field has no role to be found by, so it is looked at by itself.
  const dates = [...document.querySelectorAll<HTMLInputElement>('input[type=date]')].filter(el => !el.getAttribute('aria-label') && !el.labels?.length).map(el => `date: ${of(el)}`);
  return [...byRole, ...dates];
}

/** How many controls there are, so that a walk that found nothing to look at does not pass. */
const controls = () => CONTROLS.reduce((n, role) => n + screen.queryAllByRole(role).length, 0);

const described = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? null;

describe('every control in Settings', () => {
  it('has a name in General', async () => {
    await open('General');
    await screen.findByRole('radio', {name: 'System'});
    expect(withoutName()).toEqual([]);
    expect(controls()).toBeGreaterThan(6);
  });

  it('has a name in Exchanges', async () => {
    await open('Exchanges');
    expect(withoutName()).toEqual([]);
    expect(controls()).toBeGreaterThan(30);
  });

  it('has a name in Instruments', async () => {
    await open('Instruments');
    expect(withoutName()).toEqual([]);
    expect(controls()).toBeGreaterThan(15);
  });
});

describe('a field of an exchange', () => {
  it('is named by its word alone, with its hint as its description', async () => {
    await open('Exchanges');
    const id = screen.getByRole('textbox', {name: 'Id'}) as HTMLInputElement;
    expect(id.value).toBe('x');
    expect(described(id)).toBe('Fixed once saved. Duplicate to make a new one.');
    expect((screen.getByRole('textbox', {name: 'Name'}) as HTMLInputElement).value).toBe('Exchange X');
    expect((screen.getByRole('textbox', {name: 'Description'}) as HTMLTextAreaElement).value).toBe('An exchange');
    const starts = screen.getByRole('textbox', {name: 'Trading Day Starts'}) as HTMLInputElement;
    expect(starts.value).toBe('00:00');
    expect(described(starts)).toMatch(/^A day is named by the date it ends on/);
    // A field with no hint has no description.
    expect(screen.getByRole('textbox', {name: 'Name'}).hasAttribute('aria-describedby')).toBe(false);
  });

  it('takes the focus when its word is clicked', async () => {
    const user = await open('Exchanges');
    await user.click(screen.getByText('Name', {selector: '.settings-label'}));
    expect(document.activeElement).toBe(screen.getByRole('textbox', {name: 'Name'}));
    await user.click(screen.getByText('Trading Day Starts'));
    expect(document.activeElement).toBe(screen.getByRole('textbox', {name: 'Trading Day Starts'}));
  });

  it('names the patterns of its symbols by their heading, with the hint under them as the description', async () => {
    await open('Exchanges');
    const patterns = screen.getByRole('textbox', {name: 'Default For Symbols'}) as HTMLTextAreaElement;
    expect(patterns.value).toBe('^ABC');
    expect(described(patterns)).toMatch(/^One pattern \(a regular expression\) a line/);
  });

  it('keeps the trading days as one named group, where a click on the word changes no day', async () => {
    const user = await open('Exchanges');
    const days = screen.getByRole('group', {name: 'Trading Days'});
    const pressed = () => within(days).getAllByRole('button').filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent);
    expect(pressed()).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    await user.click(screen.getByText('Trading Days'));
    expect(pressed()).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  });

  it('opens a drop-down when its word is clicked, and a choice in the list is taken once', async () => {
    const user = await open('Exchanges');
    await user.click(screen.getByText('Time Zone', {selector: '.settings-label'}));
    const list = screen.getByRole('listbox', {name: 'Time Zone'});
    expect(described(screen.getByRole('button', {name: 'Time Zone UTC'}))).toBe('The clock every time below is in.');
    const second = within(list).getAllByRole('option')[1]!;
    const zone = second.textContent;
    await user.click(second);
    // The click on the choice did not reach the word round the drop-down, which would open it again.
    expect(screen.queryByRole('listbox', {name: 'Time Zone'})).toBeNull();
    // The value chosen is part of the name, after the word.
    expect(zone).not.toBe('UTC');
    expect(screen.getByRole('button', {name: 'Time Zone ' + zone})).toBeTruthy();
  });

  it('is named by the word beside it and its value, in every field', async () => {
    await open('Instruments');
    const fields = [...document.querySelectorAll<HTMLElement>('.settings-field')].filter(f => f.querySelector('.select-button'));
    const names = fields.map(f => {
      const word = f.querySelector('.settings-label')!.textContent!;
      const value = f.querySelector('.select-value')!.textContent!;
      // Found by the name it should have: the word, then the value.
      return within(f).queryByRole('button', {name: word + ' ' + value}) ? 'named' : word;
    });
    expect(names).toEqual(['named', 'named', 'named']);
  });
});

describe('a field of an instrument', () => {
  it('is named by its word alone, with its hint as its description', async () => {
    await open('Instruments');
    const text = (name: string) => (screen.getByRole('textbox', {name}) as HTMLInputElement).value;
    const number = (name: string) => (screen.getByRole('spinbutton', {name}) as HTMLInputElement).value;
    expect(text('Symbol')).toBe('ABC');
    expect(text('Name')).toBe('Instrument ABC');
    expect(text('Description')).toBe('');
    expect(text('Currency')).toBe('USD');
    expect(number('Tick Size')).toBe('0.01');
    expect(number('Tick Value')).toBe('1');
    expect(number('Contract Size')).toBe('100');
    expect(number('Digits')).toBe('2');
    expect(described(screen.getByRole('spinbutton', {name: 'Tick Size'}))).toBe('The smallest step the price moves in.');
    expect(described(screen.getByRole('textbox', {name: 'Symbol'}))).toBe('Fixed once saved. Duplicate to make a new one.');
  });

  it('takes the focus when its word is clicked', async () => {
    const user = await open('Instruments');
    await user.click(screen.getByText('Tick Value'));
    expect(document.activeElement).toBe(screen.getByRole('spinbutton', {name: 'Tick Value'}));
  });
});
