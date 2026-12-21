import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {Calendar, type CalendarSpec, defaultCalendarFor, inferTimeframe, parseBarsCsv, resample, shutThroughout, titleCase, tzOffsetMs} from '../src/index.ts';

const repo = new URL('../../../', import.meta.url);
const spec = (id: string) => JSON.parse(readFileSync(new URL(`exchanges/${id}.json`, repo), 'utf8')) as CalendarSpec;
const fixture = (name: string) => readFileSync(new URL(`fixtures/bars/${name}`, repo), 'utf8');

const fx = new Calendar(spec('fx-new-york'));
const metals = new Calendar(spec('metals-new-york'));
const utc = new Calendar(spec('utc'));
const at = (iso: string) => Date.parse(iso);

describe('time zones', () => {
  it('follows New York daylight saving', () => {
    expect(tzOffsetMs(at('2026-03-06T12:00:00Z'), 'America/New_York')).toBe(-5 * 3_600_000);
    expect(tzOffsetMs(at('2026-03-09T12:00:00Z'), 'America/New_York')).toBe(-4 * 3_600_000);
    expect(tzOffsetMs(at('2026-03-09T12:00:00Z'), 'UTC')).toBe(0);
  });
});

describe('calendars', () => {
  it('names a 17:00 trading day by the date it ends on, across the clock change', () => {
    // Sunday 8 March 2026 17:00 New York is 21:00 UTC (clocks went forward that morning).
    expect(fx.tradingDay(at('2026-03-08T21:00:00Z'))).toBe(20260309);
    expect(fx.tradingDay(at('2026-03-08T20:59:00Z'))).toBe(20260308);
    // Friday 6 March 17:00 New York was 22:00 UTC.
    expect(fx.tradingDay(at('2026-03-06T21:59:00Z'))).toBe(20260306);
    expect(utc.tradingDay(at('2026-03-06T23:59:00Z'))).toBe(20260306);
  });

  it('opens FX on Sunday 17:00 and closes it on Friday 17:00 New York', () => {
    expect(fx.isOpen(at('2026-03-08T20:59:00Z'))).toBe(false);
    expect(fx.isOpen(at('2026-03-08T21:00:00Z'))).toBe(true);
    expect(fx.isOpen(at('2026-03-06T21:59:00Z'))).toBe(true);
    expect(fx.isOpen(at('2026-03-06T22:00:00Z'))).toBe(false);
    expect(fx.isOpen(at('2026-03-07T12:00:00Z'))).toBe(false);
  });

  it('pauses metals 17:00 to 18:00 New York and opens them Sunday 18:00', () => {
    expect(metals.isOpen(at('2026-03-10T21:30:00Z'))).toBe(false);
    expect(metals.isOpen(at('2026-03-10T22:00:00Z'))).toBe(true);
    expect(metals.isOpen(at('2026-03-08T21:30:00Z'))).toBe(false);
    expect(metals.isOpen(at('2026-03-08T22:00:00Z'))).toBe(true);
  });

  it('applies holidays and the 24 December early close', () => {
    expect(metals.isOpen(at('2025-12-24T18:44:00Z'))).toBe(true); // 13:44 New York
    expect(metals.isOpen(at('2025-12-24T18:45:00Z'))).toBe(false);
    expect(metals.isOpen(at('2025-12-25T15:00:00Z'))).toBe(false);
    expect(fx.isOpen(at('2026-01-01T15:00:00Z'))).toBe(false);
    expect(fx.isOpen(at('2026-01-01T22:05:00Z'))).toBe(true); // 2 January's session
  });

  it('picks a default calendar from the symbol', () => {
    const specs = [spec('fx-new-york'), spec('metals-new-york'), spec('utc')];
    expect(defaultCalendarFor('AUDUSD', specs)).toBe('fx-new-york');
    expect(defaultCalendarFor('XAUUSD', specs)).toBe('metals-new-york');
    expect(defaultCalendarFor('SOMETHING', specs)).toBe('utc');
  });
});

describe('importing the sample files', () => {
  it('reads AUDUSD and drops its placeholder rows', () => {
    const {symbol, bars, report} = parseBarsCsv(fixture('AUDUSD-2026-03.csv'));
    expect(symbol).toBe('AUDUSD');
    expect(report.rows).toBe(31_793);
    expect(report.placeholders).toBe(3);
    expect(report.malformed).toBe(0);
    expect(report.duplicates).toBe(0);
    expect(report.outOfOrder).toBe(0);
    expect(bars.t.length).toBe(31_790);
    expect(new Date(bars.t[0]! * 1000).toISOString()).toBe('2026-03-01T22:00:00.000Z');
  });

  it('reads XAUUSD with its mixed line endings', () => {
    const {symbol, bars, report} = parseBarsCsv(fixture('XAUUSD-2026-03.csv'));
    expect(symbol).toBe('XAUUSD');
    expect(report.rows).toBe(30_476);
    expect(report.malformed).toBe(0);
    expect(bars.t.length).toBe(30_476);
  });

  it('counts rows it cannot use and keeps the rest', () => {
    const text = [
      '<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>',
      'X,20260302,000100,1,2,0.5,1.5,10',
      'X,20260302,000000,1,1,1,1,5',
      'X,20260302,000100,9,9,9,9,9',
      'X,20260302,00,0,0,0,0,0',
      'X,20260302,000200,1,1,1,1,1X,20260302,000300,1,1,1,1,1',
      'X,20260302,000300,1,0.9,1,1,-4',
    ].join('\r\n');
    const {bars, report} = parseBarsCsv(text);
    expect(report).toMatchObject({rows: 6, placeholders: 1, malformed: 1, outOfOrder: 1, duplicates: 1, inconsistentOhlc: 1, negativeVolume: 1});
    expect(report.malformedLines).toEqual([6]);
    expect(bars.t.map(t => new Date(t * 1000).toISOString().slice(11, 16))).toEqual(['00:00', '00:01', '00:03']);
    expect(bars.o[1]).toBe(1); // the first of the two 00:01 bars is kept
  });
});

describe('resampling', () => {
  const audusd = parseBarsCsv(fixture('AUDUSD-2026-03.csv')).bars;

  it('builds one daily bar per FX trading day', () => {
    const {bars, outsideSession} = resample(audusd, fx, 'D1');
    // 2 to 31 March, then the start of 1 April's session, which opens on 31 March at 17:00 New York.
    expect(bars.d[0]).toBe(20260302);
    expect(bars.d.at(-1)).toBe(20260401);
    expect(bars.t.length).toBe(23);
    expect(new Date(bars.t[0]! * 1000).toISOString()).toBe('2026-03-01T22:00:00.000Z');
    expect(new Date(bars.t[5]! * 1000).toISOString()).toBe('2026-03-08T21:00:00.000Z');
    expect(outsideSession).toBe(0);
  });

  it('keeps every source bar when aggregating', () => {
    for (const timeframe of ['M5', 'H1', 'H4', 'D1'] as const) {
      const {bars} = resample(audusd, fx, timeframe);
      expect(bars.v.reduce((a, b) => a + b, 0)).toBeCloseTo(audusd.v.reduce((a, b) => a + b, 0), -3);
      expect(Math.max(...bars.h)).toBe(Math.max(...audusd.h));
      expect(Math.min(...bars.l)).toBe(Math.min(...audusd.l));
    }
  });

  it('starts H4 bars at 17:00 New York in winter and summer', () => {
    const {bars} = resample(audusd, fx, 'H4');
    const hours = new Set(bars.t.map(t => new Date(fx.local(t * 1000)).getUTCHours()));
    expect([...hours].sort((a, b) => a - b)).toEqual([1, 5, 9, 13, 17, 21]);
  });

  it('gives UTC daily bars on Sundays where the 17:00 calendar has none', () => {
    const {bars} = resample(audusd, utc, 'D1');
    expect(bars.d).toContain(20260301);
  });
});

describe('one-second bars', () => {
  // 90 one-second bars from Tuesday 3 March 2026 16:59:15 New York (21:59:15 UTC), stepping up
  // by 0.01 a second, so each bar's prices say which second it is.
  const rows = ['<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>'];
  for (let s = 0; s < 90; s++) {
    const when = new Date(Date.UTC(2026, 2, 3, 21, 59, 15 + s));
    const time = when.toISOString().slice(11, 19).replaceAll(':', '');
    const p = (2900 + s / 100).toFixed(2);
    rows.push(['XAUUSD', '20260303', time, p, p, p, p, '1'].join(','));
  }
  const {bars} = parseBarsCsv(rows.join('\n'));

  it('are read to the second and recognised as S1', () => {
    expect(bars.t).toHaveLength(90);
    expect(bars.t[1]! - bars.t[0]!).toBe(1);
    expect(inferTimeframe(bars.t)).toBe('S1');
    expect(inferTimeframe(bars.t.filter((_, i) => i % 5 === 0))).toBe('S5');
  });

  it('build 15-second and one-minute bars counted from the trading day', () => {
    const s15 = resample(bars, utc, 'S15', 'S1').bars;
    expect(s15.t.map(t => t % 15)).toEqual(s15.t.map(() => 0));
    expect(s15.o[0]).toBe(2900);
    expect(s15.c[0]).toBe(2900.14);
    const m1 = resample(bars, utc, 'M1', 'S1').bars;
    // 16:59:15 to 16:59:59 New York, then 17:00:00 to 17:00:44.
    expect(m1.t.map(t => new Date(t * 1000).toISOString().slice(11, 19))).toEqual(['21:59:00', '22:00:00']);
    expect([m1.o[1], m1.h[1], m1.l[1], m1.c[1], m1.v[1]]).toEqual([2900.45, 2900.89, 2900.45, 2900.89, 45]);
  });

  it('inside gold\'s daily pause are counted outside the session', () => {
    // The first 45 seconds fall before 17:00 New York; the other 45 fall in the pause.
    expect(resample(bars, metals, 'M1', 'S1').outsideSession).toBe(45);
    expect(shutThroughout(metals, at('2026-03-03T22:00:30Z'), 1)).toBe(true);
    expect(shutThroughout(metals, at('2026-03-03T21:59:30Z'), 1)).toBe(false);
    // A minute bar that opens in the last open minute is not shut throughout.
    expect(shutThroughout(metals, at('2026-03-03T21:59:00Z'), 60)).toBe(false);
  });
});

describe('Title Case', () => {
  it('capitalises each word but the small ones inside, and leaves acronyms and names alone', () => {
    expect(titleCase('balance of power')).toBe('Balance of Power');
    expect(titleCase('trending at')).toBe('Trending At');
    expect(titleCase('the end of the day')).toBe('The End of the Day');
    expect(titleCase('on-balance volume')).toBe('On-Balance Volume');
    expect(titleCase('Accumulation/distribution line')).toBe('Accumulation/Distribution Line');
    expect(titleCase('%K period')).toBe('%K Period');
    expect(titleCase("Wilder's smoothed moving average")).toBe("Wilder's Smoothed Moving Average");
    expect(titleCase('McGinley dynamic vs RSI')).toBe('McGinley Dynamic vs RSI');
    expect(titleCase('FX, New York 17:00 day')).toBe('FX, New York 17:00 Day');
    expect(titleCase('copy (of it)')).toBe('Copy (of It)');
    expect(titleCase('Mean, events')).toBe('Mean, Events');
    expect(titleCase('the shift: a random filter')).toBe('The Shift: A Random Filter');
  });

  it('takes a long run of punctuation in one pass', () => {
    const run = ','.repeat(60_000);
    const started = performance.now();
    expect(titleCase(`mean ${run}x of events`)).toBe(`Mean ${run}x of Events`);
    expect(titleCase(`(${run}the) end`)).toBe(`(${run}the) End`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
