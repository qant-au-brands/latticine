import {describe, expect, it} from 'vitest';
import {generateCsv} from '../../../scripts/generate-bars.ts';
import {BarReader, emptyBars, parseBarsCsv} from '../src/index.ts';

const HEADER = '<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>';
const one = (row: string) => parseBarsCsv(`${HEADER}\n${row}\n`);
const iso = (t: number | undefined) => (t === undefined ? undefined : new Date(t * 1000).toISOString().slice(0, 19));

describe('rows the importer refuses', () => {
  // Each of these was once read as a good bar: the date or time rolled over into the next unit,
  // a blank price became zero, and a hexadecimal one became a number.
  const refused: [string, string][] = [
    ['a day that does not exist', 'X,20260230,000000,1,2,0.5,1.5,10'],
    ['29 February in a year that has none', 'X,20260229,000000,1,2,0.5,1.5,10'],
    ['a month that does not exist', 'X,20261345,000000,1,2,0.5,1.5,10'],
    ['a month of zero', 'X,20260010,000000,1,2,0.5,1.5,10'],
    ['an hour, minute and second that do not exist', 'X,20260302,256199,1,2,0.5,1.5,10'],
    ['minute 60', 'X,20260302,096000,1,2,0.5,1.5,10'],
    ['second 60', 'X,20260302,09:30:60,1,2,0.5,1.5,10'],
    ['hour 24', 'X,20260302,24:00,1,2,0.5,1.5,10'],
    ['a year of two digits', 'X,00260302,000000,1,2,0.5,1.5,10'],
    ['a date of seven digits', 'X,2026032,000000,1,2,0.5,1.5,10'],
    ['an empty open', 'X,20260302,000000,,2,0.5,1.5,10'],
    ['an empty close', 'X,20260302,000000,1,2,0.5,,10'],
    ['an open in hexadecimal', 'X,20260302,000000,0x10,20,0.5,1.5,10'],
    ['a price with a word in it', 'X,20260302,000000,1.5abc,2,0.5,1.5,10'],
    ['a negative price', 'X,20260302,000000,1,2,-0.5,1.5,10'],
    ['one price of zero', 'X,20260302,000000,1,2,0.5,0,10'],
    ['an infinite price', 'X,20260302,000000,Infinity,2,0.5,1.5,10'],
    ['a volume in hexadecimal', 'X,20260302,000000,1,2,0.5,1.5,0x10'],
  ];
  it.each(refused)('%s', (_name, row) => {
    const {bars, report} = one(row);
    expect(bars.t).toEqual([]);
    expect(report).toMatchObject({rows: 1, bars: 0, malformed: 1, placeholders: 0, inconsistentOhlc: 0, notYearFirst: 0});
    expect(report.malformedLines).toEqual([2]);
  });

  it.each([
    ['day first', 'X,21/12/2026,000000,1,2,0.5,1.5,10'],
    ['month first', 'X,12/21/2026,000000,1,2,0.5,1.5,10'],
    ['day first with hyphens', 'X,21-12-2026,000000,1,2,0.5,1.5,10'],
    ['day first with one digit', 'X,2.3.2026,000000,1,2,0.5,1.5,10'],
  ])('a date written %s is not read as year first, and is counted', (_name, row) => {
    const {bars, report} = one(row);
    expect(bars.t).toEqual([]);
    expect(report).toMatchObject({rows: 1, bars: 0, malformed: 1, notYearFirst: 1});
  });

  it('keeps the good rows of a file and names the lines it dropped', () => {
    const {bars, report} = parseBarsCsv(
      [HEADER, 'X,20260302,000000,1,2,0.5,1.5,10', 'X,20260230,000100,1,2,0.5,1.5,10', 'X,20260302,000200,1,2,0.5,,10', 'X,03/02/2026,000300,1,2,0.5,1.5,10', 'X,20260302,000400,1,2,0.5,1.5,10'].join('\n'),
    );
    expect(report).toMatchObject({rows: 5, bars: 2, malformed: 3, notYearFirst: 1});
    expect(report.malformedLines).toEqual([3, 4, 5]);
    expect(bars.t.map(iso)).toEqual(['2026-03-02T00:00:00', '2026-03-02T00:04:00']);
    expect(bars.c.every(c => c > 0)).toBe(true);
  });

  it('still counts a row of zero prices as a placeholder, not as malformed', () => {
    expect(one('X,20260314,00,0,0,0,0,0').report).toMatchObject({rows: 1, bars: 0, placeholders: 1, malformed: 0});
  });
});

describe('dates, times and numbers the importer reads', () => {
  it.each([
    ['yyyymmdd and hhmmss', 'X,20260302,093015,1,2,0.5,1.5,10', '2026-03-02T09:30:15'],
    ['a time with its leading zeros dropped', 'X,20260302,93015,1,2,0.5,1.5,10', '2026-03-02T09:30:15'],
    ['a time of 0', 'X,20260302,0,1,2,0.5,1.5,10', '2026-03-02T00:00:00'],
    ['hyphens and colons', 'X,2026-03-02,09:30:15,1,2,0.5,1.5,10', '2026-03-02T09:30:15'],
    ['slashes, year first', 'X,2026/03/02,09:30:15,1,2,0.5,1.5,10', '2026-03-02T09:30:15'],
    ['full stops, year first', 'X,2026.03.02,09:30:15,1,2,0.5,1.5,10', '2026-03-02T09:30:15'],
    ['a month and day of one digit, year first', 'X,2026-3-2,09:30:15,1,2,0.5,1.5,10', '2026-03-02T09:30:15'],
    ['hours and minutes with a colon', 'X,20260302,09:30,1,2,0.5,1.5,10', '2026-03-02T09:30:00'],
    ['an hour of one digit with a colon', 'X,20260302,9:30,1,2,0.5,1.5,10', '2026-03-02T09:30:00'],
    ['29 February in a leap year', 'X,20240229,235959,1,2,0.5,1.5,10', '2024-02-29T23:59:59'],
    ['a date long ago', 'X,18960526,000000,1,2,0.5,1.5,10', '1896-05-26T00:00:00'],
  ])('%s', (_name, row, expected) => {
    const {bars, report} = one(row);
    expect(report).toMatchObject({bars: 1, malformed: 0, notYearFirst: 0});
    expect(iso(bars.t[0])).toBe(expected);
  });

  it('reads plain decimals, with spaces around them, a bare point or an exponent', () => {
    const {bars, report} = one('X,20260302,000000, 1.25 ,2.,.5,1.5e0,1.2e3');
    expect(report).toMatchObject({bars: 1, malformed: 0});
    expect([bars.o[0], bars.h[0], bars.l[0], bars.c[0], bars.v[0]]).toEqual([1.25, 2, 0.5, 1.5, 1200]);
  });

  it('reads an empty volume as zero and still counts a negative one', () => {
    expect(one('X,20260302,000000,1,2,0.5,1.5,')).toMatchObject({bars: {v: [0]}, report: {bars: 1, malformed: 0}});
    expect(one('X,20260302,000000,1,2,0.5,1.5,-4').report).toMatchObject({bars: 1, malformed: 0, negativeVolume: 1});
  });

  it('takes a long run of digits in one pass', () => {
    const started = performance.now();
    expect(one(`X,20260302,000000,${'1'.repeat(200_000)}x,2,0.5,1.5,10`).report.malformed).toBe(1);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('reading a file a block at a time', () => {
  /** The text read through one reader, in blocks of whole lines cut after the lines numbered in `cuts`. */
  const inBlocks = (text: string, cuts: number[]) => {
    const ends: number[] = [];
    let at = -1;
    for (let line = 1; (at = text.indexOf('\n', at + 1)) !== -1; line++) if (cuts.includes(line)) ends.push(at + 1);
    const reader = new BarReader();
    const bars = emptyBars();
    let from = 0;
    for (const end of [...ends, text.length]) {
      if (end === from && from > 0) continue;
      const block = reader.push(text.slice(from, end));
      for (const key of ['t', 'o', 'h', 'l', 'c', 'v'] as const) bars[key].push(...block[key]);
      from = end;
    }
    if (reader.report.outOfOrder > 0) {
      const order = reader.order(bars.t);
      for (const key of ['t', 'o', 'h', 'l', 'c', 'v'] as const) bars[key] = Array.from(order, i => bars[key][i]!);
    }
    return {symbol: reader.symbol, bars, report: reader.report};
  };

  /** A small seeded source of whole numbers below `n`, so a failing cut can be found again. */
  const below = (seed: number) => {
    let state = seed >>> 0;
    return (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
  };

  const rows = (count: number, from = 0) =>
    Array.from({length: count}, (_, i) => `X,20260302,${String(Math.floor((from + i) / 60)).padStart(2, '0')}:${String((from + i) % 60).padStart(2, '0')},1,2,0.5,1.5,${i}`);

  const files: [string, string][] = [
    ['a generated file with every kind of refused row', generateCsv({bars: 600, seed: 5, faults: true}).text],
    ['rows out of time order, with times seen twice', `${[HEADER, ...rows(40, 100), ...rows(30, 0), ...rows(50, 90)].join('\n')}\n`],
    ['bars for one time next to each other', `${[HEADER, ...rows(5), ...rows(5, 4), ...rows(5, 8)].join('\n')}\n`],
    ['two-character line endings, blank lines and no line ending at the end', [HEADER, ...rows(20), '', '', ...rows(20, 20), 'X,20260230,00:00,1,2,0.5,1.5,1', ...rows(5, 40)].join('\r\n')],
    ['filler rows, a negative volume and a high below the low', `${[HEADER, 'X,20260302,00:00,0,0,0,0,0', ...rows(10, 1), 'X,20260302,00:20,1,0.4,0.5,1.5,-3'].join('\n')}\n`],
    ['a header and nothing else', `${HEADER}\n`],
  ];

  it.each(files)('gives the bars and report of the whole read wherever the cuts fall: %s', (_name, text) => {
    const whole = parseBarsCsv(text);
    const lines = text.split('\n').length;
    const pick = below(11);
    for (let trial = 0; trial < 40; trial++) {
      const cuts = Array.from({length: 1 + pick(6)}, () => 1 + pick(lines));
      expect(inBlocks(text, cuts), `cut after lines ${cuts.join(', ')}`).toEqual(whole);
    }
    // And a block for every line.
    expect(inBlocks(text, Array.from({length: lines}, (_, i) => i + 1))).toEqual(whole);
  });

  it('drops a second bar for a time when the cut falls between the two, and counts a row out of order across a cut', () => {
    const text = `${[HEADER, ...rows(3), ...rows(1, 2), ...rows(1, 1), ...rows(2, 5)].join('\n')}\n`;
    const {bars, report} = inBlocks(text, [4, 5]);
    expect(report).toMatchObject({rows: 7, bars: 5, duplicates: 2, outOfOrder: 1});
    expect(bars.t.map(iso)).toEqual(['2026-03-02T00:00:00', '2026-03-02T00:01:00', '2026-03-02T00:02:00', '2026-03-02T00:05:00', '2026-03-02T00:06:00']);
    // Of the bars for one time, the first in the file is the one kept.
    expect(bars.v).toEqual([0, 1, 2, 0, 1]);
  });

  it('names a refused row by its line in the file, not its line in the block', () => {
    const text = `${[HEADER, ...rows(6), 'X,02/03/2026,00:10,1,2,0.5,1.5,1', ...rows(2, 20)].join('\n')}\n`;
    expect(inBlocks(text, [1, 3, 7]).report).toMatchObject({malformed: 1, notYearFirst: 1, malformedLines: [8], rows: 9, bars: 8});
  });

  it('needs the header at the start of the first block', () => {
    expect(() => new BarReader().push('')).toThrow('no date column in header');
    expect(() => parseBarsCsv('')).toThrow('no date column in header');
  });
});
