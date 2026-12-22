import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {loadDocs, readSaved, saveDocs} from '../src/model.ts';

// The tabs are saved in the browser and read back as the page starts. What is read was once
// taken as it was, so a tab this build could not draw left an empty page on every start.

const chart = {kind: 'chart', uid: 'c1', dataset: 'A', calendar: 'utc', timeframe: 'H1', indicators: [{uid: 'i1', id: 'rsi', params: {period: 14}}], path: true};
const event = {kind: 'event', uid: 'e1', datasets: ['A', 'B'], timeframe: 'M15', condition: 'close > SMA(20)', horizons: [1, 5, 20], simulations: 999, seed: 1, from: 20260801, to: 20261030};
const season = {kind: 'season', uid: 's1', dataset: 'A', calendar: 'utc', timeframe: 'H1', simulations: 9999, seed: 1};
const portfolio = {kind: 'portfolio', uid: 'p1', holdings: [{dataset: 'A', weight: 0.5}]};

describe('the saved tabs, as they are read', () => {
  it('gives back a good list as it is', () => {
    expect(readSaved({docs: [chart, event, season], active: 'e1'})).toEqual({docs: [chart, event, season], active: 'e1', unknownTabs: []});
  });

  it('does not show a tab of a kind this build does not know, and keeps it', () => {
    const read = readSaved({docs: [portfolio, season], active: 'p1'});
    expect(read.docs).toEqual([season]);
    expect(read.unknownTabs).toEqual([portfolio]);
    // The tab that was open cannot be shown, so the first that can is.
    expect(read.active).toBe('s1');
  });

  it('drops a tab of a known kind with a field missing or of the wrong type', () => {
    const {horizons: _h, ...noHorizons} = event;
    const {dataset: _d, ...noDataset} = chart;
    const damaged = [
      noHorizons,
      noDataset,
      {...season, simulations: '9999'},
      {...season, uid: 7},
      {...chart, timeframe: 'H3'},
      {...chart, indicators: 'rsi'},
      {...event, datasets: []},
      {...event, datasets: ['A', 3]},
      {...event, horizons: [1, '5']},
      {...event, condition: null},
      {...season, seed: null},
      null,
      'chart',
      [chart],
      {uid: 'x'},
    ];
    const read = readSaved({docs: [...damaged, season], active: 's1'});
    expect(read.docs).toEqual([season]);
    expect(read.unknownTabs).toEqual([]);
  });

  it('clears a bound that is not a day, and keeps one that is', () => {
    const bounds = (from: unknown, to: unknown) => {
      const [doc] = readSaved({docs: [{...season, from, to}], active: null}).docs;
      return [doc!.from, doc!.to];
    };
    // 20911 is 0002-09-11: what a date field once saved while 2026 was being typed.
    expect(bounds(20911, 20261030)).toEqual([undefined, 20261030]);
    expect(bounds('2026-08-01', null)).toEqual([undefined, undefined]);
    expect(bounds(20261301, 20260832)).toEqual([undefined, undefined]);
    expect(bounds(20260801.5, 18991231)).toEqual([undefined, undefined]);
    expect(bounds(19000101, 20260229)).toEqual([19000101, 20260229]);
    const [charted] = readSaved({docs: [{...chart, from: 20911}], active: null}).docs;
    expect(charted!.from).toBeUndefined();
  });

  it('leaves out a damaged item of a chart and keeps the chart', () => {
    const good = chart.indicators[0]!;
    const [doc] = readSaved({docs: [{...chart, indicators: [good, {uid: 'i2', id: 'sma'}, null, {uid: 'i3', id: 'ema', params: {period: [20]}}, {uid: 'i4', id: 'expr', params: {}, expr: 'close > open'}]}], active: null}).docs;
    expect(doc!.kind === 'chart' && doc!.indicators.map(i => i.uid)).toEqual(['i1', 'i4']);
  });

  it('keeps the first of two tabs with one id', () => {
    expect(readSaved({docs: [season, {...chart, uid: 's1'}], active: 's1'}).docs).toEqual([season]);
  });

  it('opens the first tab when the one that was open is not there', () => {
    expect(readSaved({docs: [chart, season], active: 'gone'}).active).toBe('c1');
    expect(readSaved({docs: [chart, season], active: 4}).active).toBe('c1');
    expect(readSaved({docs: [], active: 'gone'}).active).toBeNull();
  });

  it('starts with no tabs when what was saved is not a list of tabs', () => {
    for (const saved of [null, undefined, 4, 'tabs', [], {}, {docs: 'none'}, {docs: {}}]) expect(readSaved(saved), JSON.stringify(saved)).toEqual({docs: [], active: null, unknownTabs: []});
  });
});

describe('the saved tabs, in the browser', () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal('localStorage', {getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v)});
  });
  afterEach(() => vi.unstubAllGlobals());

  it('saves a tab of an unknown kind again as it was, so that a build that knows it finds it', () => {
    kept.set('latticine.docs.v2', JSON.stringify({docs: [portfolio, season], active: 'p1'}));
    const read = loadDocs();
    expect(read.docs).toEqual([season]);
    saveDocs([...read.docs, chart as never], 'c1', read.unknownTabs);
    expect(JSON.parse(kept.get('latticine.docs.v2')!)).toEqual({docs: [season, chart, portfolio], active: 'c1'});
    expect(loadDocs()).toEqual({docs: [season, chart], active: 'c1', unknownTabs: [portfolio]});
  });

  it('reads the charts saved before tabs had a kind', () => {
    const {kind: _kind, ...old} = chart;
    kept.set('latticine.charts.v1', JSON.stringify({docs: [old, {uid: 'broken'}], active: 'c1'}));
    expect(loadDocs()).toEqual({docs: [chart], active: 'c1', unknownTabs: []});
  });

  it('starts with no tabs when what was saved cannot be read', () => {
    kept.set('latticine.docs.v2', '{"docs": [');
    expect(loadDocs()).toEqual({docs: [], active: null, unknownTabs: []});
  });
});
