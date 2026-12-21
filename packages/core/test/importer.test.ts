import {describe, expect, it} from 'vitest';
import {parseBarsCsv} from '../src/index.ts';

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
