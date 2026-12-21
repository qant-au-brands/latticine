import {appendFileSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {ImportReport} from '@latticine/core';
import {generateCsv, HEADER} from '../../../scripts/generate-bars.ts';
import {request, startServer, type TestServer} from './server.ts';

interface Listed {
  id: string;
  symbol: string;
  bars: number;
  baseTimeframe: string;
  first: number | null;
  last: number | null;
}
interface Pending {
  id: string;
  file: string;
  state: string;
  reason?: string;
}

const data = mkdtempSync(path.join(os.tmpdir(), 'latticine-folder-'));
let server: TestServer;

beforeAll(async () => {
  writeFileSync(path.join(data, 'GENONE-M1.csv'), generateCsv({bars: 500, seed: 1, symbol: 'GENONE'}).text);
  server = await startServer(undefined, {LATTICINE_DATA: data});
});
afterAll(async () => {
  await server.stop();
  rmSync(data, {recursive: true, force: true});
});

const list = async (): Promise<Listed[]> => (await request(server.port, 'GET', '/api/datasets')).json() as Listed[];
const pending = async (): Promise<Pending[]> => (await request(server.port, 'GET', '/api/imports')).json() as Pending[];
const report = async (id: string): Promise<ImportReport> => {
  const reply = await request(server.port, 'GET', `/api/bars?dataset=${id}&timeframe=M1`);
  expect(reply.status, reply.body).toBe(200);
  return (reply.json() as {report: ImportReport}).report;
};

// The server runs throughout: nothing here restarts it.
describe('the data folder while the server runs', () => {
  it('shows a row added to a file the next time its bars are asked for', async () => {
    const before = await report('GENONE-M1');
    expect(before.bars).toBe(500);
    const next = new Date((before.last! + 60) * 1000).toISOString();
    appendFileSync(path.join(data, 'GENONE-M1.csv'), `GENONE,${next.slice(0, 10).replaceAll('-', '')},${next.slice(11, 19).replaceAll(':', '')},1,2,0.5,1.5,7\n`);
    expect(await report('GENONE-M1')).toMatchObject({bars: 501, last: before.last! + 60});
    expect((await list()).find(d => d.id === 'GENONE-M1')).toMatchObject({bars: 501, last: before.last! + 60});
  });

  it('lists a file copied into the folder, and reads it', async () => {
    expect((await list()).map(d => d.id)).toEqual(['GENONE-M1']);
    writeFileSync(path.join(data, 'GENTWO-M5.csv'), generateCsv({bars: 300, timeframe: 'M5', seed: 2, symbol: 'GENTWO'}).text);
    expect(await list()).toMatchObject([{id: 'GENONE-M1'}, {id: 'GENTWO-M5', symbol: 'GENTWO', bars: 300, baseTimeframe: 'M5'}]);
    const reply = await request(server.port, 'GET', '/api/bars?dataset=GENTWO-M5&timeframe=M5');
    expect((reply.json() as {report: ImportReport}).report.bars).toBe(300);
  });

  it('reads a file again when another of the same name takes its place', async () => {
    writeFileSync(path.join(data, 'GENTWO-M5.csv'), generateCsv({bars: 120, timeframe: 'M15', seed: 3, symbol: 'GENTWO', start: '2025-02-03'}).text);
    const replaced = (await list()).find(d => d.id === 'GENTWO-M5')!;
    expect(replaced).toMatchObject({bars: 120, baseTimeframe: 'M15', first: Date.parse('2025-02-03T00:00:00Z') / 1000});
    const reply = await request(server.port, 'GET', '/api/bars?dataset=GENTWO-M5&timeframe=M15');
    expect((reply.json() as {report: ImportReport}).report).toMatchObject({bars: 120, first: replaced.first});
  });

  it('lists a file with no row it can read as having no bars, under its own name', async () => {
    const rows = generateCsv({bars: 50, seed: 4, symbol: 'GENDAY'}).text.split('\n').slice(1, -1);
    const dayFirst = rows.map(row => row.replace(/,(\d{4})(\d{2})(\d{2}),/, ',$3/$2/$1,'));
    writeFileSync(path.join(data, 'GENDAY-day-first.csv'), `${[HEADER, ...dayFirst].join('\n')}\n`);
    expect((await list()).find(d => d.id === 'GENDAY-day-first')).toMatchObject({bars: 0, first: null, last: null});
    expect(await report('GENDAY-day-first')).toMatchObject({rows: 50, bars: 0, malformed: 50, notYearFirst: 50});
  });

  it('lists a file it cannot import with the reason, and goes on serving the others', async () => {
    writeFileSync(path.join(data, 'NOHEADER.csv'), 'these are not bars\n1,2,3\n');
    expect((await list()).map(d => d.id)).toEqual(['GENDAY-day-first', 'GENONE-M1', 'GENTWO-M5']);
    expect(await pending()).toMatchObject([{id: 'NOHEADER', file: 'NOHEADER.csv', state: 'failed', reason: expect.stringContaining('no date column in header')}]);
    const reply = await request(server.port, 'GET', '/api/bars?dataset=NOHEADER&timeframe=M1');
    expect(reply.status).toBe(404);
    expect((reply.json() as {error: string}).error).toContain('NOHEADER.csv could not be imported: no date column in header');
    expect((await report('GENONE-M1')).bars).toBe(501);
    // Put right, it is imported and listed.
    writeFileSync(path.join(data, 'NOHEADER.csv'), generateCsv({bars: 10, seed: 5, symbol: 'GENFIX'}).text);
    expect((await list()).find(d => d.id === 'NOHEADER')).toMatchObject({symbol: 'GENFIX', bars: 10});
    expect(await pending()).toEqual([]);
  });

  it('stops listing a file that is taken away', async () => {
    rmSync(path.join(data, 'GENTWO-M5.csv'));
    expect((await list()).map(d => d.id)).toEqual(['GENDAY-day-first', 'GENONE-M1', 'NOHEADER']);
    const reply = await request(server.port, 'GET', '/api/bars?dataset=GENTWO-M5&timeframe=M15');
    expect(reply.status).toBe(404);
  });

  it('says where the imported bars are kept', async () => {
    const settings = (await request(server.port, 'GET', '/api/settings')).json() as {store: string};
    expect(settings.store).toBe(path.join(server.home, 'store'));
  });
});
