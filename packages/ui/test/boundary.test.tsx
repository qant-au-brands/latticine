// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {App} from '../src/App.tsx';
import type {SeasonDoc} from '../src/model.ts';
import {refuse, render, screen, serve, userEvent, within} from './page.ts';

// Nothing once caught a fault while the page was drawn, so one fault left an empty page; and a
// saved tab this build could not draw did it on every start. Here a seasonality tab on the
// file BOOM stands for any window with a fault in it.
vi.mock('../src/SeasonWindow.tsx', () => ({
  SeasonWindow: ({doc}: {doc: SeasonDoc}) => {
    if (doc.dataset === 'BOOM') throw new RangeError('Invalid time value');
    return <p>The grid of {doc.dataset}</p>;
  },
}));

const season = (uid: string, dataset: string) => ({kind: 'season', uid, dataset, calendar: 'utc', timeframe: 'H1', simulations: 999, seed: 1});
const file = (id: string) => ({id, symbol: id, file: `${id}.csv`, bytes: 1, defaultCalendar: 'utc', baseTimeframe: 'M15', first: 0, last: 1, bars: 2, large: false});
const saved = () => JSON.parse(localStorage.getItem('latticine.docs.v2')!);

beforeEach(() => {
  localStorage.clear();
  serve({
    '/api/exchanges': [],
    '/api/datasets': [file('BOOM'), file('CALM')],
    '/api/imports': [],
    '/api/settings': {settings: {theme: 'system'}, home: 'home', data: ['data'], store: 'store', readBars: 1000, skipped: []},
  });
  // React prints each fault it catches.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('a fault while a tab is drawn', () => {
  it('is shown in place of that tab, with the rest of the page still there', async () => {
    localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [season('a', 'BOOM'), season('b', 'CALM')], active: 'a'}));
    render(<App />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This tab could not be shown');
    expect(alert.textContent).toContain('Invalid time value');
    expect(within(alert).getByRole('button', {name: 'Reload'})).toBeTruthy();
    // The top bar and both tabs are still there.
    expect(screen.getByText('Latticine')).toBeTruthy();
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Seasonality: BOOM H1', 'Seasonality: CALM H1']);
  });

  it('goes when that tab is closed, and the next tab is shown', async () => {
    localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [season('a', 'BOOM'), season('b', 'CALM')], active: 'a'}));
    const user = userEvent.setup();
    render(<App />);
    await user.click(within(await screen.findByRole('alert')).getByRole('button', {name: 'Close This Tab'}));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('The grid of CALM')).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    // The button that was pressed went with the tab, so the focus goes to the tab that took its place.
    expect(document.activeElement).toBe(screen.getByRole('tab'));
    expect(saved().docs.map((d: {uid: string}) => d.uid)).toEqual(['b']);
  });

  it('does not follow to another tab', async () => {
    localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [season('a', 'BOOM'), season('b', 'CALM')], active: 'a'}));
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('alert');
    await user.click(screen.getByText('Seasonality: CALM H1'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('The grid of CALM')).toBeTruthy();
    // And back: the fault is that tab&apos;s own.
    await user.click(screen.getByText('Seasonality: BOOM H1'));
    expect((await screen.findByRole('alert')).textContent).toContain('Invalid time value');
  });
});

describe('a saved tab of a kind this build does not know', () => {
  const portfolio = {kind: 'portfolio', uid: 'p', holdings: [{dataset: 'CALM', weight: 1}]};

  it('does not leave an empty page: it is not shown, one line says so, and it stays saved', async () => {
    // As the code review found it: one saved tab of kind portfolio, and the page stayed empty on every start.
    localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [portfolio], active: 'p'}));
    render(<App />);
    expect(await screen.findByText('1 saved tab is of a kind this version does not know, and is not shown. It is kept for a version that does.')).toBeTruthy();
    expect(screen.getByText('Latticine')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(saved().docs).toEqual([portfolio]);
  });

  it('is kept beside the tabs that are shown, as they change', async () => {
    localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [portfolio, season('b', 'CALM'), {...portfolio, uid: 'q'}], active: 'p'}));
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText('2 saved tabs are of a kind this version does not know, and are not shown. They are kept for a version that does.')).toBeTruthy();
    expect(screen.getByText('The grid of CALM')).toBeTruthy();
    await user.click(screen.getByRole('button', {name: 'Close Seasonality: CALM H1'}));
    expect(saved().docs).toEqual([portfolio, {...portfolio, uid: 'q'}]);
  });

  it('says so above the workspace, where the line takes nothing from the open tab', async () => {
    // The workspace lays what is in it side by side, so a line inside it took half the width from the tab.
    localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [portfolio, season('b', 'CALM')], active: 'b'}));
    render(<App />);
    const line = await screen.findByText(/^1 saved tab is of a kind/);
    const workspace = screen.getByRole('main');
    expect(workspace.contains(line)).toBe(false);
    expect([...workspace.children]).toEqual([screen.getByRole('tabpanel')]);
  });

  it('says nothing when every saved tab is known', async () => {
    localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [season('b', 'CALM')], active: 'b'}));
    render(<App />);
    expect(await screen.findByText('The grid of CALM')).toBeTruthy();
    expect(screen.queryByText(/does not know/)).toBeNull();
  });
});

describe('the line for a server that cannot be reached', () => {
  it('stands above the workspace, and the open tab keeps the whole of it', async () => {
    serve({
      '/api/exchanges': refuse(500, 'no answer'),
      '/api/datasets': [file('CALM')],
      '/api/imports': [],
      '/api/settings': {settings: {theme: 'system'}, home: 'home', data: ['data'], store: 'store', readBars: 1000, skipped: []},
    });
    localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [season('b', 'CALM')], active: 'b'}));
    render(<App />);
    const line = await screen.findByText(/^Could not reach the Latticine server/);
    const workspace = screen.getByRole('main');
    expect(workspace.contains(line)).toBe(false);
    expect([...workspace.children]).toEqual([screen.getByRole('tabpanel')]);
    expect(screen.getByText('The grid of CALM')).toBeTruthy();
  });
});
