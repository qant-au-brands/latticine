import {atLeast, type Timeframe, TIMEFRAMES} from '@latticine/core';
import {buildFrame, evaluate, ExprError, type ExprContext, instrumentsIn, type Source} from '@latticine/research';
import {indicators} from '@latticine/ta';
import type {DataStore, ReadInfo} from './data.ts';
import {instrument, otherSymbols} from './instruments.ts';
import {noTurns, type Turn} from './work.ts';

/** The indicator list for the chart's picker: everything the descriptor files declare. */
export function indicatorList() {
  return indicators().map(d => ({
    id: d.id,
    name: d.name,
    group: d.group,
    pane: d.pane,
    description: d.description,
    input: d.input,
    params: d.params,
    outputs: d.outputs,
    levels: d.descriptor.levels,
    fills: d.descriptor.fills,
  }));
}

export interface SeriesRequest {
  dataset: string;
  calendar: string;
  timeframe: Timeframe;
  items: {uid: string; expr: string}[];
  /** For a large file, the span to read (UTC seconds); see DataStore.bars. */
  from?: number;
  to?: number;
}

type SeriesItem =
  | {uid: string; text: string; pane: 'price' | 'separate'; outputs: {key: string; label: string; kind: string; style?: string; pane?: 'price' | 'separate'; looksAhead?: string[]; values: (number | null)[]}[]}
  | {uid: string; error: string; at?: number};

type Frame = ExprContext['frame'];
/** The frames kept between requests, the newest last. */
const frames = new Map<string, Frame>();
/** At most this many frames are kept; together they hold no more bars than one read of a file gives. */
const FRAMES_KEPT = 6;

/**
 * Evaluates each chart item's expression on the chart's bars. Other instruments an expression
 * names come from the data files: the one for that symbol whose timeframe fits the chart and
 * whose dates overlap the chart's the most, on its own default calendar.
 */
export async function series(store: DataStore, request: SeriesRequest, turn: Turn = noTurns): Promise<{items: SeriesItem[]; read: ReadInfo} | {error: string}> {
  const dataset = store.dataset(request.dataset);
  const calendar = store.calendar(request.calendar);
  if (!dataset) return {error: store.absent(request.dataset)};
  if (!calendar) return {error: 'unknown calendar'};
  if (!TIMEFRAMES.includes(request.timeframe) || !atLeast(request.timeframe, dataset.baseTimeframe)) return {error: `cannot show ${dataset.file} as ${request.timeframe}`};

  const range = store.rangeFor(dataset.id, {from: request.from, to: request.to});
  const parsed = await store.bars(dataset.id, range);
  const source: Source = {symbol: dataset.symbol, bars: parsed.bars, timeframe: dataset.baseTimeframe, calendar};
  // A frame is built from one read of one file, with the hours of one exchange, at one
  // timeframe. The key holds the hash of what was imported and the content of the exchange, not
  // its id alone: a file imported again, or an exchange saved with other hours, never meets a
  // frame that was built before.
  const key = JSON.stringify([dataset.id, parsed.hash, calendar.spec, request.timeframe, range.from ?? null, range.to ?? null]);
  const frame = frames.get(key) ?? buildFrame(source, {timeframe: request.timeframe});
  frames.delete(key);
  frames.set(key, frame);
  let held = 0;
  for (const kept of frames.values()) held += kept.close.length;
  for (const [oldest, kept] of frames) {
    if (frames.size === 1 || (frames.size <= FRAMES_KEPT && held <= store.readLimit)) break;
    frames.delete(oldest);
    held -= kept.close.length;
  }
  const ctx: ExprContext = {frame, source, instruments: new Map()};

  const symbols = otherSymbols(store, [dataset.symbol]);
  const items: SeriesItem[] = [];
  for (const item of request.items) {
    // Between the lines of a chart, each of which may take seconds.
    await turn();
    try {
      for (const symbol of instrumentsIn(item.expr, symbols)) {
        if (!ctx.instruments!.has(symbol)) ctx.instruments!.set(symbol, await instrument(store, symbol, request.timeframe, parsed.bars.t[0] ?? 0, parsed.bars.t.at(-1) ?? 0));
      }
      const result = evaluate(item.expr, ctx);
      items.push({
        uid: item.uid,
        text: result.text,
        pane: result.pane,
        outputs: result.outputs.map(o => ({key: o.key, label: o.label, kind: o.kind, style: o.style, ...(o.pane ? {pane: o.pane} : {}), ...(o.looksAhead ? {looksAhead: o.looksAhead} : {}), values: Array.from(o.values, v => (Number.isFinite(v) ? v : null))})),
      });
    } catch (e) {
      items.push({uid: item.uid, error: (e as Error).message, at: e instanceof ExprError ? e.at : undefined});
    }
  }
  return {items, read: parsed.read};
}
