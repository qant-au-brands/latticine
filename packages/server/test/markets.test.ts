import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {request, send, startServer, type TestServer} from './server.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
}, 30_000);
afterAll(() => server?.stop());

type Entry = {spec: Record<string, unknown> & {id?: string; symbol?: string}; source: string};
const list = async (kind: string) => (await request(server.port, 'GET', `/api/${kind}`)).json() as Entry[];

describe('the server refuses other sites', () => {
  it('answers only to its own host name', async () => {
    expect((await request(server.port, 'GET', '/api/exchanges')).status).toBe(200);
    expect((await request(server.port, 'GET', '/api/exchanges', {host: `localhost:${server.port}`})).status).toBe(200);
    // A name pointed at 127.0.0.1 by another site (DNS rebinding) is refused, pages included.
    for (const host of [`attacker.example:${server.port}`, '127.0.0.1', `127.0.0.1:${server.port + 1}`]) {
      expect((await request(server.port, 'GET', '/api/exchanges', {host})).status, host).toBe(421);
      expect((await request(server.port, 'GET', '/', {host})).status, host).toBe(421);
    }
  });

  it('takes writes only as JSON from its own pages', async () => {
    const body = JSON.stringify({theme: 'dark'});
    const own = `http://127.0.0.1:${server.port}`;
    // A form on another site can post text/plain without asking first; it is refused.
    expect((await request(server.port, 'PUT', '/api/settings', {'content-type': 'text/plain', origin: own}, body)).status).toBe(403);
    expect((await request(server.port, 'POST', '/api/series', {'content-type': 'application/x-www-form-urlencoded'}, 'a=1')).status).toBe(403);
    for (const origin of ['http://attacker.example', 'null', `https://127.0.0.1:${server.port}`]) {
      expect((await request(server.port, 'PUT', '/api/settings', {'content-type': 'application/json', origin}, body)).status, origin).toBe(403);
    }
    expect(existsSync(path.join(server.home, 'settings.json'))).toBe(false);
  });
});

describe('exchanges and instruments', () => {
  it('lists the shipped ones', async () => {
    const exchanges = await list('exchanges');
    expect(exchanges.map(e => [e.spec.id, e.source])).toEqual([
      ['fx-new-york', 'shipped'],
      ['metals-new-york', 'shipped'],
      ['utc', 'shipped'],
    ]);
    expect((await list('instruments')).map(e => e.spec.symbol)).toEqual(['AUDUSD', 'XAUUSD']);
    const datasets = (await request(server.port, 'GET', '/api/datasets')).json() as {symbol: string; defaultCalendar: string}[];
    expect(new Set(datasets.filter(d => d.symbol === 'XAUUSD').map(d => d.defaultCalendar))).toEqual(new Set(['metals-new-york']));
  });

  it('saves a changed copy, uses it, and resets to the shipped one', async () => {
    const shipped = (await list('instruments')).find(e => e.spec.symbol === 'XAUUSD')!.spec;
    const changed = {...shipped, exchange: 'utc', tickValue: 2};
    const saved = await send(server.port, 'PUT', '/api/instruments/XAUUSD', changed);
    expect(saved.status).toBe(200);
    expect((saved.json() as Entry[]).find(e => e.spec.symbol === 'XAUUSD')).toEqual({spec: changed, source: 'changed'});
    expect(JSON.parse(readFileSync(path.join(server.home, 'instruments/XAUUSD.json'), 'utf8'))).toEqual(changed);
    // The data files of that symbol now default to the changed exchange.
    const datasets = (await request(server.port, 'GET', '/api/datasets')).json() as {symbol: string; defaultCalendar: string}[];
    expect(new Set(datasets.filter(d => d.symbol === 'XAUUSD').map(d => d.defaultCalendar))).toEqual(new Set(['utc']));

    const reset = await request(server.port, 'DELETE', '/api/instruments/XAUUSD', {'content-type': 'application/json'});
    expect(reset.status).toBe(200);
    expect((reset.json() as Entry[]).find(e => e.spec.symbol === 'XAUUSD')).toEqual({spec: shipped, source: 'shipped'});
    expect(existsSync(path.join(server.home, 'instruments/XAUUSD.json'))).toBe(false);
    expect((await request(server.port, 'DELETE', '/api/instruments/XAUUSD', {'content-type': 'application/json'})).status).toBe(404);
  });

  it('adds a new exchange of the user', async () => {
    const asx = {
      id: 'asx',
      name: 'ASX, Sydney',
      timezone: 'Australia/Sydney',
      dayStart: '00:00',
      weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      breaks: [{from: '16:12', to: '10:00'}],
      holidays: [{name: 'Good Friday', easter: -2}, {name: 'Christmas Day', date: '12-25', weekend: 'next'}],
    };
    const saved = await send(server.port, 'PUT', '/api/exchanges/asx', asx);
    expect(saved.status).toBe(200);
    expect((saved.json() as Entry[]).find(e => e.spec.id === 'asx')).toEqual({spec: asx, source: 'user'});
    // Charts can use it at once.
    const bars = await request(server.port, 'GET', '/api/bars?dataset=XAUUSD-D1-2003-05-to-2026-10&calendar=asx&timeframe=D1');
    expect(bars.status).toBe(200);
    expect((await request(server.port, 'DELETE', '/api/exchanges/asx', {'content-type': 'application/json'})).status).toBe(200);
    expect((await list('exchanges')).map(e => e.spec.id)).not.toContain('asx');
  });

  it('refuses a clock time with minutes past 59, which was once saved and read as the next hour', async () => {
    const utc = (await list('exchanges')).find(e => e.spec.id === 'utc')!.spec;
    const bad = await send(server.port, 'PUT', '/api/exchanges/utc', {...utc, dayStart: '12:75'});
    expect(bad.status).toBe(400);
    expect((bad.json() as {faults: string[]}).faults).toEqual(['exchange.dayStart: must be a time from 00:00 to 23:59, "HH:MM"']);
    expect(existsSync(path.join(server.home, 'exchanges/utc.json'))).toBe(false);
  });

  it('refuses an instrument that names an exchange that is not there', async () => {
    const audusd = (await list('instruments')).find(e => e.spec.symbol === 'AUDUSD')!.spec;
    const bad = await send(server.port, 'PUT', '/api/instruments/AUDUSD', {...audusd, exchange: 'nowhere'});
    expect(bad.status).toBe(400);
    expect((bad.json() as {faults: string[]}).faults).toEqual(['instrument.exchange: there is no exchange nowhere (there are fx-new-york, metals-new-york, utc)']);
    expect(existsSync(path.join(server.home, 'instruments/AUDUSD.json'))).toBe(false);
  });

  it('takes a symbol in capitals only, so two symbols cannot differ by case and share one file', async () => {
    const audusd = (await list('instruments')).find(e => e.spec.symbol === 'AUDUSD')!.spec;
    const lower = await send(server.port, 'PUT', '/api/instruments/testsym', {...audusd, symbol: 'testsym'});
    expect(lower.status).toBe(400);
    expect((lower.json() as {faults: string[]}).faults).toEqual(['instrument.symbol: must be capital letters and digits, up to 32']);
    expect(existsSync(path.join(server.home, 'instruments/testsym.json'))).toBe(false);
    const upper = await send(server.port, 'PUT', '/api/instruments/TESTSYM', {...audusd, symbol: 'TESTSYM'});
    expect(upper.status).toBe(200);
    expect((await list('instruments')).map(e => e.spec.symbol)).toEqual(['AUDUSD', 'TESTSYM', 'XAUUSD']);
    expect((await request(server.port, 'DELETE', '/api/instruments/TESTSYM', {'content-type': 'application/json'})).status).toBe(200);
  });

  it('refuses an unsound entry and names each fault', async () => {
    const bad = await send(server.port, 'PUT', '/api/exchanges/broken', {id: 'broken', name: 'x', timezone: 'Mars/Olympus', dayStart: '9am', weekdays: []});
    expect(bad.status).toBe(400);
    expect((bad.json() as {faults: string[]}).faults).toEqual([
      'exchange.timezone: Mars/Olympus is not a time zone this system knows',
      'exchange.dayStart: must be a time from 00:00 to 23:59, "HH:MM"',
      'exchange.weekdays: must list at least one weekday',
    ]);
    const shipped = (await list('exchanges')).find(e => e.spec.id === 'utc')!.spec;
    expect((await send(server.port, 'PUT', '/api/exchanges/other', shipped)).status).toBe(400); // the id must match
    expect((await send(server.port, 'PUT', '/api/exchanges/..%2Fescape', shipped)).status).toBe(400);
    for (const name of ['broken', 'other', 'escape']) expect(existsSync(path.join(server.home, 'exchanges', `${name}.json`))).toBe(false);
  });
});

describe('settings', () => {
  it('start at the defaults and keep a change', async () => {
    const first = (await request(server.port, 'GET', '/api/settings')).json() as {settings: unknown; home: string};
    expect(first.settings).toEqual({theme: 'system'});
    expect(first.home).toBe(server.home);
    expect((await send(server.port, 'PUT', '/api/settings', {theme: 'purple'})).status).toBe(400);
    expect((await send(server.port, 'PUT', '/api/settings', {theme: 'dark'})).status).toBe(200);
    expect(((await request(server.port, 'GET', '/api/settings')).json() as {settings: unknown}).settings).toEqual({theme: 'dark'});
    expect(JSON.parse(readFileSync(path.join(server.home, 'settings.json'), 'utf8'))).toEqual({theme: 'dark'});
  });
});
