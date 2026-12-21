import {spawn} from 'node:child_process';
import {mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {request, send, startServer} from './server.ts';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const shipped = (rel: string) => JSON.parse(readFileSync(path.join(repo, rel), 'utf8')) as Record<string, unknown>;

interface Info {
  settings: {theme: string};
  skipped: {file: string; reason: string}[];
}

/** Runs the server to its end and gives back how it ended and what it printed. */
function runToEnd(env: Record<string, string>): Promise<{code: number | null; out: string; err: string}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/main.ts'], {cwd: repo, env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => (out += chunk));
    child.stderr.on('data', chunk => (err += chunk));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`the server was still running after 20 s\n${out}\n${err}`));
    }, 20_000);
    child.on('exit', code => {
      clearTimeout(timer);
      resolve({code, out, err});
    });
  });
}

describe('starting up', () => {
  it('starts on what is sound when files in the settings folder are damaged, and says which it left out', async () => {
    const asx = {id: 'asx', name: 'ASX, Sydney', timezone: 'Australia/Sydney', dayStart: '00:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri']};
    const server = await startServer(home => {
      mkdirSync(path.join(home, 'instruments'));
      mkdirSync(path.join(home, 'exchanges'));
      // A symbol in lower case: what two saves that differed only by case once left behind.
      writeFileSync(path.join(home, 'instruments/testsym.json'), JSON.stringify({...shipped('instruments/XAUUSD.json'), symbol: 'testsym'}));
      writeFileSync(path.join(home, 'instruments/WRONGNAME.json'), JSON.stringify({...shipped('instruments/XAUUSD.json'), symbol: 'OTHER'}));
      writeFileSync(path.join(home, 'exchanges/broken.json'), '{"id": "broken",');
      writeFileSync(path.join(home, 'exchanges/asx.json'), JSON.stringify(asx));
      writeFileSync(path.join(home, 'settings.json'), '{"theme": "dark",}');
    });
    try {
      const info = (await request(server.port, 'GET', '/api/settings')).json() as Info;
      expect(info.settings).toEqual({theme: 'system'});
      const skipped = Object.fromEntries(info.skipped.map(s => [path.relative(server.home, s.file), s.reason]));
      expect(Object.keys(skipped).sort()).toEqual(['exchanges/broken.json', 'instruments/WRONGNAME.json', 'instruments/testsym.json', 'settings.json']);
      expect(skipped['instruments/testsym.json']).toBe('instrument.symbol: must be capital letters and digits, up to 32');
      expect(skipped['instruments/WRONGNAME.json']).toBe('the file must be named OTHER.json');
      expect(skipped['exchanges/broken.json']).toMatch(/JSON/);
      expect(skipped['settings.json']).toMatch(/JSON/);

      // Everything sound is there, and the app works.
      const exchanges = (await request(server.port, 'GET', '/api/exchanges')).json() as {spec: {id: string}; source: string}[];
      expect(exchanges.map(e => `${e.spec.id} ${e.source}`)).toEqual(['asx user', 'fx-new-york shipped', 'metals-new-york shipped', 'utc shipped']);
      const instruments = (await request(server.port, 'GET', '/api/instruments')).json() as {spec: {symbol: string}}[];
      expect(instruments.map(e => e.spec.symbol)).toEqual(['AUDUSD', 'XAUUSD']);
      expect((await request(server.port, 'GET', '/api/datasets')).status).toBe(200);

      // A save that would land on a file differing only by case is refused, and that file is left as it was.
      const lower = path.join(server.home, 'instruments/testsym.json');
      const before = readFileSync(lower, 'utf8');
      const clash = await send(server.port, 'PUT', '/api/instruments/TESTSYM', {...shipped('instruments/XAUUSD.json'), $schema: undefined, symbol: 'TESTSYM'});
      expect(clash.status).toBe(400);
      expect((clash.json() as {faults: string[]}).faults).toEqual([
        `${lower} is in the way: its name and TESTSYM.json differ only by case, so one would overwrite the other. Rename or delete that file first.`,
      ]);
      expect(readFileSync(lower, 'utf8')).toBe(before);
      expect(readdirSync(path.join(server.home, 'instruments')).sort()).toEqual(['WRONGNAME.json', 'testsym.json']);

      // Saving a setting writes a sound file over the damaged one, and it is no longer listed.
      const saved = await send(server.port, 'PUT', '/api/settings', {theme: 'dark'});
      expect(saved.status).toBe(200);
      const after = saved.json() as Info;
      expect(after.settings).toEqual({theme: 'dark'});
      expect(after.skipped.map(s => path.relative(server.home, s.file)).sort()).toEqual(['exchanges/broken.json', 'instruments/WRONGNAME.json', 'instruments/testsym.json']);

      // Saving over a damaged entry mends it the same way.
      const mended = await send(server.port, 'PUT', '/api/exchanges/broken', {...asx, id: 'broken', name: 'Mended'});
      expect(mended.status).toBe(200);
      const last = (await request(server.port, 'GET', '/api/settings')).json() as Info;
      expect(last.skipped.map(s => path.relative(server.home, s.file)).sort()).toEqual(['instruments/WRONGNAME.json', 'instruments/testsym.json']);
    } finally {
      await server.stop();
    }
  });

  it('says in one line that the port is in use', async () => {
    const first = await startServer();
    try {
      const second = await runToEnd({LATTICINE_PORT: String(first.port), LATTICINE_HOME: first.home});
      expect(second.code).toBe(1);
      expect(second.err.trim()).toBe(`Port ${first.port} is in use. Is Latticine already running? Set LATTICINE_PORT to use another port.`);
      // The first one is untouched.
      expect((await request(first.port, 'GET', '/api/settings')).status).toBe(200);
    } finally {
      await first.stop();
    }
  });

  it('says in one line that the read limit is not a number of bars', async () => {
    const run = await runToEnd({LATTICINE_PORT: '0', LATTICINE_HOME: path.join(os.tmpdir(), 'latticine-not-made'), LATTICINE_READ_BARS: 'many'});
    expect(run.code).toBe(1);
    expect(run.err.trim()).toBe('LATTICINE_READ_BARS must be a whole number of bars above zero, and it is "many".');
  });

  it('says in one line that a data folder is not there', async () => {
    const first = await startServer();
    try {
      const missing = path.join(first.home, 'no-such-folder');
      const run = await runToEnd({LATTICINE_PORT: '0', LATTICINE_HOME: first.home, LATTICINE_DATA: missing});
      expect(run.code).toBe(1);
      expect(run.err.trim().split('\n')).toHaveLength(1);
      expect(run.err).toContain('Latticine could not start');
      expect(run.err).toContain(missing);
    } finally {
      await first.stop();
    }
  });
});
