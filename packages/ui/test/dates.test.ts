import {describe, expect, it} from 'vitest';
import {fromInput, toInput} from '../src/dates.ts';

describe('a date as a date field takes and gives it', () => {
  it('writes the year in four digits, which is the only form the field takes', () => {
    expect(toInput(20260911)).toBe('2026-09-11');
    expect(toInput(19000101)).toBe('1900-01-01');
    // A year of one digit was written as 2-09-11, which a date field rejects and empties.
    expect(toInput(20911)).toBe('0002-09-11');
    expect(toInput(undefined)).toBe('');
  });

  it('gives no date for a year that is still being typed', () => {
    // A field reports a whole value as soon as its year holds one digit: 0002, 0020, 0202, 2026.
    for (const half of ['0002-09-11', '0020-09-11', '0202-09-11', '1899-12-31']) expect(fromInput(half), half).toBeUndefined();
    expect(fromInput('2026-09-11')).toBe(20260911);
    expect(fromInput('1900-01-01')).toBe(19000101);
  });

  it('gives no date for an empty field or for text that is not a date', () => {
    for (const text of ['', '2-09-11', '2026-9-11', '2026-09', '11/09/2026', 'today']) expect(fromInput(text), text).toBeUndefined();
  });

  it('goes to the field and back unchanged', () => {
    for (const ymd of [19000101, 19991231, 20260911, 20261231, 21000229]) expect(fromInput(toInput(ymd))).toBe(ymd);
  });
});
