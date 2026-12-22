// @vitest-environment jsdom
import {beforeEach, describe, expect, it} from 'vitest';
import {App} from '../src/App.tsx';
import {act, fireEvent, render, screen, serve, userEvent} from './page.ts';

// The tabs were plain blocks with a click handler. No key reached them, so a tab could not be
// changed, opened or closed from the keyboard.

const file = {id: 'A', symbol: 'A', file: 'A.csv', bytes: 1, defaultCalendar: 'utc', baseTimeframe: 'M15', first: 0, last: 1, bars: 2, large: false};
const tabs = [
  {kind: 'event', uid: 'e', datasets: ['A'], timeframe: 'H1', condition: 'close > open', horizons: [1, 5], simulations: 999, seed: 1},
  {kind: 'season', uid: 's', dataset: 'A', calendar: 'utc', timeframe: 'H1', simulations: 999, seed: 1},
  {kind: 'season', uid: 'd', dataset: 'A', calendar: 'utc', timeframe: 'D1', simulations: 999, seed: 1},
];
const EVENTS = 'Events: close > open';
const HOURLY = 'Seasonality: A H1';
const DAILY = 'Seasonality: A D1';

function open(active = 'e') {
  localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: tabs, active}));
  serve({
    '/api/exchanges': [],
    '/api/datasets': [file],
    '/api/imports': [],
    '/api/settings': {settings: {theme: 'system'}, home: 'home', data: ['data'], store: 'store', readBars: 1000, skipped: []},
  });
  render(<App />);
  return userEvent.setup();
}

const tab = (name: string) => screen.getByRole('tab', {name});
const names = () => screen.getAllByRole('tab').map(t => t.textContent);
const selected = () => screen.getAllByRole('tab').filter(t => t.getAttribute('aria-selected') === 'true').map(t => t.textContent);
const focus = (element: HTMLElement) => act(() => element.focus());
const focused = () => document.activeElement?.textContent ?? null;
/** The heading of the window shown: what kind of tab is open. */
const windowShown = () => screen.getByRole('tabpanel').querySelector('.symbol')?.textContent;

beforeEach(() => localStorage.clear());

describe('the tab strip, from the keyboard', () => {
  it('is one stop for the Tab key: the open tab, then its close button, then on', async () => {
    const user = open('s');
    expect(screen.getAllByRole('tab').filter(t => t.tabIndex === 0).map(t => t.textContent)).toEqual([HOURLY]);
    focus(screen.getByRole('button', {name: 'Settings'}));
    await user.tab();
    expect(document.activeElement).toBe(tab(HOURLY));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', {name: `Close ${HOURLY}`}));
    await user.tab();
    // Out of the strip, and into the window.
    expect(screen.getByRole('tabpanel').contains(document.activeElement)).toBe(true);
  });

  it('stops at the tab the arrows moved to: Tab goes from it to its own close button, then on', async () => {
    const user = open();
    focus(tab(EVENTS));
    await user.keyboard('{End}');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', {name: `Close ${DAILY}`}));
    await user.tab();
    expect(screen.getByRole('tabpanel').contains(document.activeElement)).toBe(true);
    // Moving along the strip opened nothing.
    expect(selected()).toEqual([EVENTS]);
  });

  it('keeps a key of the strip from doing anything else, and leaves Enter to the button', () => {
    open();
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Delete']) expect(fireEvent.keyDown(screen.getAllByRole('tab')[0]!, {key})).toBe(false);
    expect(fireEvent.keyDown(screen.getAllByRole('tab')[0]!, {key: 'Enter'})).toBe(true);
  });

  it('moves along with Right and Left, round the ends, and to the ends with Home and End', async () => {
    const user = open();
    focus(tab(EVENTS));
    await user.keyboard('{ArrowRight}');
    expect(focused()).toBe(HOURLY);
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(focused()).toBe(EVENTS);
    await user.keyboard('{ArrowLeft}');
    expect(focused()).toBe(DAILY);
    await user.keyboard('{Home}');
    expect(focused()).toBe(EVENTS);
    await user.keyboard('{End}');
    expect(focused()).toBe(DAILY);
  });

  it('does not open a tab by moving to it: Enter or Space opens the tab in focus', async () => {
    const user = open();
    focus(tab(EVENTS));
    await user.keyboard('{ArrowRight}');
    expect(selected()).toEqual([EVENTS]);
    expect(windowShown()).toBe('Event Study');
    await user.keyboard('{Enter}');
    expect(selected()).toEqual([HOURLY]);
    expect(windowShown()).toBe('Seasonality');
    // The tab opened keeps the focus, so the keys go on working.
    expect(focused()).toBe(HOURLY);
    await user.keyboard('{ArrowLeft}');
    await user.keyboard(' ');
    expect(selected()).toEqual([EVENTS]);
    expect(windowShown()).toBe('Event Study');
  });

  it('closes the tab in focus with Delete, and the focus goes to the tab that takes its place', async () => {
    const user = open();
    focus(tab(EVENTS));
    await user.keyboard('{ArrowRight}{Delete}');
    expect(names()).toEqual([EVENTS, DAILY]);
    expect(focused()).toBe(DAILY);
    // The open tab was not the one closed, and is still open.
    expect(selected()).toEqual([EVENTS]);
    await user.keyboard('{Delete}');
    expect(names()).toEqual([EVENTS]);
    expect(focused()).toBe(EVENTS);
    await user.keyboard('{Delete}');
    expect(screen.queryAllByRole('tab')).toEqual([]);
    expect(screen.getByText(/^Nothing open/)).toBeTruthy();
    // No tab is left to take the focus: it goes to New, in the top bar.
    expect(document.activeElement).toBe(screen.getAllByRole('button', {name: 'New'})[0]);
  });

  it('closes a tab from its close button with Enter, and the focus goes to the tab that takes its place', async () => {
    const user = open();
    focus(tab(EVENTS));
    await user.tab();
    await user.keyboard('{Enter}');
    expect(names()).toEqual([HOURLY, DAILY]);
    expect(focused()).toBe(HOURLY);
    expect(selected()).toEqual([HOURLY]);
  });

  it('closes a tab that is not open from its close button, and the open tab stays open', async () => {
    const user = open();
    await user.click(screen.getByRole('button', {name: `Close ${DAILY}`}));
    expect(names()).toEqual([EVENTS, HOURLY]);
    expect(selected()).toEqual([EVENTS]);
    expect(windowShown()).toBe('Event Study');
    // The last tab was closed, so the one before it takes its place and the focus.
    expect(focused()).toBe(HOURLY);
  });

  it('leaves a key to the browser when Alt, Ctrl or the command key is held', async () => {
    const user = open();
    focus(tab(EVENTS));
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}{Control>}{End}{/Control}{Meta>}{ArrowLeft}{/Meta}');
    expect(focused()).toBe(EVENTS);
    await user.keyboard('{Meta>}{Delete}{/Meta}');
    expect(names()).toEqual([EVENTS, HOURLY, DAILY]);
  });

  it('comes back to the open tab after the focus has left the strip', async () => {
    const user = open();
    focus(tab(EVENTS));
    await user.keyboard('{End}');
    expect(focused()).toBe(DAILY);
    focus(screen.getByRole('button', {name: 'Settings'}));
    await user.tab();
    expect(focused()).toBe(EVENTS);
  });
});

describe('the window of the open tab', () => {
  it('is the panel of that tab, and is named by it', async () => {
    const user = open();
    expect(screen.getByRole('tabpanel', {name: EVENTS})).toBeTruthy();
    await user.click(tab(DAILY));
    expect(screen.getByRole('tabpanel', {name: DAILY})).toBeTruthy();
  });

  it('still opens with a click anywhere on its tab', async () => {
    const user = open();
    await user.click(tab(HOURLY).parentElement!);
    expect(selected()).toEqual([HOURLY]);
  });
});
