import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {
  Calendar,
  type CalendarSpec,
  inferTimeframe,
  parseBarsCsv,
  resample,
  type SessionBars,
  type Timeframe,
} from '../src/index.ts';

// The derived sample bars (scripts/build-sample-bars.ts): D1 for the whole history, H1 for a
// year, M30 to M1 for three months. Each longer file must be exactly what the app builds from
// a shorter one over the days they share.

const repo = new URL('../../../', import.meta.url);
const spec = (id: string) => JSON.parse(readFileSync(new URL(`calendars/${id}.json`, repo), 'utf8')) as CalendarSpec;

const FILES: Record<string, Partial<Record<Timeframe, string>>> = {
  AUDUSD: {
    D1: 'AUDUSD-D1-2003-08-to-2026-10',
    H4: '',
    H1: 'AUDUSD-H1-2025-11-to-2026-10',
    M30: 'AUDUSD-M30-2026-08-to-2026-10',
    M15: 'AUDUSD-M15-2026-08-to-2026-10',
    M5: 'AUDUSD-M5-2026-08-to-2026-10',
    M1: 'AUDUSD-M1-2026-08-to-2026-10',
  },
  XAUUSD: {
    D1: 'XAUUSD-D1-2003-05-to-2026-10',
    H4: '',
    H1: 'XAUUSD-H1-2025-11-to-2026-10',
    M30: 'XAUUSD-M30-2026-08-to-2026-10',
    M15: 'XAUUSD-M15-2026-08-to-2026-10',
    M5: 'XAUUSD-M5-2026-08-to-2026-10',
    M1: 'XAUUSD-M1-2026-08-to-2026-10',
  },
};
const CALENDARS: Record<string, Calendar> = {
  AUDUSD: new Calendar(spec('fx-new-york')),
  XAUUSD: new Calendar(spec('metals-new-york')),
};

const cache = new Map<string, ReturnType<typeof parseBarsCsv>>();
function load(name: string) {
  let parsed = cache.get(name);
  if (!parsed) {
    parsed = parseBarsCsv(readFileSync(new URL(`fixtures/bars/${name}.csv`, repo), 'utf8'));
    cache.set(name, parsed);
  }
  return parsed;
}

/** The file's bars at its own timeframe, with trading days attached. */
function own(symbol: string, tf: Timeframe): SessionBars {
  return resample(load(FILES[symbol]![tf]!).bars, CALENDARS[symbol]!, tf).bars;
}

function within(bars: SessionBars, first: number, last: number): SessionBars {
  const keep = bars.d.map(d => d >= first && d <= last);
  const pick = <T>(xs: T[]) => xs.filter((_, i) => keep[i]);
  return {t: pick(bars.t), o: pick(bars.o), h: pick(bars.h), l: pick(bars.l), c: pick(bars.c), v: pick(bars.v), d: pick(bars.d)};
}

const pairs: [Timeframe, Timeframe][] = [
  ['M1', 'M5'],
  ['M1', 'M15'],
  ['M1', 'M30'],
  ['M30', 'H1'],
  ['H1', 'D1'],
];

describe.each(Object.keys(FILES))('derived sample bars for %s', symbol => {
  it('import cleanly and are recognised at their own timeframe', () => {
    for (const [tf, name] of Object.entries(FILES[symbol]!)) {
      if (!name) continue;
      const {symbol: read, bars, report} = load(name);
      expect(read).toBe(symbol);
      expect(report.rows).toBe(report.bars);
      expect(report.inconsistentOhlc + report.negativeVolume + report.outOfOrder).toBe(0);
      expect(inferTimeframe(bars.t)).toBe(tf);
      expect(inferTimeframe(bars.t.slice(0, 60))).toBe(tf); // what the server reads from a file's head
    }
  });

  it.each(pairs)('%s resampled to %s matches the longer file over the days they share', (from, to) => {
    const source = own(symbol, from);
    const built = resample(load(FILES[symbol]![from]!).bars, CALENDARS[symbol]!, to).bars;
    const expected = within(own(symbol, to), source.d[0]!, source.d[source.d.length - 1]!);
    expect(built.t.length).toBeGreaterThan(0);
    expect(built).toEqual(expected);
  });

  it('agree with the raw March file, which was cut from the same history', () => {
    const raw = resample(load(`${symbol}-2026-03`).bars, CALENDARS[symbol]!, 'H1').bars;
    // The raw file ends at the end of March UTC, part way through 1 April's trading day.
    const days = within(raw, 20260302, 20260331);
    expect(days.d.length).toBeGreaterThan(400);
    expect(days).toEqual(within(own(symbol, 'H1'), 20260302, 20260331));
  });

  it('count a longer bar as outside the session only when the market is shut for all of it', () => {
    // Over the year to 30 October 2026: [labelled instant only, whole period] per timeframe.
    // Gold's D1 bars are labelled 17:00 New York, inside its daily break, so every one looks
    // shut by its label. AUDUSD trades a few Asian hours on 25 December and 1 January, which
    // the FX calendar keeps as holidays: ten hours, one whole trading day.
    const expected: Record<string, Record<'H1' | 'D1', [number, number]>> = {
      AUDUSD: {H1: [10, 10], D1: [1, 1]},
      XAUUSD: {H1: [0, 0], D1: [257, 0]},
    };
    for (const tf of ['H1', 'D1'] as const) {
      const {bars} = load(FILES[symbol]![tf]!);
      const from = bars.t.findIndex(t => t >= Date.UTC(2025, 10, 1) / 1000);
      const year = {t: bars.t.slice(from), o: bars.o.slice(from), h: bars.h.slice(from), l: bars.l.slice(from), c: bars.c.slice(from), v: bars.v.slice(from)};
      const asLabelled = resample(year, CALENDARS[symbol]!, tf).outsideSession;
      const throughout = resample(year, CALENDARS[symbol]!, tf, tf).outsideSession;
      expect([asLabelled, throughout]).toEqual(expected[symbol]![tf]);
    }
  });

  it('cover whole trading days on weekdays only', () => {
    const daily = own(symbol, 'D1');
    const weekdays = new Set(daily.d.map(d => new Date(Date.UTC(Math.floor(d / 10000), (Math.floor(d / 100) % 100) - 1, d % 100)).getUTCDay()));
    expect([...weekdays].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(own(symbol, 'M1').d[0]).toBe(20260803);
    expect(own(symbol, 'H1').d[0]).toBe(20251103);
    expect(daily.d[daily.d.length - 1]).toBe(20261030);
  });
});
