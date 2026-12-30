import {existsSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {request, type Reply, send, sendParts, startServer, type TestServer} from './server.ts';

let server: TestServer;
let utc: Record<string, unknown>;
beforeAll(async () => {
  server = await startServer();
  const exchanges = (await request(server.port, 'GET', '/api/exchanges')).json() as {spec: Record<string, unknown>}[];
  utc = exchanges.find(e => e.spec.id === 'utc')!.spec;
}, 30_000);
afterAll(() => server?.stop());

/** The body that saves an exchange of the test's own, with the description given. */
const body = (id: string, description: string) => Buffer.from(JSON.stringify({...utc, id, name: id, description}));
const saved = (id: string) => path.join(server.home, `exchanges/${id}.json`);
const description = (id: string) => (JSON.parse(readFileSync(saved(id), 'utf8')) as {description: string}).description;

describe('the body of a request', () => {
  it('keeps a character whose bytes arrive in two chunks', async () => {
    const text = 'Zürich, São Paulo and Kraków: 取引所';
    const bytes = body('split', text);
    // Every character outside ASCII starts with a byte of 0xC2 or more; cut after the first such byte.
    const cut = bytes.findIndex(b => b >= 0xc2) + 1;
    expect(bytes[cut]! & 0xc0, 'the cut falls inside a character').toBe(0x80);
    const reply = await sendParts(server.port, 'PUT', '/api/exchanges/split', [bytes.subarray(0, cut), bytes.subarray(cut)]);
    expect(reply.status).toBe(200);
    expect(description('split')).toBe(text);
  });

  it('keeps every character of a long body sent in many chunks', async () => {
    const text = 'é'.repeat(20_000);
    const bytes = body('many', text);
    // Odd sizes, so most cuts fall inside a two-byte character.
    const parts: Buffer[] = [];
    for (let at = 0; at < bytes.length; at += 4001) parts.push(bytes.subarray(at, at + 4001));
    const reply = await sendParts(server.port, 'PUT', '/api/exchanges/many', parts, 5);
    expect(reply.status).toBe(200);
    expect(description('many')).toBe(text);
  });

  it('is limited by its bytes, not by its characters', async () => {
    // 600,000 two-byte letters are 1.2 MB, over the limit of 1,000,000 bytes.
    const over = await sendParts(server.port, 'PUT', '/api/exchanges/over', [body('over', 'é'.repeat(600_000))]);
    expect(over.status).toBe(413);
    expect((over.json() as {error: string}).error).toBe('the request body is over the limit of 1,000,000 bytes');
    expect(existsSync(saved('over'))).toBe(false);
    // The server still answers, and takes a body just under the limit.
    const under = body('under', 'e'.repeat(998_000));
    expect(under.length).toBeLessThan(1_000_000);
    expect((await sendParts(server.port, 'PUT', '/api/exchanges/under', [under])).status).toBe(200);
    expect(description('under')).toHaveLength(998_000);
  });

  it('leaves its connection fit for the next request when it is refused for its size', async () => {
    // One connection that is kept open, as a browser keeps one. The body is three times the
    // limit, so most of it has not been read when the answer goes out.
    const agent = new http.Agent({keepAlive: true, maxSockets: 1});
    const ask = (method: string, url: string, sent?: Buffer) =>
      new Promise<{status: number; from: number | undefined}>((resolve, reject) => {
        const headers: Record<string, string> = {host: `127.0.0.1:${server.port}`, origin: `http://127.0.0.1:${server.port}`, 'content-type': 'application/json'};
        if (sent) headers['content-length'] = String(sent.length);
        const req = http.request({host: '127.0.0.1', port: server.port, method, path: url, headers, agent}, res => {
          res.resume();
          res.on('end', () => resolve({status: res.statusCode ?? 0, from: req.socket?.localPort}));
        });
        req.on('error', reject);
        req.end(sent);
      });
    try {
      const first = await ask('GET', '/api/datasets');
      expect((await ask('PUT', '/api/exchanges/huge', body('huge', 'e'.repeat(3_000_000)))).status).toBe(413);
      // The rest of that body was once left unread, so the next request on the connection was
      // never read either, and was cut off when the connection timed out five seconds on.
      const next = await ask('GET', '/api/datasets');
      expect(next.status).toBe(200);
      expect(next.from).toBe(first.from);
    } finally {
      agent.destroy();
    }
    expect(existsSync(saved('huge'))).toBe(false);
  });

  it('refuses bytes that are not UTF-8, where it once saved them as replacement characters', async () => {
    const good = body('bytes', 'caf?');
    const bad = Buffer.from(good);
    bad[bad.indexOf('?')] = 0xe9; // "é" in Latin-1, which is not UTF-8 on its own
    const reply = await sendParts(server.port, 'PUT', '/api/exchanges/bytes', [bad]);
    expect(reply.status).toBe(400);
    expect((reply.json() as {error: string}).error).toBe('the request body is not UTF-8 text');
    expect(existsSync(saved('bytes'))).toBe(false);
  });
});

const DATASET = 'AUDUSD-H1-2025-11-to-2026-10';
const json = {'content-type': 'application/json'};
const raw = (method: string, url: string, text: string) => request(server.port, method, url, {...json, origin: `http://127.0.0.1:${server.port}`}, text);
const fault = (reply: Reply) => (reply.json() as {error: string}).error;

describe('a mistake in a request', () => {
  it('is answered as the mistake it is, and is not printed as a fault of the server', async () => {
    const cases: [string, Promise<Reply>, number, string][] = [
      ['a body that is not JSON', raw('POST', '/api/series', '{'), 400, 'the request body is not valid JSON'],
      ['an empty body', raw('POST', '/api/series', ''), 400, 'the request body is not valid JSON'],
      ['null to the event study', raw('POST', '/api/event-study', 'null'), 400, 'the request must be a JSON object'],
      ['null to seasonality', raw('POST', '/api/seasonality', 'null'), 400, 'the request must be a JSON object'],
      ['a list to the series', raw('POST', '/api/series', '[1]'), 400, 'the request must be a JSON object'],
      ['no items', send(server.port, 'POST', '/api/series', {dataset: DATASET, calendar: 'utc', timeframe: 'H1'}), 400, 'the request needs "items"'],
      ['items that are not a list', send(server.port, 'POST', '/api/series', {dataset: DATASET, calendar: 'utc', timeframe: 'H1', items: 'close'}), 400, '"items" in the request must be a list'],
      ['an item that is null', send(server.port, 'POST', '/api/series', {dataset: DATASET, calendar: 'utc', timeframe: 'H1', items: [null]}), 400, 'each of "items" must be a JSON object'],
      ['an item with no expression', send(server.port, 'POST', '/api/series', {dataset: DATASET, calendar: 'utc', timeframe: 'H1', items: [{uid: 'a'}]}), 400, 'each of "items" needs "expr"'],
      ['dates that are not numbers', send(server.port, 'POST', '/api/event-study', {datasets: [DATASET], timeframe: 'H1', condition: 'close > open', from: 'soon'}), 400, '"from" in the request must be a number'],
      ['horizons that are not a list', send(server.port, 'POST', '/api/event-study', {datasets: [DATASET], timeframe: 'H1', condition: 'close > open', horizons: 5}), 400, '"horizons" in the request must be a list'],
      ['no data file for seasonality', send(server.port, 'POST', '/api/seasonality', {timeframe: 'H1'}), 400, 'the request needs "dataset"'],
      ['no bar for the path', send(server.port, 'POST', '/api/bar-path', {dataset: DATASET, timeframe: 'H1'}), 400, 'the request needs "t"'],
      ['a data file that is a number', send(server.port, 'POST', '/api/path-coverage', {dataset: 5, timeframe: 'H1'}), 400, '"dataset" in the request must be text'],
      ['null as settings', raw('PUT', '/api/settings', 'null'), 400, ''],
      ['null as an exchange', raw('PUT', '/api/exchanges/utc', 'null'), 400, ''],
      ['a malformed escape in an id', raw('PUT', '/api/exchanges/%E0%A4%A', JSON.stringify(utc)), 400, 'the address holds a malformed escape'],
      ['a malformed escape in a page address', request(server.port, 'GET', '/assets/%E0%A4%A'), 400, 'the address holds a malformed escape'],
      ['an address that cannot be read', request(server.port, 'GET', '//['), 400, 'the address cannot be read'],
    ];
    for (const [name, sent, status, message] of cases) {
      const reply = await sent;
      expect(reply.status, name).toBe(status);
      if (message) expect(fault(reply), name).toBe(message);
    }
    expect(existsSync(path.join(server.home, 'settings.json'))).toBe(false);
    expect(existsSync(saved('utc'))).toBe(false);
    // The server is still there, and nothing above was printed as an error.
    expect((await request(server.port, 'GET', '/api/datasets')).status).toBe(200);
    expect(server.errors()).toBe('');
  });

  it('names the limit for an expression nested too deep, where the stack once gave way', async () => {
    const deep = '('.repeat(20_000) + 'close' + ')'.repeat(20_000);
    const reply = await send(server.port, 'POST', '/api/series', {dataset: DATASET, calendar: 'utc', timeframe: 'H1', items: [{uid: 'a', expr: deep}, {uid: 'b', expr: 'close'}]});
    expect(reply.status).toBe(200);
    const items = (reply.json() as {items: {uid: string; error?: string; at?: number}[]}).items;
    expect(items[0]).toEqual({uid: 'a', error: 'the expression nests more than 100 levels deep', at: 100});
    expect(items[1]!.error).toBeUndefined();
    expect(server.errors()).toBe('');
  });
});

/** What every answer carries, so that no other site can frame the app, read what it serves or be told where a link came from. */
const CARRIED = {
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
};

describe('what every answer carries', () => {
  it('is on a page, a file of the page, a JSON answer and every refusal', async () => {
    const page = await request(server.port, 'GET', '/');
    const answers: [string, Reply, number | null][] = [
      // The page answers 200 when the interface is built and 500 when it is not; the headers are there either way.
      ['the page', page, null],
      ['a JSON answer', await request(server.port, 'GET', '/api/datasets'), 200],
      ['a route that is not there', await request(server.port, 'GET', '/api/nowhere'), 404],
      ['a method a route does not take', await request(server.port, 'DELETE', '/api/series', json), 405],
      ['a mistake in a request', await raw('POST', '/api/series', '{'), 400],
      ['a write that is not JSON', await request(server.port, 'PUT', '/api/settings', {'content-type': 'text/plain'}, 'x'), 403],
      ['another host name', await request(server.port, 'GET', '/', {host: `attacker.example:${server.port}`}), 421],
      ['an address that cannot be read', await request(server.port, 'GET', '//['), 400],
    ];
    const asset = /\/assets\/[^"]+\.js/.exec(page.body)?.[0];
    if (asset) answers.push(['a file of the page', await request(server.port, 'GET', asset), 200]);
    for (const [name, reply, status] of answers) {
      if (status !== null) expect(reply.status, name).toBe(status);
      for (const [header, value] of Object.entries(CARRIED)) expect(reply.headers[header], `${header} on ${name}`).toBe(value);
    }
  });

  it('refuses a request to the API that a browser says comes from elsewhere', async () => {
    const from = (site: string | null, method = 'GET', url = '/api/datasets') => request(server.port, method, url, site === null ? {} : {'sec-fetch-site': site});
    // Another site, and another port of this machine, are not the app.
    for (const site of ['cross-site', 'same-site']) {
      const reply = await from(site);
      expect(reply.status, site).toBe(403);
      expect(fault(reply), site).toBe('requests from another site are refused');
      expect((await from(site, 'GET', `/api/bars?dataset=${DATASET}&timeframe=H1`)).status, site).toBe(403);
    }
    // The app's own pages, the address bar, and a program that is not a browser.
    for (const site of ['same-origin', 'none', null]) expect((await from(site)).status, String(site)).toBe(200);
    // A page of the app opened from a link on another site is still served: it cannot be framed, and it holds nothing of the user's.
    expect((await from('cross-site', 'GET', '/')).status).toBe((await from(null, 'GET', '/')).status);
  });
});

describe('a fault of the server itself', () => {
  it('still answers 500, with its message, and is printed', async () => {
    // The imported bars of every file are damaged behind the server: a column goes missing.
    const store = path.join(server.home, 'store');
    for (const id of readdirSync(store)) rmSync(path.join(store, id, 'c.f64'), {force: true});
    const reply = await request(server.port, 'GET', `/api/bars?dataset=XAUUSD-D1-2003-05-to-2026-10&timeframe=D1`);
    expect(reply.status).toBe(500);
    for (const [header, value] of Object.entries(CARRIED)) expect(reply.headers[header], header).toBe(value);
    expect(fault(reply)).toContain('c.f64');
    expect(server.errors()).toContain('ENOENT');
  });
});
