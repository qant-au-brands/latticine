import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {atLeast, resample, type Timeframe, TIMEFRAMES} from '@latticine/core';
import {DataStore} from './data.ts';
import {type EventStudyRequest, runEventStudy} from './event.ts';
import {runSeasonality, type SeasonalityRequest} from './season.ts';
import {indicatorList, series, type SeriesRequest} from './series.ts';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const dev = process.argv.includes('--dev');
const host = '127.0.0.1';
const port = Number(process.env.LATTICINE_PORT ?? 4810);
const dataDirs = (process.env.LATTICINE_DATA ?? path.join(root, 'fixtures/bars')).split(path.delimiter).filter(Boolean);
const uiDist = path.join(root, 'packages/ui/dist');

const store = new DataStore(dataDirs, path.join(root, 'calendars'));
await store.load();

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error('request too large');
  }
  return JSON.parse(body);
}

async function api(url: URL, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  switch (url.pathname) {
    case '/api/indicators':
      return sendJson(res, 200, indicatorList());
    case '/api/series': {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'POST only'});
      const result = await series(store, (await readBody(req)) as SeriesRequest);
      return sendJson(res, 'error' in result ? 400 : 200, result);
    }
    case '/api/event-study': {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'POST only'});
      const result = await runEventStudy(store, (await readBody(req)) as EventStudyRequest);
      return sendJson(res, 'error' in result ? 400 : 200, result);
    }
    case '/api/seasonality': {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'POST only'});
      const result = await runSeasonality(store, (await readBody(req)) as SeasonalityRequest);
      return sendJson(res, 'error' in result ? 400 : 200, result);
    }
    case '/api/datasets':
      return sendJson(res, 200, store.datasets());
    case '/api/calendars':
      return sendJson(res, 200, store.calendars());
    case '/api/bars': {
      const id = url.searchParams.get('dataset') ?? '';
      const dataset = store.dataset(id);
      const calendar = store.calendar(url.searchParams.get('calendar') ?? dataset?.defaultCalendar ?? '');
      const timeframe = (url.searchParams.get('timeframe') ?? 'H1') as Timeframe;
      if (!dataset) return sendJson(res, 404, {error: `no dataset ${id}`});
      if (!calendar) return sendJson(res, 400, {error: 'unknown calendar'});
      if (!TIMEFRAMES.includes(timeframe)) return sendJson(res, 400, {error: `unknown timeframe ${timeframe}`});
      if (!atLeast(timeframe, dataset.baseTimeframe)) {
        return sendJson(res, 400, {error: `${dataset.file} holds ${dataset.baseTimeframe} bars, so it cannot be shown as ${timeframe}`});
      }
      const parsed = await store.parsed(id);
      const {bars, outsideSession} = resample(parsed.bars, calendar, timeframe, dataset.baseTimeframe);
      return sendJson(res, 200, {
        dataset: id,
        symbol: dataset.symbol,
        calendar: calendar.id,
        timeframe,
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
  const relative = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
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

const vite = dev
  ? await (await import('vite')).createServer({
      configFile: path.join(root, 'packages/ui/vite.config.ts'),
      server: {middlewareMode: true},
      appType: 'spa',
    })
  : null;

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${host}`);
  const handle = url.pathname.startsWith('/api/')
    ? api(url, req, res)
    : vite
      ? new Promise<void>(resolve => vite.middlewares(req, res, () => resolve()))
      : serveStatic(url, res);
  handle.catch(error => {
    console.error(error);
    if (!res.headersSent) sendJson(res, 500, {error: String(error?.message ?? error)});
  });
});

server.listen(port, host, () => {
  console.log(`Latticine on http://${host}:${port}/ (${dev ? 'development' : 'built interface'})`);
  console.log(`data: ${dataDirs.join(', ')}`);
});
