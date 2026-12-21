import {readdirSync, readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {
  Calendar,
  defaultExchangeFor,
  easterSunday,
  exchangeFaults,
  type ExchangeSpec,
  holidayDates,
  holidayFaults,
  INSTRUMENT_KINDS,
  instrumentFaults,
  type InstrumentSpec,
  openPeriods,
  parseExchange,
  parseInstrument,
  QUOTE_BASES,
  titleCase,
} from '../src/index.ts';

const repo = new URL('../../../', import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(new URL(name, repo), 'utf8')) as unknown;
const folder = (name: string) => readdirSync(new URL(`${name}/`, repo)).filter(n => n.endsWith('.json'));

describe('Easter Sunday', () => {
  it('falls on the published dates', () => {
    const published: [number, number][] = [
      [1818, 18180322], // the earliest possible date
      [1943, 19430425], // the latest possible date
      [2000, 20000423],
      [2008, 20080323],
      [2011, 20110424],
      [2019, 20190421],
      [2024, 20240331],
      [2025, 20250420],
      [2026, 20260405],
      [2027, 20270328],
      [2028, 20280416],
      [2038, 20380425],
      [2285, 22850322],
    ];
    for (const [year, ymd] of published) expect(easterSunday(year), String(year)).toBe(ymd);
  });

  it('is always a Sunday between 22 March and 25 April', () => {
    for (let year = 1900; year <= 2100; year++) {
      const ymd = easterSunday(year);
      const date = new Date(Date.UTC(year, (Math.floor(ymd / 100) % 100) - 1, ymd % 100));
      expect(date.getUTCDay()).toBe(0);
      expect(ymd % 10_000).toBeGreaterThanOrEqual(322);
      expect(ymd % 10_000).toBeLessThanOrEqual(425);
    }
  });
});

describe('holiday rules', () => {
  const days = (entries: Parameters<typeof holidayDates>[0], year: number) => holidayDates(entries, year).map(h => h.ymd);

  it('place Easter offsets and the nth weekday of a month', () => {
    expect(days([{name: 'Good Friday', easter: -2}, {name: 'Easter Monday', easter: 1}], 2026)).toEqual([20260403, 20260406]);
    expect(days([{month: 6, weekday: 'mon', nth: 2}], 2026)).toEqual([20260608]);
    expect(days([{month: 5, weekday: 'mon', nth: -1}], 2026)).toEqual([20260525]);
    expect(days([{month: 11, weekday: 'thu', nth: 4}], 2026)).toEqual([20261126]);
    expect(days([{month: 2, weekday: 'mon', nth: 5}], 2026)).toEqual([]); // February 2026 has four Mondays
  });

  it('move a weekend date to the next free weekday, in list order', () => {
    const christmas = [
      {name: 'Christmas Day', date: '12-25', weekend: 'next' as const},
      {name: 'Boxing Day', date: '12-26', weekend: 'next' as const},
    ];
    // 2021: Saturday and Sunday, kept on Monday 27 and Tuesday 28.
    expect(holidayDates(christmas, 2021)).toEqual([
      {ymd: 20211227, name: 'Christmas Day', moved: true},
      {ymd: 20211228, name: 'Boxing Day', moved: true},
    ]);
    // 2022: Christmas on a Sunday; Boxing Day keeps Monday 26, so Christmas goes to Tuesday 27.
    expect(days(christmas, 2022)).toEqual([20221226, 20221227]);
    // 2026: Friday and Saturday; only Boxing Day moves.
    expect(days(christmas, 2026)).toEqual([20261225, 20261228]);
    // Without "next", a weekend date stays where it is.
    expect(days(['12-25'], 2021)).toEqual([20211225]);
  });

  it('count a holiday moved into the next year in that year', () => {
    const calendar = new Calendar({...(read('exchanges/utc.json') as ExchangeSpec), weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], holidays: [{date: '12-31', weekend: 'next'}]});
    // 31 December 2022 was a Saturday.
    expect(calendar.isTradingDay(20230102)).toBe(false);
    expect(calendar.isTradingDay(20230103)).toBe(true);
    expect(calendar.isTradingDay(20231229)).toBe(true);
  });

  it('close the calendar on the days they give', () => {
    const calendar = new Calendar({...(read('exchanges/fx-new-york.json') as ExchangeSpec), holidays: [{easter: -2}]});
    expect(calendar.isTradingDay(20260403)).toBe(false);
    expect(calendar.isTradingDay(20260402)).toBe(true);
    expect(calendar.isOpen(Date.parse('2026-04-03T12:00:00Z'))).toBe(false);
  });

  it('name every fault by its path', () => {
    expect(holidayFaults('12-25', 'h')).toEqual([]);
    expect(holidayFaults('2026-02-30', 'h')).toEqual(['h: 2026-02-30 is not a date']);
    expect(holidayFaults('25/12', 'h')).toEqual(['h: must be "MM-DD", "YYYY-MM-DD" or a rule']);
    expect(holidayFaults({easter: 1, date: '01-01'}, 'h')).toEqual(['h: give exactly one of date, easter or month']);
    expect(holidayFaults({easter: 1.5}, 'h')).toEqual(['h.easter: must be a whole number of days from -60 to 60']);
    expect(holidayFaults({month: 13, weekday: 'monday', nth: 0}, 'h')).toEqual([
      'h.month: must be 1 to 12',
      'h.weekday: must be one of sun, mon, tue, wed, thu, fri, sat',
      'h.nth: must be 1 to 5, or -1 for the last',
    ]);
    expect(holidayFaults({date: '01-26', weekend: 'monday', nth: 1}, 'h')).toEqual(['h.nth: is not a field of this rule', 'h.weekend: must be "next" or "none"']);
  });
});

describe('shipped exchanges and instruments', () => {
  it('are sound and named after their ids', () => {
    for (const name of folder('exchanges')) {
      const json = read(`exchanges/${name}`);
      expect(exchangeFaults(json, name)).toEqual([]);
      expect(`${parseExchange(json).id}.json`).toBe(name);
      expect(() => new Calendar(parseExchange(json))).not.toThrow();
    }
    const exchanges = folder('exchanges').map(n => n.replace('.json', ''));
    for (const name of folder('instruments')) {
      const json = read(`instruments/${name}`);
      expect(instrumentFaults(json, name)).toEqual([]);
      const instrument = parseInstrument(json);
      expect(`${instrument.symbol}.json`).toBe(name);
      expect(exchanges).toContain(instrument.exchange);
    }
  });

  it('are named in Title Case', () => {
    const names = [...folder('exchanges').map(n => parseExchange(read(`exchanges/${n}`)).name), ...folder('instruments').map(n => parseInstrument(read(`instruments/${n}`)).name)];
    expect(names.filter(n => titleCase(n) !== n)).toEqual([]);
  });

  it('give each sample file its exchange', () => {
    const exchanges = folder('exchanges').map(n => parseExchange(read(`exchanges/${n}`)));
    const instruments = folder('instruments').map(n => parseInstrument(read(`instruments/${n}`)));
    expect(defaultExchangeFor('AUDUSD', instruments, exchanges)).toBe('fx-new-york');
    expect(defaultExchangeFor('xauusd', instruments, exchanges)).toBe('metals-new-york');
    // No instrument: the exchange's symbol patterns, then UTC.
    expect(defaultExchangeFor('EURJPY', instruments, exchanges)).toBe('fx-new-york');
    expect(defaultExchangeFor('SPX500', instruments, exchanges)).toBe('utc');
    // An instrument wins over the patterns.
    const moved: InstrumentSpec = {...instruments.find(i => i.symbol === 'AUDUSD')!, exchange: 'utc'};
    expect(defaultExchangeFor('AUDUSD', [moved], exchanges)).toBe('utc');
  });

  it('agree with their schemas', () => {
    const exchange = read('schemas/exchange.schema.json') as {required: string[]; properties: Record<string, unknown>};
    const instrument = read('schemas/instrument.schema.json') as {required: string[]; properties: Record<string, {enum?: string[]}>};
    expect(exchange.required).toEqual(['id', 'name', 'timezone', 'dayStart', 'weekdays']);
    expect(instrument.properties.kind!.enum).toEqual([...INSTRUMENT_KINDS]);
    expect(instrument.properties.priceBasis!.enum).toEqual([...QUOTE_BASES]);
    // Every required field, left out, is a fault.
    const audusd = read('instruments/AUDUSD.json') as Record<string, unknown>;
    for (const field of instrument.required) {
      const {[field]: _gone, ...rest} = audusd;
      expect(instrumentFaults(rest).length, field).toBeGreaterThan(0);
    }
    const fx = read('exchanges/fx-new-york.json') as Record<string, unknown>;
    for (const field of exchange.required) {
      const {[field]: _gone, ...rest} = fx;
      expect(exchangeFaults(rest).length, field).toBeGreaterThan(0);
    }
  });
});

describe('open periods', () => {
  it('give the week of Christmas 2026 on the metals exchange: the daily pause, the early close and the holiday', () => {
    const metals = new Calendar(parseExchange(read('exchanges/metals-new-york.json')));
    const utc = (text: string) => Date.parse(`${text}:00Z`);
    const show = (p: {from: number; to: number}) => `${new Date(p.from).toISOString().slice(5, 16)} to ${new Date(p.to).toISOString().slice(5, 16)}`;
    expect(openPeriods(metals, utc('2026-12-20T00:00'), utc('2026-12-28T00:00')).map(show)).toEqual([
      '12-20T23:00 to 12-21T22:00',
      '12-21T23:00 to 12-22T22:00',
      '12-22T23:00 to 12-23T22:00',
      '12-23T23:00 to 12-24T18:45',
      '12-27T23:00 to 12-28T00:00',
    ]);
    // Cut at the ends of the range, and empty when it is all closed.
    expect(openPeriods(metals, utc('2026-12-21T12:00'), utc('2026-12-21T13:00')).map(show)).toEqual(['12-21T12:00 to 12-21T13:00']);
    expect(openPeriods(metals, utc('2026-12-25T00:00'), utc('2026-12-27T00:00'))).toEqual([]);
  });
});

describe('exchange and instrument faults', () => {
  const fx = read('exchanges/fx-new-york.json') as Record<string, unknown>;
  const audusd = read('instruments/AUDUSD.json') as Record<string, unknown>;

  it('name the path of each fault in an exchange', () => {
    expect(
      exchangeFaults({
        ...fx,
        id: 'FX',
        timezone: 'Mars/Olympus',
        dayStart: '25:00',
        weekdays: ['mon', 'mon', 'funday'],
        breaks: [{from: '17:00', to: '1800'}],
        holidays: ['12-25', {easter: 'x'}],
        earlyCloses: [{date: '12-24', time: '13:00', note: 1}],
        symbols: ['('],
        extra: true,
      }),
    ).toEqual([
      'exchange.extra: is not a known field',
      'exchange.id: must be lower case words joined by hyphens',
      'exchange.timezone: Mars/Olympus is not a time zone this system knows',
      'exchange.dayStart: must be a time from 00:00 to 23:59, "HH:MM"',
      'exchange.weekdays[2]: must be one of sun, mon, tue, wed, thu, fri, sat',
      'exchange.weekdays: lists a weekday twice',
      'exchange.breaks[0].to: must be a time from 00:00 to 23:59, "HH:MM"',
      'exchange.holidays[1].easter: must be a whole number of days from -60 to 60',
      'exchange.earlyCloses[0].note: is not a known field',
      'exchange.symbols[0]: must be a regular expression',
    ]);
  });

  it('name the path of each fault in an instrument', () => {
    expect(instrumentFaults({...audusd, tickSize: 0, tickValue: -1, currency: 'usd', digits: 2.5, kind: 'bond', priceBasis: 'ask', contractSize: 'lot'})).toEqual([
      'instrument.kind: must be one of fx, metal, index, future, stock, crypto, other',
      'instrument.priceBasis: must be one of bid, mid, last',
      'instrument.tickSize: must be a number above 0',
      'instrument.tickValue: must be a number above 0',
      'instrument.currency: must be a three-letter currency code, such as USD',
      'instrument.contractSize: must be a number above 0',
      'instrument.digits: must be a whole number from 0 to 10',
    ]);
    expect(() => parseInstrument({...audusd, symbol: '../x'})).toThrow('instrument.symbol');
    expect(parseInstrument(audusd)).not.toHaveProperty('$schema');
  });
});
