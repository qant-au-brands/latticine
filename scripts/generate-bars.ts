/**
 * Writes a bar file of generated prices, for trying the app on a file of any size and for tests.
 * The prices are a seeded random walk. They are not market data and say nothing about any
 * market: by construction nothing in them can be predicted, which is what makes them useful for
 * checking that an analysis finds nothing where there is nothing.
 *
 *   npx tsx scripts/generate-bars.ts --out <file> [--bars 100000] [--timeframe M1]
 *       [--start 2020-01-06] [--seed 1] [--symbol GENBAR] [--price 1] [--digits 5] [--faults]
 *
 * The same options give the same file, byte for byte. Bars run Monday to Friday, all day, in
 * UTC, in the format the app reads. With --faults, one row of each kind the importer must
 * refuse is planted among the bars, and each is listed on the way out with its line number.
 */
import {createWriteStream} from 'node:fs';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {TIMEFRAME_SECONDS, TIMEFRAMES, type Timeframe} from '@latticine/core';
import {Rng} from '@latticine/research';

export const HEADER = '<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>';

export interface GenerateOptions {
  bars: number;
  timeframe?: Timeframe;
  /** The first day, yyyy-mm-dd; moved on to Monday when it falls on a weekend. */
  start?: string;
  seed?: number;
  symbol?: string;
  /** The first open. */
  price?: number;
  digits?: number;
  faults?: boolean;
}

/** A row planted for the importer to refuse: its line in the file (the header is line 1) and what is wrong with it. */
export interface Planted {
  line: number;
  kind: string;
}

/** The kinds of faulty row, each built from the good row it is planted in front of. */
const FAULTS: {kind: string; make: (f: string[]) => string[]}[] = [
  {kind: 'a day that does not exist (30 February)', make: f => [f[0]!, `${f[1]!.slice(0, 4)}0230`, ...f.slice(2)]},
  {kind: 'a month that does not exist (month 13)', make: f => [f[0]!, `${f[1]!.slice(0, 4)}1345`, ...f.slice(2)]},
  {kind: 'a time that does not exist (25:61:99)', make: f => [f[0]!, f[1]!, '256199', ...f.slice(3)]},
  {kind: 'a date written day first', make: f => [f[0]!, `${f[1]!.slice(6, 8)}/${f[1]!.slice(4, 6)}/${f[1]!.slice(0, 4)}`, ...f.slice(2)]},
  {kind: 'a date written month first', make: f => [f[0]!, `${f[1]!.slice(4, 6)}/${f[1]!.slice(6, 8)}/${f[1]!.slice(0, 4)}`, ...f.slice(2)]},
  {kind: 'an empty open', make: f => [...f.slice(0, 3), '', ...f.slice(4)]},
  {kind: 'an open in hexadecimal', make: f => [...f.slice(0, 3), '0x10', ...f.slice(4)]},
  {kind: 'a negative low', make: f => [...f.slice(0, 5), `-${f[5]!}`, ...f.slice(6)]},
  {kind: 'a close of zero', make: f => [...f.slice(0, 6), '0', f[7]!]},
];

const two = (n: number): string => (n < 10 ? `0${n}` : `${n}`);

/**
 * The lines of a generated file, header first. `planted` fills as the faulty rows go by, so
 * read it once the lines are used up.
 */
export function* generateLines(options: GenerateOptions, planted: Planted[] = []): Generator<string> {
  const {bars, timeframe = 'M1', start = '2020-01-06', seed = 1, symbol = 'GENBAR', price = 1, digits = 5, faults = false} = options;
  if (!Number.isInteger(bars) || bars < 0) throw new Error('bars must be a whole number, zero or more');
  if (!TIMEFRAMES.includes(timeframe)) throw new Error(`timeframe must be one of ${TIMEFRAMES.join(', ')}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(`${start}T00:00:00Z`))) throw new Error('start must be a date, yyyy-mm-dd');
  if (!(price > 0)) throw new Error('price must be above zero');

  const seconds = TIMEFRAME_SECONDS[timeframe];
  const rng = Rng.fromSeed(seed);
  // About two parts in ten thousand a minute, scaled to the bar by the square root of its length.
  const sigma = 0.0002 * Math.sqrt(seconds / 60);
  const tick = 10 ** -digits;
  const every = faults ? Math.max(1, Math.floor(bars / (FAULTS.length + 1))) : 0;

  yield HEADER;
  let line = 1;
  let t = Date.parse(`${start}T00:00:00Z`) / 1000;
  let day = -1;
  let date = '';
  let close = price;
  for (let i = 0; i < bars; i++) {
    // Saturday and Sunday are skipped: the next bar opens at midnight on Monday.
    let weekday = new Date(t * 1000).getUTCDay();
    while (weekday === 6 || weekday === 0) {
      t = (Math.floor(t / 86400) + 1) * 86400;
      weekday = new Date(t * 1000).getUTCDay();
    }
    const today = Math.floor(t / 86400);
    if (today !== day) {
      day = today;
      const d = new Date(t * 1000);
      date = `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}`;
    }
    const inDay = t - today * 86400;
    const time = `${two(Math.floor(inDay / 3600))}${two(Math.floor(inDay / 60) % 60)}${two(inDay % 60)}`;

    const open = close;
    const last = Math.max(tick, open * Math.exp(sigma * rng.normal()));
    const high = Math.max(open, last) + Math.abs(sigma * rng.normal()) * open * 0.5;
    const low = Math.max(tick, Math.min(open, last) - Math.abs(sigma * rng.normal()) * open * 0.5);
    const o = open.toFixed(digits);
    const c = last.toFixed(digits);
    // Rounding can put the high below the open or close, or the low above them; the text is what the file holds, so compare that.
    const h = Math.max(Number(high.toFixed(digits)), Number(o), Number(c)).toFixed(digits);
    const l = Math.min(Number(low.toFixed(digits)), Number(o), Number(c)).toFixed(digits);
    const fields = [symbol, date, time, o, h, l, c, `${1 + rng.below(1000)}`];
    close = Number(c);

    if (every > 0 && (i + 1) % every === 0) {
      const fault = FAULTS[(i + 1) / every - 1];
      if (fault) {
        line++;
        planted.push({line, kind: fault.kind});
        yield fault.make(fields).join(',');
      }
    }
    line++;
    yield fields.join(',');
    t += seconds;
  }
}

/** A generated file as text, for a test that wants a small one in memory. */
export function generateCsv(options: GenerateOptions): {text: string; planted: Planted[]} {
  const planted: Planted[] = [];
  const lines = [...generateLines(options, planted)];
  return {text: `${lines.join('\n')}\n`, planted};
}

/** Writes a generated file, a block at a time, so its size is limited by the disk and not by memory. */
export async function writeBars(file: string, options: GenerateOptions): Promise<{planted: Planted[]}> {
  const planted: Planted[] = [];
  const out = createWriteStream(file, {encoding: 'utf8'});
  let block: string[] = [];
  const flush = async (): Promise<void> => {
    if (block.length === 0) return;
    const text = `${block.join('\n')}\n`;
    block = [];
    if (!out.write(text)) await once(out, 'drain');
  };
  for (const line of generateLines(options, planted)) {
    block.push(line);
    if (block.length >= 50_000) await flush();
  }
  await flush();
  out.end();
  await once(out, 'finish');
  return {planted};
}

async function main(argv: string[]): Promise<void> {
  const value = (name: string): string | undefined => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  const number = (name: string): number | undefined => (value(name) === undefined ? undefined : Number(value(name)));
  const file = value('out');
  if (!file) {
    console.error('usage: npx tsx scripts/generate-bars.ts --out <file> [--bars N] [--timeframe M1] [--start yyyy-mm-dd] [--seed N] [--symbol GENBAR] [--price N] [--digits N] [--faults]');
    process.exitCode = 2;
    return;
  }
  const options: GenerateOptions = {
    bars: number('bars') ?? 100_000,
    timeframe: value('timeframe') as Timeframe | undefined,
    start: value('start'),
    seed: number('seed'),
    symbol: value('symbol'),
    price: number('price'),
    digits: number('digits'),
    faults: argv.includes('--faults'),
  };
  const {planted} = await writeBars(file, options);
  console.log(`${file}: ${options.bars.toLocaleString('en-AU')} generated ${options.timeframe ?? 'M1'} bars (not market data)`);
  for (const p of planted) console.log(`  line ${p.line}: ${p.kind}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error((error as Error).message);
    process.exitCode = 1;
  });
}
