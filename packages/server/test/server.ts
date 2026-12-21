import {type ChildProcess, spawn} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

export interface TestServer {
  base: string;
  port: number;
  home: string;
  /** What the server has printed as errors and warnings since it started. */
  errors: () => string;
  /** What it has printed that is neither, its start-up lines among them. */
  printed: () => string;
  stop: () => Promise<void>;
}

/**
 * Starts the real server on a free port, with a settings folder of its own: empty, or filled by
 * `prepare` before the server reads it. `env` sets or replaces environment variables, such as
 * LATTICINE_DATA for a data folder of the test's own.
 */
export async function startServer(prepare?: (home: string) => void, env: Record<string, string> = {}): Promise<TestServer> {
  const home = mkdtempSync(path.join(os.tmpdir(), 'latticine-home-'));
  prepare?.(home);
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/main.ts'], {
    cwd: repo,
    env: {...process.env, LATTICINE_PORT: '0', LATTICINE_HOME: home, LATTICINE_STORE: '', LATTICINE_READ_BARS: '', ...env},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  let printed = '';
  child.stdout!.on('data', chunk => (printed += chunk));
  const port = await new Promise<number>((resolve, reject) => {
    let out = '';
    const fail = (why: string) => reject(new Error(`${why}\n${out}`));
    child.stdout!.on('data', chunk => {
      out += chunk;
      const match = /Latticine on http:\/\/127\.0\.0\.1:(\d+)\//.exec(out);
      if (match) resolve(Number(match[1]));
    });
    child.stderr!.on('data', chunk => {
      out += chunk;
      errors += chunk;
    });
    child.on('exit', code => fail(`the server exited (${code})`));
    setTimeout(() => fail('the server did not start in 20 s'), 20_000);
  });
  return {
    base: `http://127.0.0.1:${port}`,
    port,
    home,
    errors: () => errors,
    printed: () => printed,
    stop: async () => {
      // A server that has already gone (a test may be about one that stops) has nothing to wait for.
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise(resolve => child.once('exit', resolve));
        child.kill();
        await exited;
      }
      rmSync(home, {recursive: true, force: true});
    },
  };
}

export interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  json: () => unknown;
}

/**
 * A raw request, so the test controls every header (fetch will not let a page set Host or
 * Origin, which is the point of checking them).
 */
export function request(port: number, method: string, url: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, method, path: url, headers: {host: `127.0.0.1:${port}`, ...headers}}, res => {
      let text = '';
      res.on('data', chunk => (text += chunk));
      res.on('end', () => resolve({status: res.statusCode ?? 0, headers: res.headers, body: text, json: () => JSON.parse(text) as unknown}));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** A JSON write as the app's own page sends it. */
export function send(port: number, method: string, url: string, body: unknown): Promise<Reply> {
  return request(port, method, url, {'content-type': 'application/json', origin: `http://127.0.0.1:${port}`}, JSON.stringify(body));
}

/**
 * A JSON write as the app's own page sends it, with the body sent in parts and a pause between
 * them, so each part reaches the server as a chunk of its own.
 */
export function sendParts(port: number, method: string, url: string, parts: Buffer[], pause = 60): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const headers = {host: `127.0.0.1:${port}`, 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, 'content-length': String(length)};
    const req = http.request({host: '127.0.0.1', port, method, path: url, headers}, res => {
      let text = '';
      res.on('data', chunk => (text += chunk));
      res.on('end', () => resolve({status: res.statusCode ?? 0, headers: res.headers, body: text, json: () => JSON.parse(text) as unknown}));
    });
    req.on('error', reject);
    req.setNoDelay(true);
    const next = (i: number) => {
      if (i === parts.length) return req.end();
      req.write(parts[i]!);
      setTimeout(() => next(i + 1), pause);
    };
    next(0);
  });
}
