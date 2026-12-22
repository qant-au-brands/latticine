// @vitest-environment jsdom
import {beforeEach, describe, expect, it} from 'vitest';
import {App} from '../src/App.tsx';
import {later, refuse, render, screen, serve, userEvent, within} from './page.ts';

// Only the tab in view has a window. An analysis window once kept "running" and its result to
// itself, so a tab left during a run came back with Run enabled, nothing to show that work was
// under way, and the reply went to a window that was gone.

const file = {id: 'A', symbol: 'A', file: 'A.csv', bytes: 1, defaultCalendar: 'utc', baseTimeframe: 'M15', first: 0, last: 1, bars: 2, large: false};
const eventTab = {kind: 'event', uid: 'e', datasets: ['A'], timeframe: 'H1', condition: 'close > open', horizons: [1, 5], simulations: 999, seed: 1};
const seasonTab = {kind: 'season', uid: 's', dataset: 'A', calendar: 'utc', timeframe: 'H1', simulations: 999, seed: 1};
// Results with nothing in them, which each window draws as its heading and no more.
const eventResult = {condition: 'close > open', timeframe: 'H1', seed: 1, simulations: 999, test: 'shift', rows: [], reads: [], instruments: []};
const seasonResult = {measures: []};

const STUDY = '/api/event-study';
const GRID = '/api/seasonality';
const EVENTS = 'Events: close > open';
const SEASON = 'Seasonality: A H1';

let replies: ReturnType<typeof later>[];
let calls: ReturnType<typeof serve>;

/** The app with an event study tab and a seasonality tab saved, and each run answered when the test says. */
function open(active: string) {
  localStorage.setItem('latticine.docs.v2', JSON.stringify({docs: [eventTab, seasonTab], active}));
  replies = [];
  const next = () => {
    const reply = later();
    replies.push(reply);
    return reply.reply;
  };
  calls = serve({
    '/api/exchanges': [],
    '/api/datasets': [file],
    '/api/imports': [],
    '/api/settings': {settings: {theme: 'system'}, home: 'home', data: ['data'], store: 'store', readBars: 1000, skipped: []},
    [STUDY]: next,
    [GRID]: next,
  });
  render(<App />);
  return userEvent.setup();
}

const runButton = () => screen.getByRole('button', {name: /^Run/}) as HTMLButtonElement;
const tab = (title: string) => screen.getByText(title);
const runs = (path: string) => calls.filter(c => c.path === path);

beforeEach(() => localStorage.clear());

describe.each([
  ['an event study', 'e', EVENTS, SEASON, STUDY, eventResult],
  ['a seasonality grid', 's', SEASON, EVENTS, GRID, seasonResult],
])('%s whose tab is left while it runs', (_name, uid, own, other, path, result) => {
  it('is still running on return, cannot be run again, and shows its result when that comes', async () => {
    const user = open(uid);
    await user.click(runButton());
    expect(runButton().textContent).toBe('Running…');
    expect(runButton().disabled).toBe(true);
    await user.click(tab(other));
    // The other tab has no run of its own.
    expect(runButton().textContent).toBe('Run');
    expect(runButton().disabled).toBe(false);
    await user.click(tab(own));
    // It came back with Run enabled and nothing to say that work was under way.
    expect(runButton().textContent).toBe('Running…');
    expect(runButton().disabled).toBe(true);
    replies[0]!.answer(result);
    expect(await screen.findByText(/^Ran in/)).toBeTruthy();
    expect(runButton().textContent).toBe('Run');
    expect(runButton().disabled).toBe(false);
    expect(runs(path)).toHaveLength(1);
  });

  it('has its result on return when the reply came while another tab was shown', async () => {
    const user = open(uid);
    await user.click(runButton());
    await user.click(tab(other));
    replies[0]!.answer(result);
    await user.click(tab(own));
    expect(await screen.findByText(/^Ran in/)).toBeTruthy();
  });

  it('has its failure on return when the run failed while another tab was shown', async () => {
    const user = open(uid);
    await user.click(runButton());
    await user.click(tab(other));
    replies[0]!.answer(refuse(400, 'These dates hold no bars'));
    await user.click(tab(own));
    expect((await screen.findByRole('alert')).textContent).toContain('These dates hold no bars');
    expect(runButton().disabled).toBe(false);
  });

  it('is stopped when its tab is closed: the request is closed', async () => {
    const user = open(uid);
    await user.click(runButton());
    expect(runs(path)[0]!.signal!.aborted).toBe(false);
    await user.click(screen.getByRole('button', {name: `Close ${own}`}));
    expect(runs(path)[0]!.signal!.aborted).toBe(true);
  });

  it('is stopped when its tab is closed from another tab', async () => {
    const user = open(uid);
    await user.click(runButton());
    await user.click(tab(other));
    await user.click(screen.getByRole('button', {name: `Close ${own}`}));
    expect(runs(path)[0]!.signal!.aborted).toBe(true);
  });
});

describe('an event study whose condition is refused', () => {
  it('shows the sentence, and marks the place in the condition that was run', async () => {
    const user = open('e');
    await user.click(runButton());
    replies[0]!.answer(refuse(400, 'unknown name "opn"', {at: 8}));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('unknown name "opn"');
    // close > open: the ninth character is marked.
    expect(within(alert).getByText('o', {selector: 'mark'})).toBeTruthy();
    expect(runButton().disabled).toBe(false);
  });

  it('says so without asking the server when the bars ahead are not whole numbers', async () => {
    const user = open('e');
    const ahead = screen.getByLabelText('Bars Ahead');
    await user.clear(ahead);
    await user.type(ahead, '1, x');
    await user.click(runButton());
    expect((await screen.findByRole('alert')).textContent).toContain('bars ahead must be whole numbers');
    expect(runs(STUDY)).toHaveLength(0);
    // Put right and run: the sentence goes, and the study is asked for.
    await user.clear(ahead);
    await user.type(ahead, '1, 5');
    await user.click(runButton());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(runs(STUDY)).toHaveLength(1);
    expect(runs(STUDY)[0]!.body).toMatchObject({condition: 'close > open', horizons: [1, 5]});
  });
});
