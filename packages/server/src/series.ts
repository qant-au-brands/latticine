import {atLeast, type Timeframe, TIMEFRAMES} from '@latticine/core';
import {buildFrame, evaluate, ExprError, type ExprContext, instrumentsIn, type Source} from '@latticine/research';
import {INDICATORS} from '@latticine/ta';
import type {DataStore} from './data.ts';

/** The indicator list for the chart's picker: everything the descriptor files declare. */
export function indicatorList() {
  return INDICATORS.map(d => ({
    id: d.id,
    name: d.name,
    group: d.group,
    pane: d.pane,
    description: d.description,
    input: d.input,
    params: d.params,
    outputs: d.outputs,
  }));
}

export interface SeriesRequest {
  dataset: string;
  calendar: string;
  timeframe: Timeframe;
  items: {uid: string; expr: string}[];
}

type SeriesItem =
  | {uid: string; text: string; pane: 'price' | 'separate'; outputs: {key: string; label: string; kind: string; style?: string; values: (number | null)[]}[]}
  | {uid: string; error: string; at?: number};

const frames = new Map<string, Promise<ExprContext['frame']>>();

/**
 * Evaluates each chart item's expression on the chart's bars. Other instruments an expression
 * names come from the data files: the one for that symbol whose timeframe fits the chart and
 * whose dates overlap the chart's the most, on its own default calendar.
 */
export async function series(store: DataStore, request: SeriesRequest): Promise<{items: SeriesItem[]} | {error: string}> {
  const dataset = store.dataset(request.dataset);
  const calendar = store.calendar(request.calendar);
  if (!dataset) return {error: `no dataset ${request.dataset}`};
  if (!calendar) return {error: 'unknown calendar'};
  if (!TIMEFRAMES.includes(request.timeframe) || !atLeast(request.timeframe, dataset.baseTimeframe)) return {error: `cannot show ${dataset.file} as ${request.timeframe}`};

  const parsed = await store.parsed(dataset.id);
  const source: Source = {symbol: dataset.symbol, bars: parsed.bars, timeframe: dataset.baseTimeframe, calendar};
  const key = `${dataset.id}|${calendar.id}|${request.timeframe}`;
  let frame = frames.get(key);
  if (!frame) {
    frame = Promise.resolve(buildFrame(source, {timeframe: request.timeframe}));
    frames.set(key, frame);
    if (frames.size > 6) frames.delete(frames.keys().next().value!);
  }
  const ctx: ExprContext = {frame: await frame, source, instruments: new Map()};

  const symbols = [...new Set(store.datasets().map(d => d.symbol))].filter(s => s !== dataset.symbol);
  const items: SeriesItem[] = [];
  for (const item of request.items) {
    try {
      for (const symbol of instrumentsIn(item.expr, symbols)) {
        if (!ctx.instruments!.has(symbol)) ctx.instruments!.set(symbol, await instrument(store, symbol, request.timeframe, parsed.bars.t));
      }
      const result = evaluate(item.expr, ctx);
      items.push({
        uid: item.uid,
        text: result.text,
        pane: result.pane,
        outputs: result.outputs.map(o => ({key: o.key, label: o.label, kind: o.kind, style: o.style, values: Array.from(o.values, v => (Number.isFinite(v) ? v : null))})),
      });
    } catch (e) {
      items.push({uid: item.uid, error: (e as Error).message, at: e instanceof ExprError ? e.at : undefined});
    }
  }
  return {items};
}

async function instrument(store: DataStore, symbol: string, timeframe: Timeframe, chartTimes: number[]): Promise<Source> {
  const first = chartTimes[0] ?? 0;
  const last = chartTimes.at(-1) ?? 0;
  let best: {source: Source; overlap: number} | null = null;
  for (const d of store.datasets().filter(d => d.symbol === symbol && atLeast(timeframe, d.baseTimeframe))) {
    const bars = (await store.parsed(d.id)).bars;
    const overlap = Math.max(0, Math.min(last, bars.t.at(-1) ?? 0) - Math.max(first, bars.t[0] ?? 0));
    const calendar = store.calendar(d.defaultCalendar)!;
    if (!best || overlap > best.overlap) best = {source: {symbol, bars, timeframe: d.baseTimeframe, calendar}, overlap};
  }
  if (!best) throw new ExprError(`no ${symbol} file can be shown at ${timeframe}`, 0);
  return best.source;
}
