import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {atLeast, resample, type Timeframe, TIMEFRAMES} from '@latticine/core';
import {INDICATOR_DIR, indicators} from '@latticine/ta';
import {dataDirs, home, readBarsSetting, root, storeDir} from './config.ts';
import {DataStore} from './data.ts';
import {type EventStudyRequest, runEventStudy} from './event.ts';
import {runSeasonality, type SeasonalityRequest} from './season.ts';
import {Markets} from './markets.ts';
import {type BarPathRequest, type CoverageRequest, runBarPath, runCoverage} from './path.ts';
import {address, ClientError, readBody, shape, unescaped} from './request.ts';
import {indicatorList, series, type SeriesRequest} from './series.ts';
import {Abandoned, arrived, turns} from './work.ts';

/** A fault at start-up is one line and an exit, not a stack trace: it is read by whoever typed the command. */
function cannotStart(why: string): never {
  console.error(why);
  process.exit(1);
}

const dev = process.argv.includes('--dev');
const host = '127.0.0.1';
const port = Number(process.env.LATTICINE_PORT ?? 4810);
if (!Number.isInteger(port) || port < 0 || port > 65535) cannotStart(`LATTICINE_PORT must be a port number from 0 to 65535, and it is "${process.env.LATTICINE_PORT}".`);
const readBars = readBarsSetting === undefined ? undefined : Number(readBarsSetting);
if (readBars !== undefined && (!Number.isInteger(readBars) || readBars < 1)) cannotStart(`LATTICINE_READ_BARS must be a whole number of bars above zero, and it is "${readBarsSetting}".`);
const uiDist = path.join(root, 'packages/ui/dist');

for (const dir of dataDirs) {
  const info = await stat(dir).catch(() => null);
  if (!info?.isDirectory()) cannotStart(`Latticine could not start: the data folder ${path.resolve(dir)} is not there. Set LATTICINE_DATA to the folder your bar files are in.`);
}
const markets = new Markets(root, home);
// A file is imported the first time it is seen and when it changes, so these lines are few after the first start.
const store = new DataStore(dataDirs, markets, storeDir, {
  readBars,
  imported: (file, result) =>
    result instanceof Error ? console.warn(`could not import ${file}: ${result.message}`) : console.log(`imported ${file}: ${result.bars.toLocaleString('en')} bars`),
});
// The indicator files are read here, before anything asks for one, so that a damaged file is a
// line that names it and not a fault in the first chart to be opened.
try {
  indicators();
} catch (error) {
  cannotStart(`Latticine could not start: an indicator file in ${INDICATOR_DIR} cannot be used.\n${(error as Error).message}`);
}
try {
  await markets.load();
  await store.load();
} catch (error) {
  cannotStart(`Latticine could not start: ${(error as Error).message}`);
}

const settingsInfo = () => ({
  settings: markets.settings(),
  home: path.resolve(home),
  data: dataDirs.map(d => path.resolve(d)),
  store: path.resolve(storeDir),
  readBars: store.readLimit,
  skipped: markets.skipped(),
});

/**
 * The server answers only to its own address. A page on another site can point a name it
 * controls at 127.0.0.1 (DNS rebinding); the browser then sends that name as the Host, so a
 * request whose Host is not ours is refused.
 */
let ownHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

/**
 * What every answer carries. The policy lets a page load scripts, styles and data from this
 * server only and lets no page frame it, so another site cannot lay its own buttons over the
 * app's. The rest stop a browser guessing a file's type, stop another site reading what is
 * served here, and keep the address of a page out of the requests it makes.
 */
const POLICY = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
/** In development the pages come from the development server, which adds scripts and styles of its own to them and keeps a socket open. */
const DEV_POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

function secure(res: http.ServerResponse): void {
  res.setHeader('Content-Security-Policy', dev ? DEV_POLICY : POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * A browser says where a request comes from. One from another site, or from a page on another
 * port of this machine, is not the app's: without this a page elsewhere could make the server
 * read a large file, though it could not see the answer. A request that says nothing (a
 * program that is not a browser) passes.
 */
function fromElsewhere(req: http.IncomingMessage): boolean {
  const site = req.headers['sec-fetch-site'];
  return site === 'cross-site' || site === 'same-site';
}

/** Writes need JSON from a page served here: a form on another site cannot send JSON, and a script there is refused by its Origin. */
function writeRefusal(req: http.IncomingMessage): string | null {
  const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/json') return 'send JSON (content-type: application/json)';
  const origin = req.headers.origin;
  if (origin !== undefined && !ownHosts.has(origin.replace(/^http:\/\//, ''))) return 'requests from another site are refused';
  return null;
}

function numberParam(url: URL, name: string): number | undefined {
  const text = url.searchParams.get(name);
  return text === null || text === '' || !Number.isFinite(Number(text)) ? undefined : Number(text);
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
  res.end(JSON.stringify(body));
}

/** Routes for one kind of market entry: GET lists them, PUT /<id> saves a user copy, DELETE /<id> removes it. */
async function marketRoute(
  rest: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  list: () => unknown,
  put: (id: string, json: unknown) => Promise<string[]>,
  reset: (id: string) => Promise<boolean>,
): Promise<void> {
  if (rest === '') {
    if (req.method !== 'GET') return sendJson(res, 405, {error: 'GET only'});
    return sendJson(res, 200, list());
  }
  const id = unescaped(rest.slice(1));
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id) || id.includes('..')) return sendJson(res, 400, {error: 'not a usable id'});
  if (req.method === 'PUT') {
    const faults = await put(id, await readBody(req));
    return faults.length ? sendJson(res, 400, {error: faults.join('\n'), faults}) : sendJson(res, 200, list());
  }
  if (req.method === 'DELETE') {
    const existed = await reset(id);
    return existed ? sendJson(res, 200, list()) : sendJson(res, 404, {error: `no saved copy of ${id}`});
  }
  return sendJson(res, 405, {error: 'PUT or DELETE only'});
}

const DATA_ROUTES = new Set(['/api/datasets', '/api/imports', '/api/bars', '/api/series', '/api/event-study', '/api/seasonality', '/api/bar-path', '/api/path-coverage']);

async function api(url: URL, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (fromElsewhere(req)) return sendJson(res, 403, {error: 'requests from another site are refused'});
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const refusal = writeRefusal(req);
    if (refusal) return sendJson(res, 403, {error: refusal});
  }
  const market = /^\/api\/(exchanges|instruments)(\/[^/]*)?$/.exec(url.pathname);
  if (market) {
    return market[1] === 'exchanges'
      ? marketRoute(market[2] ?? '', req, res, () => markets.exchanges(), (id, json) => markets.putExchange(id, json), id => markets.resetExchange(id))
      : marketRoute(market[2] ?? '', req, res, () => markets.instruments(), (id, json) => markets.putInstrument(id, json), id => markets.resetInstrument(id));
  }
  // Anything that reads bars looks at the data folders first, so a new or changed file is never served stale.
  if (DATA_ROUTES.has(url.pathname)) await store.refresh();
  switch (url.pathname) {
    case '/api/settings': {
      if (req.method === 'GET') return sendJson(res, 200, settingsInfo());
      if (req.method !== 'PUT') return sendJson(res, 405, {error: 'GET or PUT only'});
      const faults = await markets.putSettings(await readBody(req));
      return faults.length ? sendJson(res, 400, {error: faults.join('\n'), faults}) : sendJson(res, 200, settingsInfo());
    }
    case '/api/indicators':
      return sendJson(res, 200, indicatorList());
    case '/api/series': {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'POST only'});
      const request = shape<SeriesRequest>(await readBody(req), {dataset: 'text', calendar: 'text', timeframe: 'text', items: 'list', 'from?': 'number', 'to?': 'number'});
      for (const item of request.items) shape(item, {uid: 'text', expr: 'text'}, 'each of "items"');
      const result = await series(store, request, turns(() => req.socket.destroyed, res));
      return sendJson(res, 'error' in result ? 400 : 200, result);
    }
    case '/api/event-study': {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'POST only'});
      // The data files, the condition and the timeframe are checked by the study, with messages of its own.
      const request = shape<EventStudyRequest>(await readBody(req), {'horizons?': 'list', 'simulations?': 'number', 'seed?': 'number', 'from?': 'number', 'to?': 'number'});
      const result = await runEventStudy(store, request, turns(() => req.socket.destroyed, res));
      return sendJson(res, 'error' in result ? 400 : 200, result);
    }
    case '/api/seasonality': {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'POST only'});
      const request = shape<SeasonalityRequest>(await readBody(req), {dataset: 'text', timeframe: 'text', 'calendar?': 'text', 'from?': 'number', 'to?': 'number', 'simulations?': 'number', 'seed?': 'number'});
      const result = await runSeasonality(store, request, turns(() => req.socket.destroyed, res));
      return sendJson(res, 'error' in result ? 400 : 200, result);
    }
    case '/api/bar-path': {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'POST only'});
      const request = shape<BarPathRequest>(await readBody(req), {dataset: 'text', timeframe: 'text', t: 'number', 'calendar?': 'text', 'rule?': 'text'});
      const result = await runBarPath(store, markets, request);
      return sendJson(res, 'error' in result ? 400 : 200, result);
    }
    case '/api/path-coverage': {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'POST only'});
      const request = shape<CoverageRequest>(await readBody(req), {dataset: 'text', timeframe: 'text', 'calendar?': 'text', 'from?': 'number', 'to?': 'number'});
      const result = await runCoverage(store, markets, request);
      return sendJson(res, 'error' in result ? 400 : 200, result);
    }
    case '/api/datasets':
      return sendJson(res, 200, store.datasets());
    case '/api/imports':
      return sendJson(res, 200, store.imports());
    case '/api/bars': {
      const id = url.searchParams.get('dataset') ?? '';
      const dataset = store.dataset(id);
      const calendar = store.calendar(url.searchParams.get('calendar') ?? dataset?.defaultCalendar ?? '');
      const timeframe = (url.searchParams.get('timeframe') ?? 'H1') as Timeframe;
      if (!dataset) return sendJson(res, 404, {error: store.absent(id)});
      if (!calendar) return sendJson(res, 400, {error: 'unknown calendar'});
      if (!TIMEFRAMES.includes(timeframe)) return sendJson(res, 400, {error: `unknown timeframe ${timeframe}`});
      if (!atLeast(timeframe, dataset.baseTimeframe)) {
        return sendJson(res, 400, {error: `${dataset.file} holds ${dataset.baseTimeframe} bars, so it cannot be shown as ${timeframe}`});
      }
      const range = store.rangeFor(id, {from: numberParam(url, 'from'), to: numberParam(url, 'to')});
      const parsed = await store.bars(id, range);
      const {bars, outsideSession} = resample(parsed.bars, calendar, timeframe, dataset.baseTimeframe);
      return sendJson(res, 200, {
        dataset: id,
        symbol: dataset.symbol,
        calendar: calendar.id,
        timeframe,
        range: dataset.large ? range : null,
        read: parsed.read,
        report: {...parsed.report, outsideSession},
        bars,
      });
    }
    default:
      return sendJson(res, 404, {error: 'not found'});
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

async function serveStatic(url: URL, res: http.ServerResponse): Promise<void> {
  const relative = path.normalize(unescaped(url.pathname)).replace(/^([/\\])+/, '');
  let file = path.join(uiDist, relative);
  if (!file.startsWith(uiDist)) return sendJson(res, 403, {error: 'forbidden'});
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) file = path.join(uiDist, 'index.html');
  const exists = await stat(file).catch(() => null);
  if (!exists) {
    res.writeHead(500, {'content-type': 'text/plain'});
    res.end('The interface is not built. Run `npm start`, or `npm run dev` while developing.');
    return;
  }
  res.writeHead(200, {'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream'});
  createReadStream(file).pipe(res);
}

/** Answers one request. Whatever goes wrong in it, at any point, is caught by the caller. */
async function answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = address(req.url, host);
  if (url.pathname.startsWith('/api/')) return api(url, req, res);
  if (vite) return new Promise<void>(resolve => vite.middlewares(req, res, () => resolve()));
  return serveStatic(url, res);
}

const vite = dev
  ? await (await import('vite')).createServer({
      configFile: path.join(root, 'packages/ui/vite.config.ts'),
      server: {middlewareMode: true},
      appType: 'spa',
    })
  : null;

const server = http.createServer((req, res) => {
  secure(res);
  arrived(res);
  if (!ownHosts.has((req.headers.host ?? '').toLowerCase())) {
    res.writeHead(421, {'content-type': 'text/plain'});
    res.end(`Latticine answers only at http://${[...ownHosts][0]}/`);
    return;
  }
  answer(req, res).catch(error => {
    // Work whose request was closed has nobody to answer: it was dropped, and a line says so.
    if (error instanceof Abandoned) return console.log(`${req.method} ${req.url} stopped: the request was closed before its answer`);
    // A mistake in the request is answered as one. Anything else is a fault here: it is printed, and answered as 500.
    const mistake = error instanceof ClientError;
    if (!mistake) console.error(error);
    // The answer carries the message of an error and nothing else of it. What is not an error has no message to give.
    const message = error instanceof Error ? error.message : 'a fault in the server, printed where it runs';
    if (!res.headersSent) sendJson(res, mistake ? error.status : 500, {error: message});
  });
});

const listenFault = (error: NodeJS.ErrnoException) =>
  cannotStart(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Is Latticine already running? Set LATTICINE_PORT to use another port.` : `Latticine could not start: ${error.message}`);
server.once('error', listenFault);

server.listen(port, host, () => {
  server.off('error', listenFault);
  // Port 0 asks for any free port (the tests do this), so the real one is read back.
  const bound = (server.address() as {port: number}).port;
  ownHosts = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`]);
  console.log(`Latticine on http://${host}:${bound}/ (${dev ? 'development' : 'built interface'})`);
  console.log(`data: ${dataDirs.join(', ')}`);
  console.log(`your exchanges, instruments and settings: ${home}`);
  console.log(`imported bars: ${storeDir}`);
  for (const {file, reason} of markets.skipped()) console.warn(`left out, and the app started without it: ${file} (${reason})`);
});
