import {describe, expect, it} from 'vitest';
import {instantOnClock} from '../src/index.ts';

const NEW_YORK = 'America/New_York';
/** An instant in UTC seconds, from its date and time on the UTC clock. */
const utc = (year: number, month: number, day: number, hour: number, minute: number) => Date.UTC(year, month - 1, day, hour, minute) / 1000;
const refusal = (text: string, timezone = 'UTC') => {
  try {
    return instantOnClock(text, timezone);
  } catch (e) {
    return (e as Error).message;
  }
};

// A time on a chart is given as a person reads it, by the clock of the exchange, and bars are
// held by the instant they open. A setting that is a date and time goes from one to the other here.
describe('a date and time on the clock of a time zone', () => {
  it('is the instant at which that clock shows it, in seconds', () => {
    expect(instantOnClock('2026-10-01 09:30', 'UTC')).toBe(utc(2026, 10, 1, 9, 30));
    // New York is four hours behind UTC in October and five in December.
    expect(instantOnClock('2026-10-01 09:30', NEW_YORK)).toBe(utc(2026, 10, 1, 13, 30));
    expect(instantOnClock('2026-12-01 09:30', NEW_YORK)).toBe(utc(2026, 12, 1, 14, 30));
    // Tokyo is nine hours ahead, so its morning is the evening before in UTC; Kathmandu is ahead by five and three quarters.
    expect(instantOnClock('2026-10-01 08:00', 'Asia/Tokyo')).toBe(utc(2026, 9, 30, 23, 0));
    expect(instantOnClock('2026-10-01 09:30', 'Asia/Kathmandu')).toBe(utc(2026, 10, 1, 3, 45));
    expect(instantOnClock('2024-02-29 00:00', 'UTC')).toBe(utc(2024, 2, 29, 0, 0));
    expect(instantOnClock('1999-12-31 23:59', 'UTC')).toBe(utc(1999, 12, 31, 23, 59));
  });

  it('is the first of the two instants where the clocks go back over it', () => {
    // New York, 1 November 2026: at 06:00 UTC the clock goes from 02:00 back to 01:00, so 01:00 to 01:59 come twice.
    expect(instantOnClock('2026-11-01 00:59', NEW_YORK)).toBe(utc(2026, 11, 1, 4, 59));
    expect(instantOnClock('2026-11-01 01:00', NEW_YORK)).toBe(utc(2026, 11, 1, 5, 0));
    expect(instantOnClock('2026-11-01 01:30', NEW_YORK)).toBe(utc(2026, 11, 1, 5, 30));
    expect(instantOnClock('2026-11-01 01:59', NEW_YORK)).toBe(utc(2026, 11, 1, 5, 59));
    expect(instantOnClock('2026-11-01 02:00', NEW_YORK)).toBe(utc(2026, 11, 1, 7, 0));
  });

  it('is refused where the clocks go forward over it, and taken on either side', () => {
    // New York, 8 March 2026: at 07:00 UTC the clock goes from 02:00 on to 03:00, so 02:00 to 02:59 are never shown.
    expect(instantOnClock('2026-03-08 01:59', NEW_YORK)).toBe(utc(2026, 3, 8, 6, 59));
    for (const time of ['02:00', '02:30', '02:59']) {
      expect(refusal(`2026-03-08 ${time}`, NEW_YORK)).toBe(`2026-03-08 ${time} is not on the clock of America/New_York, which goes forward over it`);
    }
    expect(instantOnClock('2026-03-08 03:00', NEW_YORK)).toBe(utc(2026, 3, 8, 7, 0));
    // The clock of UTC never moves, so it has every time.
    expect(instantOnClock('2026-03-08 02:30', 'UTC')).toBe(utc(2026, 3, 8, 2, 30));
  });

  it('is refused where the date or the time does not exist', () => {
    for (const text of ['2026-02-30 09:30', '2025-02-29 12:00', '2026-04-31 00:00', '2026-13-01 09:30', '2026-00-10 09:30', '2026-10-00 09:30', '2026-10-01 24:00', '2026-10-01 09:60']) {
      expect(refusal(text), text).toBe(`${text} is not a date and time that exists`);
    }
  });

  it('is refused where the text is in another shape', () => {
    for (const text of ['2026-10-01', '09:30', '2026-10-01T09:30', '2026-10-01 9:30', '2026-10-01 09:30:00', '2026-10-01  09:30', ' 2026-10-01 09:30', '2026-10-01 09:30 ', '01/10/2026 09:30', '26-10-01 09:30', '0026-10-01 09:30', 'yesterday', '']) {
      expect(refusal(text), text).toBe(`'${text}' is not a date and time written as 2026-01-31 09:30`);
    }
  });
});
