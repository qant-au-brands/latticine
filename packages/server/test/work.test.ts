import {EventEmitter} from 'node:events';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {generateCsv} from '../../../scripts/generate-bars.ts';
import {Abandoned, arrived, ASIDE_MS, finish, TURN_MS, type Turn, turns} from '../src/work.ts';
import {request, send, startServer, type TestServer} from './server.ts';

const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-work-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

// 6,000 generated minutes: a distance correlation over 1,000 of them is 18,000 million steps, more than three times what one expression may take.
const BARS = 6000;
const dir = path.join(temp, 'served');
let server: TestServer;
beforeAll(async () => {
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'GENWORK-M1.csv'), generateCsv({bars: BARS, seed: 5, symbol: 'GENWORK'}).text);
  // Four years of generated hours, for a seasonality grid that takes seconds.
  writeFileSync(path.join(dir, 'GENLONG-H1.csv'), generateCsv({bars: 24_000, seed: 6, symbol: 'GENLONG', timeframe: 'H1'}).text);
  server = await startServer(undefined, {LATTICINE_DATA: dir});
});
afterAll(() => server.stop());

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('work that is too much to ask for', () => {
  it("is refused on a chart as that line's own fault, at once, and the other lines are drawn", async () => {
    const items = [
      {uid: 'a', expr: 'sum(close, 5000)'},
      {uid: 'b', expr: 'close - distCorrel(close, volume, 1000)'},
      {uid: 'c', expr: 'correl(close, volume, 50)'},
    ];
    const started = performance.now();
    const reply = await send(server.port, 'POST', '/api/series', {dataset: 'GENWORK-M1', calendar: 'utc', timeframe: 'M1', items});
    // Worked out, the second line alone is some twenty seconds.
    expect(performance.now() - started).toBeLessThan(3000);
    expect(reply.status, reply.body).toBe(200);
    const drawn = (reply.json() as {items: {uid: string; error?: string; at?: number; outputs?: {values: number[]}[]}[]}).items;
    expect(drawn.map(item => item.uid)).toEqual(['a', 'b', 'c']);
    expect(drawn[0]!.outputs![0]!.values).toHaveLength(BARS);
    expect(drawn[1]).toEqual({
      uid: 'b',
      at: 8,
      error: 'distCorrel over 1000 bars is too much work on 6,000 bars (about 18,000 million steps, where one expression may take 5,000 million); use a period of at most 527, a longer timeframe or fewer dates',
    });
    expect(drawn[2]!.outputs![0]!.values).toHaveLength(BARS);
  });

  it('is refused by an event study that would work a dear condition out again for every simulation', async () => {
    const started = performance.now();
    const reply = await send(server.port, 'POST', '/api/event-study', {datasets: ['GENWORK-M1'], timeframe: 'M1', condition: 'spearman(close, close[1], 60) > 0', simulations: 999});
    // The condition is worked out once, on the prices as they are, and never on a rebuilt series.
    expect(performance.now() - started).toBeLessThan(3000);
    expect(reply.status, reply.body).toBe(400);
    expect(reply.json()).toEqual({
      error: "the condition's functions take about 64 million steps each time it is worked out, too much for 999 simulations; use at most 156 simulations, or a shorter period",
    });
  });
});

describe('work done in turns', () => {
  /** Steps of about a millisecond each, as many as asked for, then the count of them. */
  function* busy(steps: number): Generator<void, number> {
    for (let done = 0; done < steps; done++) {
      const until = performance.now() + 1;
      while (performance.now() < until);
      yield;
    }
    return steps;
  }

  it('runs to the end and gives the result, letting other work in on the way', async () => {
    let others = 0;
    const timer = setInterval(() => others++, 5);
    const result = await finish(busy(300), turns(() => false));
    clearInterval(timer);
    expect(result).toBe(300);
    // 300 ms of work in turns of 25: a timer has had its chance some ten times, and never between two steps that fit in one turn.
    expect(others).toBeGreaterThanOrEqual(5);
    expect(others).toBeLessThanOrEqual(300 / TURN_MS + 3);
  });

  it('stops once the one that asked has gone', async () => {
    let gone = false;
    let asked = 0;
    setTimeout(() => (gone = true), 100);
    const work = busy(2000);
    await expect(
      finish(
        work,
        turns(() => (asked++, gone)),
      ),
    ).rejects.toBeInstanceOf(Abandoned);
    // It was stopped a turn or two after, with most of its two seconds of steps not taken.
    const left = [...work].length;
    expect(left).toBeGreaterThan(1500);
    expect(asked).toBeGreaterThanOrEqual(2);
  });

  /** Runs that many busy steps in turns, and gives the longest wait between two of them in milliseconds. */
  async function longestWait(steps: number, turn: Turn): Promise<number> {
    let longest = 0;
    function* timed(): Generator<void, void> {
      let last = performance.now();
      for (const _ of busy(steps)) {
        longest = Math.max(longest, performance.now() - last);
        last = performance.now();
        yield;
      }
    }
    await finish(timed(), turn);
    return longest;
  }

  it('stands aside while another request is being answered, and goes on when it has been', async () => {
    // A request arrives, and its answer goes out a tenth of a second later.
    const other = new EventEmitter();
    arrived(other);
    setTimeout(() => other.emit('close'), 100);
    const waited = await longestWait(200, turns(() => false));
    // From its first pause, 25 ms in, to the answer: some 75 ms with no step taken. Alone, a pause is a millisecond or two.
    expect(waited).toBeGreaterThan(50);
    expect(waited).toBeLessThan(ASIDE_MS - 50);
    expect(await longestWait(100, turns(() => false))).toBeLessThan(30);
  });

  it('does not stand aside for ever', async () => {
    // This one is still not answered a second on.
    const other = new EventEmitter();
    arrived(other);
    setTimeout(() => other.emit('close'), 1000);
    const waited = await longestWait(40, turns(() => false));
    expect(waited).toBeGreaterThan(ASIDE_MS - 20);
    expect(waited).toBeLessThan(ASIDE_MS + 150);
    await wait(1000);
  });

  it('does not stand aside for a request that has become long work itself', async () => {
    const other = new EventEmitter();
    arrived(other);
    // Its own first pause makes it long work.
    await finish(
      busy(40),
      turns(() => false, other),
    );
    expect(await longestWait(100, turns(() => false))).toBeLessThan(30);
    other.emit('close');
    // And its closing, counted once, leaves nothing to stand aside for.
    expect(await longestWait(100, turns(() => false))).toBeLessThan(30);
  });
});

describe('long work on the server', () => {
  // A study at the most it may rebuild, 6,000 bars by 3,300 simulations: several seconds of work.
  const study = {datasets: ['GENWORK-M1'], timeframe: 'M1', condition: 'RSI(14) < 30', simulations: 3300};
  const STOPPED = 'stopped: the request was closed before its answer';

  /** A request as the page sends it, whose connection the test can drop before the answer. */
  function post(url: string, body: unknown): {drop: () => void} {
    const req = http.request({host: '127.0.0.1', port: server.port, method: 'POST', path: url, headers: {host: `127.0.0.1:${server.port}`, 'content-type': 'application/json', origin: `http://127.0.0.1:${server.port}`}});
    // Dropping it is an error of the test's own making.
    req.on('error', () => {});
    req.end(JSON.stringify(body));
    return {drop: () => req.destroy()};
  }

  /** Whether the server prints a line holding `text`, after what it had printed up to `from`, within three seconds. */
  async function prints(text: string, from: number): Promise<boolean> {
    for (let k = 0; k < 60; k++) {
      if (server.printed().slice(from).includes(text)) return true;
      await wait(50);
    }
    return false;
  }

  it('answers other requests while a study runs', async () => {
    let finished = false;
    // A second or two of it, so that the test is not long.
    const running = send(server.port, 'POST', '/api/event-study', {...study, simulations: 800});
    void running.then(() => (finished = true));
    await wait(300);
    const started = performance.now();
    const list = await request(server.port, 'GET', '/api/datasets');
    expect(performance.now() - started).toBeLessThan(1000);
    expect(list.status).toBe(200);
    // The study was still running: its own answer comes later, and whole.
    expect(finished).toBe(false);
    const reply = await running;
    expect(reply.status, reply.body).toBe(200);
    expect((reply.json() as {test: string; rows: unknown[]}).test).toBe('rebuilt');
  }, 120_000);

  it('stops a study whose request is closed before its answer, and says so', async () => {
    const from = server.printed().length;
    const asked = post('/api/event-study', study);
    await wait(400);
    asked.drop();
    expect(await prints(`POST /api/event-study ${STOPPED}`, from)).toBe(true);
    // The rest of the study is not being worked out: the next request is answered at once.
    const started = performance.now();
    expect((await request(server.port, 'GET', '/api/datasets')).status).toBe(200);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(server.errors()).toBe('');
  }, 60_000);

  it('stops a chart between its lines when its request is closed', async () => {
    const from = server.printed().length;
    // Twelve lines of some tenths of a second each.
    const items = Array.from({length: 12}, (_, k) => ({uid: `line${k}`, expr: 'distCorrel(close, volume, 150)'}));
    const asked = post('/api/series', {dataset: 'GENWORK-M1', calendar: 'utc', timeframe: 'M1', items});
    await wait(300);
    asked.drop();
    expect(await prints(`POST /api/series ${STOPPED}`, from)).toBe(true);
    expect(server.errors()).toBe('');
  }, 60_000);

  it('stops a seasonality grid whose request is closed', async () => {
    const from = server.printed().length;
    const asked = post('/api/seasonality', {dataset: 'GENLONG-H1', timeframe: 'H4', calendar: 'utc', from: 20200101, to: 20291231, simulations: 99_999});
    await wait(300);
    asked.drop();
    expect(await prints(`POST /api/seasonality ${STOPPED}`, from)).toBe(true);
    expect(server.errors()).toBe('');
  }, 60_000);
});
