// @vitest-environment jsdom
import {type RefObject, useState} from 'react';
import {describe, expect, it, vi} from 'vitest';
import type {DatasetInfo, IndicatorInfo} from '../src/api.ts';
import type {ChartDoc} from '../src/model.ts';
import {act, fireEvent, later, refuse, render, screen, serve, userEvent, waitFor, within} from './page.ts';

// A chart makes four requests and kept one failure for all of them, shown in place of the
// chart and cleared only by new bars. A failed shading request hid a chart that had loaded,
// and turning Path off did not bring it back.

// The chart is drawn on a canvas, which the page of a test does not have. This stands where it
// is drawn and notes what it was given each time. It takes the focus as the chart does, and a
// test picks a bar on it by calling what it was last given.
interface ChartProps {
  data: {timeframe: string};
  indicators: {uid: string; outputs: {key: string; shift?: number}[]; levels?: {value: number; label?: string}[]; fills?: {between: [string, string]}[]}[];
  classes: string | null;
  picked?: number | null;
  onPick?(i: number | null): void;
  focusRef?: RefObject<HTMLDivElement | null>;
}
const {drawn, given} = vi.hoisted(() => ({drawn: [] as {timeframe: string; lines: number; shaded: boolean}[], given: {last: null as ChartProps | null}}));
vi.mock('../src/Chart.tsx', async original => ({
  ...(await original<typeof import('../src/Chart.tsx')>()),
  Chart: (props: ChartProps) => {
    drawn.push({timeframe: props.data.timeframe, lines: props.indicators.length, shaded: props.classes !== null});
    given.last = props;
    return <div data-testid="chart" tabIndex={0} ref={props.focusRef} />;
  },
}));

const file: DatasetInfo = {id: 'A', symbol: 'A', file: 'A.csv', bytes: 1, defaultCalendar: 'utc', baseTimeframe: 'M15', first: 0, last: 1, bars: 2, large: false};
const sma: IndicatorInfo = {
  id: 'sma',
  name: 'Simple Moving Average',
  group: 'trend',
  pane: 'price',
  input: 'price',
  params: [{key: 'period', label: 'Period', type: 'integer', default: 20, min: 1, max: 1000}],
  outputs: [{key: 'value', label: 'SMA', kind: 'number'}],
};
const withSma = {indicators: [{uid: 'i', id: 'sma', params: {period: 20}}]};
const read = {first: 0, last: 7200, bars: 3, inRange: 3, cut: false, limit: 1000};
const report = {bars: 3, placeholders: 0, malformed: 0, malformedLines: [], notYearFirst: 0, duplicates: 0, outOfOrder: 0, inconsistentOhlc: 0, negativeVolume: 0, outsideSession: 0};
const column = [1, 1, 1];
const timeframeOf = (url: string) => new URL(url, 'http://page').searchParams.get('timeframe')!;
/** The bars of the timeframe asked for: three of them. */
const bars = (_body: unknown, url: string) => ({dataset: 'A', symbol: 'A', calendar: 'utc', timeframe: timeframeOf(url), range: null, read, report, bars: {t: [0, 3600, 7200], o: column, h: column, l: column, c: column, v: column, d: column}});
const shading = {timeframe: 'H1', classes: 'ddd', counts: {data: 3, mixed: 0, rule: 0}, levels: [], read};
/** A line for each item asked for. */
const lines = (body: unknown) => ({
  items: (body as {items: {uid: string}[]}).items.map(i => ({uid: i.uid, text: 'SMA(20)', pane: 'price', outputs: [{key: 'value', label: 'SMA', kind: 'number', values: column}]})),
  read,
});

/** A chart tab on its own, with the server answering from the table. Each test has its own copy of the interface, with no list of indicators kept. */
async function open(routes: Parameters<typeof serve>[0], start: Partial<ChartDoc> = {}, files: DatasetInfo[] = [file]) {
  vi.resetModules();
  drawn.length = 0;
  const calls = serve(routes);
  const {ChartWindow} = await import('../src/ChartWindow.tsx');
  function Tab() {
    const [doc, setDoc] = useState<ChartDoc>({kind: 'chart', uid: 'c', dataset: 'A', calendar: 'utc', timeframe: 'H1', indicators: [], ...start});
    return <ChartWindow doc={doc} datasets={files} calendars={[]} generation={0} onChange={setDoc} />;
  }
  render(<Tab />);
  return {user: userEvent.setup(), calls};
}

const chart = () => screen.queryByTestId('chart');
const path = () => screen.getByRole('button', {name: 'Path'});
/** Each reply in turn; the last one from then on. */
const inTurn = (...replies: unknown[]) => {
  let asked = 0;
  return (body: unknown) => {
    const reply = replies[Math.min(asked++, replies.length - 1)];
    return typeof reply === 'function' ? reply(body) : reply;
  };
};

describe('a chart whose shading cannot be read', () => {
  it('stays, with the failure said beside it, until Path is turned off', async () => {
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars, '/api/path-coverage': refuse(500, 'the shorter bars could not be read')});
    expect(await screen.findByTestId('chart')).toBeTruthy();
    await user.click(path());
    expect((await screen.findByRole('alert')).textContent).toContain('the shorter bars could not be read');
    // The failure took the place of a chart that had loaded.
    expect(chart()).toBeTruthy();
    // Nothing is being read any more.
    expect(screen.queryByText('Reading the shorter bars…')).toBeNull();
    expect(screen.getByText('Not shaded')).toBeTruthy();
    await user.click(path());
    // And turning Path off did not bring the chart back.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(chart()).toBeTruthy();
  });

  it('is shaded by the next read that works, with the failure gone', async () => {
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars, '/api/path-coverage': inTurn(refuse(500, 'the shorter bars could not be read'), shading)});
    await screen.findByTestId('chart');
    await user.click(path());
    await screen.findByRole('alert');
    expect(drawn.at(-1)!.shaded).toBe(false);
    await user.click(path());
    await user.click(path());
    await waitFor(() => expect(drawn.at(-1)!.shaded).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says nothing of the old failure while the shading is read again', async () => {
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars, '/api/path-coverage': inTurn(refuse(500, 'the shorter bars could not be read'), () => new Promise(() => {}))});
    await screen.findByTestId('chart');
    await user.click(path());
    await screen.findByRole('alert');
    await user.click(path());
    await user.click(path());
    expect(screen.getByText('Reading the shorter bars…')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is shaded by the read of other bars, with the failure gone', async () => {
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars, '/api/path-coverage': inTurn(refuse(500, 'the shorter bars could not be read'), shading)}, {path: true});
    await screen.findByRole('alert');
    expect(chart()).toBeTruthy();
    await user.click(screen.getByRole('button', {name: 'D1'}));
    await waitFor(() => expect(drawn.at(-1)).toMatchObject({timeframe: 'D1', shaded: true}));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a chart whose indicators cannot be worked out', () => {
  it('stays, with the failure said beside it, until the indicator is taken off', async () => {
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars, '/api/series': refuse(500, 'the indicators stopped')}, withSma);
    expect((await screen.findByRole('alert')).textContent).toContain('the indicators stopped');
    expect(chart()).toBeTruthy();
    expect(drawn.at(-1)!.lines).toBe(0);
    await user.click(screen.getByRole('button', {name: 'Remove Simple Moving Average'}));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(chart()).toBeTruthy();
  });

  it('draws them at the next request that works, with the failure gone', async () => {
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars, '/api/series': inTurn(refuse(500, 'the indicators stopped'), lines)}, withSma);
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', {name: 'D1'}));
    await waitFor(() => expect(drawn.at(-1)).toMatchObject({timeframe: 'D1', lines: 1}));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('draws none of the lines of the request before, which are not those asked for now', async () => {
    const two = {indicators: [...withSma.indicators, {uid: 'j', id: 'sma', params: {period: 50}}]};
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars, '/api/series': inTurn(lines, refuse(500, 'the indicators stopped'))}, two);
    await waitFor(() => expect(drawn.at(-1)!.lines).toBe(2));
    await user.click(screen.getAllByRole('button', {name: 'Remove Simple Moving Average'})[1]!);
    await screen.findByRole('alert');
    expect(chart()).toBeTruthy();
    expect(drawn.at(-1)!.lines).toBe(0);
  });
});

describe('a chart whose list of indicators cannot be read', () => {
  it('stays, says so, and asks for the list again with the next read of the bars', async () => {
    const first = later();
    const {user, calls} = await open({'/api/indicators': inTurn(() => first.reply, [sma]), '/api/bars': bars, '/api/series': lines}, withSma);
    expect(await screen.findByTestId('chart')).toBeTruthy();
    first.answer(refuse(500, 'the indicator files could not be read'));
    expect((await screen.findByRole('alert')).textContent).toContain('the indicator files could not be read');
    expect(chart()).toBeTruthy();
    await user.click(screen.getByRole('button', {name: 'D1'}));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(calls.filter(c => c.path === '/api/indicators')).toHaveLength(2);
    // With the list in hand, the indicator of the tab is worked out and drawn.
    await waitFor(() => expect(drawn.at(-1)).toMatchObject({timeframe: 'D1', lines: 1}));
  });
});

describe('a chart whose bars cannot be read', () => {
  it('shows the failure where the chart would be, and the chart at the next read that works', async () => {
    const {user} = await open({
      '/api/indicators': [sma],
      '/api/bars': (body: unknown, url: string) => (timeframeOf(url) === 'H1' ? refuse(400, 'this file holds no bars at H1') : bars(body, url)),
    });
    expect(await screen.findByText('this file holds no bars at H1')).toBeTruthy();
    // It is announced, as the lines beside a chart are.
    expect(screen.getByRole('alert').textContent).toBe('this file holds no bars at H1');
    expect(chart()).toBeNull();
    await user.click(screen.getByRole('button', {name: 'D1'}));
    expect(await screen.findByTestId('chart')).toBeTruthy();
    expect(screen.queryByText('this file holds no bars at H1')).toBeNull();
  });
});

describe('the lines of a chart', () => {
  it('are not drawn over bars they were not worked out for', async () => {
    const second = later();
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars, '/api/series': inTurn(lines, () => second.reply)}, withSma);
    await waitFor(() => expect(drawn.at(-1)).toMatchObject({timeframe: 'H1', lines: 1}));
    await user.click(screen.getByRole('button', {name: 'D1'}));
    await waitFor(() => expect(drawn.some(d => d.timeframe === 'D1')).toBe(true));
    // Until the lines of the new bars arrived, the old ones were drawn over them once.
    expect(drawn.filter(d => d.timeframe === 'D1').map(d => d.lines)).toEqual(drawn.filter(d => d.timeframe === 'D1').map(() => 0));
    second.answer(lines({items: [{uid: 'i'}]}));
    await waitFor(() => expect(drawn.at(-1)).toMatchObject({timeframe: 'D1', lines: 1}));
  });
});

// Picking a bar was pointer only, and the Bar Path panel took the focus with every bar.

describe('a bar picked on a chart with Path on', () => {
  const routes = {'/api/indicators': [sma], '/api/bars': bars, '/api/path-coverage': shading};
  const panel = () => screen.queryByRole('complementary', {name: 'Bar Path'});
  /** What the chart does when a bar is picked on it, by a click or a key. */
  const pick = (i: number | null) => act(() => given.last!.onPick!(i));

  it('can be picked from the chart only while Path is on', async () => {
    const {user} = await open(routes);
    await screen.findByTestId('chart');
    expect(given.last!.onPick).toBeUndefined();
    await user.click(path());
    expect(given.last!.onPick).toBeTypeOf('function');
  });

  it('opens the Bar Path panel, and is let go from the chart, which closes it', async () => {
    await open(routes, {path: true});
    await screen.findByTestId('chart');
    pick(1);
    expect(panel()).toBeTruthy();
    expect(given.last!.picked).toBe(1);
    pick(null);
    expect(panel()).toBeNull();
    expect(given.last!.picked).toBeNull();
  });

  it('leaves the focus on the chart, which has the keys that move the picked bar', async () => {
    await open(routes, {path: true});
    const drawnChart = await screen.findByTestId('chart');
    act(() => drawnChart.focus());
    pick(1);
    expect(panel()).toBeTruthy();
    expect(document.activeElement).toBe(chart());
    pick(2);
    expect(document.activeElement).toBe(chart());
  });

  it('hands the focus to the chart when the panel is closed with its own button', async () => {
    const {user} = await open(routes, {path: true});
    await screen.findByTestId('chart');
    pick(1);
    await user.click(screen.getByRole('button', {name: 'Close the bar path'}));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chart());
  });

  it('hands the focus to the chart when Escape closes the panel from inside it', async () => {
    const {user} = await open(routes, {path: true});
    await screen.findByTestId('chart');
    pick(1);
    act(() => screen.getByRole('button', {name: /Next/}).focus());
    await user.keyboard('{Escape}');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chart());
  });
});

// The chosen timeframe and a failed indicator were marked by colour alone.

describe('what a chart says by colour', () => {
  const described = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? null;
  const timeframes = () => within(screen.getByRole('group', {name: 'Timeframe'})).getAllByRole('button');
  const chosen = () =>
    timeframes()
      .filter(b => b.getAttribute('aria-pressed') === 'true')
      .map(b => b.textContent);
  /** One line worked and one did not. */
  const oneFailed = (body: unknown) => ({
    items: (body as {items: {uid: string}[]}).items.map(i =>
      i.uid === 'bad' ? {uid: i.uid, error: 'the period must be from 2 to 1000'} : {uid: i.uid, text: 'SMA(20)', pane: 'price', outputs: [{key: 'value', label: 'SMA', kind: 'number', values: column}]},
    ),
    read,
  });
  const twoItems = {
    indicators: [
      {uid: 'good', id: 'sma', params: {period: 20}},
      {uid: 'bad', id: 'sma', params: {period: 1}},
    ],
  };

  it('is also said in words for the timeframe: which is chosen, and which are not', async () => {
    const {user} = await open({'/api/indicators': [sma], '/api/bars': bars});
    await screen.findByTestId('chart');
    expect(chosen()).toEqual(['H1']);
    expect(timeframes().filter(b => !['true', 'false'].includes(b.getAttribute('aria-pressed') ?? ''))).toEqual([]);
    await user.click(screen.getByRole('button', {name: 'D1'}));
    expect(chosen()).toEqual(['D1']);
  });

  it('is also said in words for an indicator that failed, with the reason as its description', async () => {
    await open({'/api/indicators': [sma], '/api/bars': bars, '/api/series': oneFailed}, twoItems);
    // The word and what failed, as two words.
    const failed = await screen.findByRole('button', {name: 'Failed SMA(1)'});
    expect(failed.textContent).toBe('Failed SMA(1)');
    expect(described(failed)).toBe('the period must be from 2 to 1000');
  });

  it('says nothing of failure for an indicator that worked', async () => {
    await open({'/api/indicators': [sma], '/api/bars': bars, '/api/series': oneFailed}, twoItems);
    await screen.findByRole('button', {name: /^Failed/});
    const worked = screen.getByRole('button', {name: 'SMA(20)'});
    expect(worked.hasAttribute('aria-describedby')).toBe(false);
    expect(screen.getAllByRole('button', {name: /^Failed/})).toHaveLength(1);
  });
});

// When a read of the bars failed, the failure stood where the chart would be, and the legend,
// the status line and the rest still described the bars before, which were no longer on show.

describe('a chart whose next read of the bars fails', () => {
  const refusedAtD1 = (body: unknown, url: string) => (timeframeOf(url) === 'D1' ? refuse(400, 'this file holds no bars at D1') : bars(body, url));
  const routes = {'/api/indicators': [sma], '/api/bars': refusedAtD1, '/api/path-coverage': shading};
  const legend = () => document.querySelector('.path-legend');
  const status = () => document.querySelector('footer.status');
  const timeframe = (name: string) => screen.getByRole('button', {name});

  it('loses the legend and the status line of the bars before, and has them again with bars', async () => {
    const {user} = await open(routes, {path: true});
    await screen.findByTestId('chart');
    await waitFor(() => expect(legend()?.textContent).toContain('From the Data 3'));
    expect(status()?.textContent).toContain('3 source bars');
    await user.click(timeframe('D1'));
    expect(await screen.findByText('this file holds no bars at D1')).toBeTruthy();
    expect(legend()).toBeNull();
    expect(status()).toBeNull();
    await user.click(timeframe('H1'));
    await screen.findByTestId('chart');
    await waitFor(() => expect(legend()?.textContent).toContain('From the Data 3'));
    expect(status()?.textContent).toContain('3 source bars');
  });

  it('closes the path of a bar that was picked on the bars before', async () => {
    const {user} = await open(routes, {path: true});
    await screen.findByTestId('chart');
    act(() => given.last!.onPick!(1));
    expect(screen.getByRole('complementary', {name: 'Bar Path'})).toBeTruthy();
    await user.click(timeframe('D1'));
    expect(await screen.findByText('this file holds no bars at D1')).toBeTruthy();
    expect(screen.queryByRole('complementary', {name: 'Bar Path'})).toBeNull();
  });

  it('loses the note that only the latest of the bars are shown', async () => {
    const cut = (body: unknown, url: string) => (timeframeOf(url) === 'D1' ? refuse(400, 'this file holds no bars at D1') : {...bars(body, url), read: {...read, cut: true, inRange: 10}});
    const {user} = await open({...routes, '/api/bars': cut});
    await screen.findByTestId('chart');
    expect(screen.getByRole('status').textContent).toContain('These dates hold 10 bars');
    await user.click(timeframe('D1'));
    expect(await screen.findByText('this file holds no bars at D1')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('loses the dates that the read before gave, which the empty date fields of a large file showed', async () => {
    const dated = (body: unknown, url: string) => (timeframeOf(url) === 'D1' ? refuse(400, 'this file holds no bars at D1') : {...bars(body, url), range: {from: 0, to: 86400}});
    const {user} = await open({...routes, '/api/bars': dated}, {}, [{...file, large: true}]);
    await screen.findByTestId('chart');
    const dates = () => [...document.querySelectorAll<HTMLInputElement>('input[type=date]')].map(f => f.value);
    expect(dates()).toEqual(['1970-01-01', '1970-01-02']);
    await user.click(timeframe('D1'));
    expect(await screen.findByText('this file holds no bars at D1')).toBeTruthy();
    expect(dates()).toEqual(['', '']);
  });

  it('loses the failures of their lines and their shading: the failure of the bars is the one that is said', async () => {
    const {user} = await open({...routes, '/api/series': refuse(500, 'the indicators stopped'), '/api/path-coverage': refuse(500, 'the shorter bars could not be read')}, {...withSma, path: true});
    await screen.findByTestId('chart');
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    await user.click(timeframe('D1'));
    expect(await screen.findByText('this file holds no bars at D1')).toBeTruthy();
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['this file holds no bars at D1']);
  });
});

// The settings box showed the fields of an indicator and nothing of the expression they stand
// for, so an indicator as set up could not be taken into an analysis or another expression.
describe('the expression in the settings box of an indicator', () => {
  const routes = {'/api/indicators': [sma], '/api/bars': bars, '/api/series': lines};
  const block = () => screen.getByRole('group', {name: 'Expression'});
  const shown = () => block().querySelector('code')!.textContent;
  const said = () => within(block()).getByRole('status').textContent;
  const copy = () => within(block()).getByRole('button', {name: 'Copy'});
  const asked = (calls: {path: string; body: unknown}[]) => calls.filter(c => c.path === '/api/series').map(c => (c.body as {items: {expr: string}[]}).items[0]!.expr);
  const settings = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole('button', {name: 'SMA(20)'}));

  it('follows each field as it is typed in, and is the text the chart then asks for', async () => {
    const {user, calls} = await open(routes, withSma);
    await settings(user);
    expect(shown()).toBe('SMA(20)');
    await user.type(screen.getByLabelText('Period'), '{Backspace}1');
    expect(shown()).toBe('SMA(21)');
    await user.type(screen.getByLabelText('Input'), 'H4');
    expect(shown()).toBe('SMA(21, H4)');
    // Nothing is applied yet: the chart has asked for the settings it was opened with.
    expect(asked(calls).at(-1)).toBe('SMA(20)');
    await user.click(screen.getByRole('button', {name: 'Apply'}));
    await waitFor(() => expect(asked(calls).at(-1)).toBe('SMA(21, H4)'));
    expect(shown()).toBe('SMA(21, H4)');
  });

  it('is copied by Copy, which says so until a field changes', async () => {
    const {user} = await open(routes, withSma);
    await settings(user);
    expect(said()).toBe('');
    await user.click(copy());
    await waitFor(() => expect(said()).toBe('Copied'));
    expect(await navigator.clipboard.readText()).toBe('SMA(20)');
    await user.type(screen.getByLabelText('Period'), '{Backspace}5');
    expect(said()).toBe('');
    await user.click(copy());
    await waitFor(() => expect(said()).toBe('Copied'));
    expect(await navigator.clipboard.readText()).toBe('SMA(25)');
  });

  it('is selected where the browser refuses the copy, and does not say Copied', async () => {
    const {user} = await open(routes, withSma);
    await settings(user);
    const refused = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('refused'));
    await user.click(copy());
    await waitFor(() => expect(said()).toBe('Selected. Copy it with the keyboard.'));
    expect(String(getSelection())).toBe('SMA(20)');
    refused.mockRestore();
  });

  it('is copied by Enter on Copy, which applies nothing', async () => {
    const {user, calls} = await open(routes, withSma);
    await settings(user);
    await user.type(screen.getByLabelText('Period'), '{Backspace}1');
    copy().focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(said()).toBe('Copied'));
    expect(await navigator.clipboard.readText()).toBe('SMA(21)');
    expect(asked(calls).at(-1)).toBe('SMA(20)');
  });

  it('is not shown for an expression, whose field is the expression', async () => {
    const {user} = await open(routes, {indicators: [{uid: 'e', id: 'expr', params: {}, expr: 'close > open'}]});
    await user.click(await screen.findByRole('button', {name: 'close > open'}));
    expect(screen.getByLabelText('Expression').tagName).toBe('INPUT');
    expect(screen.queryByRole('group', {name: 'Expression'})).toBeNull();
    expect(screen.queryByRole('button', {name: 'Copy'})).toBeNull();
  });
});

// An oscillator is read against its levels, and the chart drew none.
describe('the levels of an indicator on a chart', () => {
  const mfi: IndicatorInfo = {
    id: 'mfi',
    name: 'Money Flow Index',
    group: 'volume',
    pane: 'separate',
    input: 'high-low-close-volume',
    params: [
      {key: 'period', label: 'Period', type: 'integer', default: 14, min: 2, max: 1000},
      {key: 'overbought', label: 'Overbought', type: 'number', default: 80, min: 0, max: 100},
      {key: 'oversold', label: 'Oversold', type: 'number', default: 20, min: 0, max: 100},
    ],
    outputs: [{key: 'value', label: 'MFI', kind: 'number'}],
    levels: [{value: '$overbought', label: 'Overbought'}, {value: '$oversold', label: 'Oversold'}],
  };
  const below = (body: unknown) => ({
    items: (body as {items: {uid: string; expr: string}[]}).items.map(i => ({uid: i.uid, text: i.expr, pane: i.expr.startsWith('MFI') ? 'separate' : 'price', outputs: [{key: 'value', label: 'V', kind: 'number', values: column}]})),
    read,
  });
  const routes = {'/api/indicators': [mfi, sma], '/api/bars': bars, '/api/series': below};
  const levels = (uid: string) => given.last!.indicators.find(i => i.uid === uid)?.levels;

  it('are handed to the chart at the settings of the item, and follow a field when it is applied', async () => {
    const {user} = await open(routes, {indicators: [{uid: 'm', id: 'mfi', params: {period: 14, overbought: 80, oversold: 20}}]});
    await waitFor(() => expect(levels('m')).toEqual([{value: 80, label: 'Overbought'}, {value: 20, label: 'Oversold'}]));
    await user.click(screen.getByRole('button', {name: 'MFI(14, 80, 20)'}));
    await user.type(screen.getByLabelText('Overbought'), '{Backspace}{Backspace}90');
    // Typed and not applied: the chart is as it was.
    expect(levels('m')).toEqual([{value: 80, label: 'Overbought'}, {value: 20, label: 'Oversold'}]);
    await user.click(screen.getByRole('button', {name: 'Apply'}));
    await waitFor(() => expect(levels('m')).toEqual([{value: 90, label: 'Overbought'}, {value: 20, label: 'Oversold'}]));
  });

  it('are none for an indicator that declares none, and none for a typed expression', async () => {
    await open(routes, {indicators: [{uid: 's', id: 'sma', params: {period: 20}}, {uid: 'e', id: 'expr', params: {}, expr: 'MFI(14, 80, 20)'}]});
    await waitFor(() => expect(given.last!.indicators.map(i => i.uid)).toEqual(['s', 'e']));
    expect(levels('s')).toBeUndefined();
    expect(levels('e')).toBeUndefined();
  });
});

// A band was two lines with nothing between them.
describe('the shading of a band on a chart', () => {
  const bbands: IndicatorInfo = {
    id: 'bbands',
    name: 'Bollinger Bands',
    group: 'volatility',
    pane: 'price',
    input: 'price',
    params: [{key: 'period', label: 'Period', type: 'integer', default: 20, min: 2, max: 1000}],
    outputs: [
      {key: 'upper', label: 'Upper', kind: 'number'},
      {key: 'lower', label: 'Lower', kind: 'number'},
    ],
    fills: [{between: ['upper', 'lower']}],
  };
  const two = (body: unknown) => ({
    items: (body as {items: {uid: string; expr: string}[]}).items.map(i => ({
      uid: i.uid,
      text: i.expr,
      pane: 'price',
      outputs: [
        {key: 'upper', label: 'Upper', kind: 'number', values: column},
        {key: 'lower', label: 'Lower', kind: 'number', values: column},
      ],
    })),
    read,
  });
  const routes = {'/api/indicators': [bbands, sma], '/api/bars': bars, '/api/series': two};
  const fills = (uid: string) => given.last!.indicators.find(i => i.uid === uid)?.fills;

  it('is handed to the chart for an indicator picked from the list, and not for a typed expression', async () => {
    await open(routes, {indicators: [{uid: 'b', id: 'bbands', params: {period: 20}}, {uid: 's', id: 'sma', params: {period: 20}}, {uid: 'e', id: 'expr', params: {}, expr: 'BBANDS(20)'}]});
    await waitFor(() => expect(given.last!.indicators.map(i => i.uid)).toEqual(['b', 's', 'e']));
    expect(fills('b')).toEqual([{between: ['upper', 'lower']}]);
    expect(fills('s')).toBeUndefined();
    expect(fills('e')).toBeUndefined();
  });
});

// A line can be drawn ahead of the bar that holds it, or behind it, by a setting of its indicator.
describe('a line drawn ahead of its bar on a chart', () => {
  const cloud: IndicatorInfo = {
    id: 'cloud',
    name: 'Cloud',
    group: 'trend',
    pane: 'price',
    input: 'high-low-close',
    params: [{key: 'displacement', label: 'Displacement', type: 'integer', default: 26, min: 1, max: 200}],
    outputs: [
      {key: 'base', label: 'Base', kind: 'number'},
      {key: 'span', label: 'Span', kind: 'number', ahead: '$displacement'},
      {key: 'lagging', label: 'Lagging', kind: 'number', behind: '$displacement'},
      {key: 'under', label: 'Under', kind: 'number', hidden: true},
    ],
  };
  const three = (body: unknown) => ({
    items: (body as {items: {uid: string; expr: string}[]}).items.map(i => ({uid: i.uid, text: i.expr, pane: 'price', outputs: cloud.outputs.map(o => ({key: o.key, label: o.label, kind: 'number', values: column}))})),
    read,
  });
  const routes = {'/api/indicators': [cloud, sma], '/api/bars': bars, '/api/series': three};
  const shifts = (uid: string) => given.last!.indicators.find(i => i.uid === uid)?.outputs.map(o => o.shift);
  const keys = (uid: string) => given.last!.indicators.find(i => i.uid === uid)?.outputs.map(o => o.key);

  it('is handed to the chart with how far, at the settings of the item, and follows the field when it is applied', async () => {
    const {user} = await open(routes, {indicators: [{uid: 'c', id: 'cloud', params: {displacement: 26}}]});
    await waitFor(() => expect(shifts('c')).toEqual([undefined, 26, -26]));
    await user.click(screen.getByRole('button', {name: 'CLOUD(26)'}));
    await user.type(screen.getByLabelText('Displacement'), '{Backspace}{Backspace}10');
    // Typed and not applied: the chart is as it was.
    expect(shifts('c')).toEqual([undefined, 26, -26]);
    await user.click(screen.getByRole('button', {name: 'Apply'}));
    await waitFor(() => expect(shifts('c')).toEqual([undefined, 10, -10]));
  });

  it('is at its own bar for a typed expression, which has its lines only', async () => {
    await open(routes, {indicators: [{uid: 'e', id: 'expr', params: {}, expr: 'CLOUD(26)'}]});
    await waitFor(() => expect(given.last!.indicators.map(i => i.uid)).toEqual(['e']));
    expect(shifts('e')).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('leaves an output its file keeps off the chart out of what it draws, where a typed expression draws every line it has', async () => {
    await open(routes, {
      indicators: [
        {uid: 'c', id: 'cloud', params: {displacement: 26}},
        {uid: 'e', id: 'expr', params: {}, expr: 'CLOUD(26)'},
      ],
    });
    await waitFor(() => expect(keys('c')).toEqual(['base', 'span', 'lagging']));
    expect(keys('e')).toEqual(['base', 'span', 'lagging', 'under']);
  });
});

// A setting that is a date and time had no field of its own, and an expression reads one only in quotes.
describe('a date and time among the settings of an indicator', () => {
  const since: IndicatorInfo = {...sma, id: 'since', name: 'Since', params: [{key: 'from', label: 'From', type: 'time', default: '2026-01-01 00:00'}, ...sma.params]};
  const routes = {'/api/indicators': [since], '/api/bars': bars, '/api/series': lines};
  const asked = (calls: {path: string; body: unknown}[]) => calls.filter(c => c.path === '/api/series').map(c => (c.body as {items: {expr: string}[]}).items[0]!.expr);
  const shown = () => screen.getByRole('group', {name: 'Expression'}).querySelector('code')!.textContent;
  const field = () => screen.getByLabelText('From') as HTMLInputElement;

  it('is written in quotes in what the chart asks for, at its default where the chart was saved without it', async () => {
    const {calls} = await open(routes, {indicators: [{uid: 's', id: 'since', params: {period: 20}}]});
    await waitFor(() => expect(asked(calls).at(-1)).toBe("SINCE('2026-01-01 00:00', 20)"));
  });

  it('has a field for a date and a time, which the expression follows and Apply sends', async () => {
    const {user, calls} = await open(routes, {indicators: [{uid: 's', id: 'since', params: {from: '2026-10-01 09:30', period: 20}}]});
    await waitFor(() => expect(asked(calls).at(-1)).toBe("SINCE('2026-10-01 09:30', 20)"));
    await user.click(await screen.findByRole('button', {name: 'SMA(20)'}));
    expect(field().type).toBe('datetime-local');
    expect(field().value).toBe('2026-10-01T09:30');
    // What the page writes into the field has the letter between its halves, as a field of this
    // kind is written. This reads what was written, since the page here also takes a space.
    expect(field().getAttribute('value')).toBe('2026-10-01T09:30');
    fireEvent.change(field(), {target: {value: '2026-11-02T14:05'}});
    expect(field().value).toBe('2026-11-02T14:05');
    expect(shown()).toBe("SINCE('2026-11-02 14:05', 20)");
    // Typed and not applied: the chart has asked for what it was opened with.
    expect(asked(calls).at(-1)).toBe("SINCE('2026-10-01 09:30', 20)");
    await user.click(screen.getByRole('button', {name: 'Apply'}));
    await waitFor(() => expect(asked(calls).at(-1)).toBe("SINCE('2026-11-02 14:05', 20)"));
  });
});
