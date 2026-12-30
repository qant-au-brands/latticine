import {beforeEach, describe, expect, it, vi} from 'vitest';
import {type Bars, Calendar} from '@latticine/core';
import {buildFrame, evaluate, type ExprContext, type Source} from '../src/index.ts';
import {utc} from './fixtures.ts';

/*
 * A setting of an indicator may be a date and time. These tests give the list an indicator of
 * their own that has one, so that what they hold is how the setting is written and read, and not
 * what any one indicator does with it: a moving average with a setting it does not read. It
 * keeps the bars and the time zone it is handed, which is what a class with such a setting needs.
 */
const handed = vi.hoisted(() => ({bars: [] as {time: number}[], zones: [] as (string | undefined)[]}));

vi.mock('@latticine/ta', async original => {
  const ta = await original<typeof import('@latticine/ta')>();
  const sma = ta.findIndicator('sma').descriptor;
  const made = ta.defineIndicator({...sma, id: 'since', name: 'Since', params: [{key: 'from', label: 'From', type: 'time', default: '2026-01-01 00:00'}, ...sma.params]});
  const since: typeof made = {
    ...made,
    create: (params, zone) => {
      handed.zones.push(zone);
      const step = made.create(params, zone);
      return bar => {
        handed.bars.push(bar);
        return step(bar);
      };
    },
  };
  const ours = (id: string) => id.toLowerCase() === 'since';
  return {...ta, findIndicator: (id: string) => (ours(id) ? since : ta.findIndicator(id)), hasIndicator: (id: string) => ours(id) || ta.hasIndicator(id)};
});

const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const UTC = new Calendar({id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00', weekdays: [...WEEK]});
const NEW_YORK = new Calendar({id: 'new-york', name: 'New York', timezone: 'America/New_York', dayStart: '00:00', weekdays: [...WEEK]});

/** Eight hourly bars from midnight UTC on Monday 2 March 2026, closing at 1 to 8. */
function hours(calendar: Calendar): ExprContext {
  const bars: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  for (let i = 0; i < 8; i++) {
    bars.t.push(utc(2026, 3, 2, 0) + i * 3600);
    for (const column of [bars.o, bars.h, bars.l, bars.c]) column.push(i + 1);
    bars.v.push(1);
  }
  const source: Source = {symbol: 'TEST', bars, timeframe: 'H1', calendar};
  return {frame: buildFrame(source, {timeframe: 'H1'}), source};
}

const label = (text: string, ctx: ExprContext) => evaluate(text, ctx).outputs[0]!.label;
const values = (text: string, ctx: ExprContext) => Array.from(evaluate(text, ctx).outputs[0]!.values, v => (Number.isNaN(v) ? null : v));

describe('a date and time among the settings of an indicator, in an expression', () => {
  const ctx = hours(UTC);
  beforeEach(() => {
    handed.bars.length = 0;
    handed.zones.length = 0;
  });

  it('is written in quotes, in its place or by its name, and is shown as it is written', () => {
    expect(label("SINCE('2026-10-01 09:30', 3)", ctx)).toBe("SINCE('2026-10-01 09:30', 3)");
    expect(label('SINCE("2026-10-01 09:30", 3)', ctx)).toBe("SINCE('2026-10-01 09:30', 3)");
    expect(label("SINCE(from = '2026-10-01 09:30')", ctx)).toBe("SINCE('2026-10-01 09:30', 20)");
    expect(label("SINCE(period = 3, from = '2026-10-01 09:30')", ctx)).toBe("SINCE('2026-10-01 09:30', 3)");
    // Left out, it is the default, and what is shown can be typed back in.
    expect(label('SINCE()', ctx)).toBe("SINCE('2026-01-01 00:00', 20)");
    expect(label(label('SINCE()', ctx), ctx)).toBe("SINCE('2026-01-01 00:00', 20)");
    // The made-up indicator does not read the setting, so its values are the average's.
    expect(values("SINCE('2026-10-01 09:30', 3)", ctx)).toEqual([null, null, 2, 3, 4, 5, 6, 7]);
  });

  it('leaves the place to the input where what is given there is not in quotes', () => {
    // With the settings left as they are, the first thing given may be the input, as for any indicator.
    expect(label('SINCE(high)', ctx)).toBe("SINCE('2026-01-01 00:00', 20, high)");
    expect(label("SINCE('2026-10-01 09:30', 3, high)", ctx)).toBe("SINCE('2026-10-01 09:30', 3, high)");
  });

  it('is refused in a sentence where it is not in quotes, in another shape, or a date that does not exist', () => {
    const quotes = "Since's from must be a date and time in quotes, such as '2026-01-01 00:00'";
    expect(() => evaluate('SINCE(3)', ctx)).toThrow(quotes);
    expect(() => evaluate('SINCE(from = close)', ctx)).toThrow(quotes);
    expect(() => evaluate('SINCE(from = 202610010930)', ctx)).toThrow(quotes);
    expect(() => evaluate("SINCE('2026-10-01')", ctx)).toThrow("Since's from: '2026-10-01' is not a date and time written as 2026-01-31 09:30");
    expect(() => evaluate("SINCE('')", ctx)).toThrow("Since's from: '' is not a date and time written as 2026-01-31 09:30");
    expect(() => evaluate("SINCE('2026-02-30 09:30')", ctx)).toThrow("Since's from: 2026-02-30 09:30 is not a date and time that exists");
  });

  it('is read on the clock of the exchange of the chart', () => {
    // New York's clocks go forward over 02:30 on 8 March 2026. The clock of UTC has that time.
    const text = "SINCE('2026-03-08 02:30', 3)";
    expect(() => evaluate(text, hours(NEW_YORK))).toThrow("Since's from: 2026-03-08 02:30 is not on the clock of America/New_York, which goes forward over it");
    expect(label(text, ctx)).toBe(text);
    // The indicator is handed the time zone with its settings, for the class to be given the instant.
    handed.zones.length = 0;
    evaluate("SINCE('2026-03-09 02:30', 3)", hours(NEW_YORK));
    evaluate('SINCE()', ctx);
    expect(handed.zones).toEqual(['America/New_York', 'UTC']);
  });

  it('is read on that clock in the columns of a frame as well', () => {
    const {source} = hours(NEW_YORK);
    // Its own bars, a longer timeframe of them, and another instrument on a calendar of its own: one clock for all three.
    const other: Source = {...hours(UTC).source, symbol: 'OTHER'};
    const since = [{id: 'since'}];
    buildFrame(source, {timeframe: 'H1', indicators: since, higher: [{timeframe: 'H4', indicators: since}], references: [{source: other, indicators: since}]});
    expect(handed.zones).toEqual(['America/New_York', 'America/New_York', 'America/New_York']);
  });
});

describe('the bars an indicator is given', () => {
  it('have the instant each opened, in UTC seconds', () => {
    handed.bars.length = 0;
    const ctx = hours(UTC);
    evaluate('SINCE()', ctx);
    expect(handed.bars.map(b => b.time)).toEqual(ctx.frame.bars.t);
    expect(handed.bars[0]!.time).toBe(utc(2026, 3, 2, 0));
  });
});
