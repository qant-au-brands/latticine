import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {inferTimeframe, parseBarsCsv} from '@latticine/core';
import {generateCsv, HEADER, writeBars} from '../../../scripts/generate-bars.ts';

describe('generated bars', () => {
  it('are the same for the same seed and different for another', () => {
    const a = generateCsv({bars: 500, seed: 7}).text;
    expect(generateCsv({bars: 500, seed: 7}).text).toBe(a);
    expect(generateCsv({bars: 500, seed: 8}).text).not.toBe(a);
    expect(a.split('\n')[0]).toBe(HEADER);
  });

  it('are bars the importer keeps whole: in order, consistent, on weekdays, each opening at the last close', () => {
    const {bars, report, symbol} = parseBarsCsv(generateCsv({bars: 3000, timeframe: 'M5', start: '2021-05-01', seed: 3}).text);
    expect(symbol).toBe('GENBAR');
    expect(report).toMatchObject({rows: 3000, bars: 3000, placeholders: 0, malformed: 0, duplicates: 0, outOfOrder: 0, inconsistentOhlc: 0, negativeVolume: 0});
    expect(inferTimeframe(bars.t)).toBe('M5');
    // 1 May 2021 is a Saturday, so the first bar is Monday 3 May at midnight.
    expect(new Date(bars.t[0]! * 1000).toISOString()).toBe('2021-05-03T00:00:00.000Z');
    expect(bars.t.every(t => ![0, 6].includes(new Date(t * 1000).getUTCDay()))).toBe(true);
    for (let i = 1; i < bars.t.length; i++) expect(bars.o[i]).toBe(bars.c[i - 1]);
    expect(Math.min(...bars.l)).toBeGreaterThan(0);
  });

  it('read to the second at one-second bars', () => {
    const {bars} = parseBarsCsv(generateCsv({bars: 200, timeframe: 'S1'}).text);
    expect(inferTimeframe(bars.t)).toBe('S1');
    expect(bars.t[199]! - bars.t[0]!).toBe(199);
  });

  it('are written to a file a block at a time, the same as the text in memory', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'latticine-generate-'));
    try {
      const file = path.join(dir, 'generated.csv');
      await writeBars(file, {bars: 120_000, timeframe: 'S1', seed: 5});
      expect(readFileSync(file, 'utf8')).toBe(generateCsv({bars: 120_000, timeframe: 'S1', seed: 5}).text);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it('plant one faulty row of each kind when asked, and say where', () => {
    const {text, planted} = generateCsv({bars: 100, faults: true});
    const lines = text.trimEnd().split('\n');
    expect(lines).toHaveLength(1 + 100 + 9);
    expect(planted.map(p => p.line)).toEqual([11, 22, 33, 44, 55, 66, 77, 88, 99]);
    expect(lines[10]).toMatch(/^GENBAR,20200230,/);
    expect(lines[43]).toMatch(/^GENBAR,\d\d\/\d\d\/2020,/);
    expect(lines[65]!.split(',')[3]).toBe('');
    expect(lines[76]!.split(',')[3]).toBe('0x10');
    // The good rows are untouched: without the planted lines the file is the plain one.
    const plain = generateCsv({bars: 100}).text.trimEnd().split('\n');
    expect(lines.filter((_, i) => !planted.some(p => p.line === i + 1))).toEqual(plain);
  });

  it('plant exactly the rows the importer refuses', () => {
    const {text, planted} = generateCsv({bars: 5000, timeframe: 'H1', faults: true});
    const {report} = parseBarsCsv(text);
    expect(report).toMatchObject({rows: 5009, bars: 5000, malformed: 9, notYearFirst: 2, placeholders: 0, inconsistentOhlc: 0});
    expect(report.malformedLines).toEqual(planted.map(p => p.line));
  });

  it('refuse options that make no file', () => {
    expect(() => generateCsv({bars: -1})).toThrow('bars');
    expect(() => generateCsv({bars: 1, start: '2020-13-45'})).toThrow('start');
    expect(() => generateCsv({bars: 1, price: 0})).toThrow('price');
  });
});
