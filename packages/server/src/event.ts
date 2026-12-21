import {atLeast, type Timeframe, TIMEFRAMES} from '@latticine/core';
import {eventStudySteps, type EventStudyResult, ExprError, instrumentsIn, type Source} from '@latticine/research';
import type {DataStore, StudyRead} from './data.ts';
import {instrument, otherSymbols} from './instruments.ts';
import {Abandoned, finish, noTurns, type Turn} from './work.ts';

export interface EventStudyRequest {
  datasets: string[];
  timeframe: Timeframe;
  condition: string;
  horizons?: number[];
  simulations?: number;
  seed?: number;
  /** For large files, the span to read (UTC seconds); see DataStore.bars. */
  from?: number;
  to?: number;
}

/**
 * Runs an event study on the chosen data files, each on its own default calendar. Other
 * instruments the condition names come from the data files, as for the chart's expressions.
 */
export async function runEventStudy(store: DataStore, request: EventStudyRequest, turn: Turn = noTurns): Promise<(EventStudyResult & {reads: StudyRead[]; ms: number}) | {error: string; at?: number}> {
  if (!Array.isArray(request.datasets) || request.datasets.length === 0) return {error: 'choose at least one data file'};
  if (typeof request.condition !== 'string' || !request.condition.trim()) return {error: 'write a condition, such as RSI(14) < 30', at: 0};
  if (!TIMEFRAMES.includes(request.timeframe)) return {error: `unknown timeframe ${request.timeframe}`};

  const sources: Source[] = [];
  /** What was read of each file, in the order they were chosen. */
  const reads: StudyRead[] = [];
  for (const id of request.datasets) {
    const dataset = store.dataset(id);
    if (!dataset) return {error: store.absent(id)};
    if (!atLeast(request.timeframe, dataset.baseTimeframe)) return {error: `${dataset.file} holds ${dataset.baseTimeframe} bars, so it cannot be studied at ${request.timeframe}`};
    const calendar = store.calendar(dataset.defaultCalendar);
    if (!calendar) return {error: `no calendar ${dataset.defaultCalendar} for ${dataset.file}`};
    const got = await store.bars(id, {from: request.from, to: request.to});
    sources.push({symbol: dataset.symbol, bars: got.bars, timeframe: dataset.baseTimeframe, calendar});
    reads.push({dataset: id, file: dataset.file, ...got.read});
  }

  try {
    const first = Math.min(...sources.map(s => s.bars.t[0] ?? Infinity));
    const last = Math.max(...sources.map(s => s.bars.t.at(-1) ?? -Infinity));
    const others = new Map<string, Source>();
    for (const symbol of instrumentsIn(request.condition, otherSymbols(store, sources.map(s => s.symbol)))) {
      others.set(symbol, await instrument(store, symbol, request.timeframe, first, last));
    }
    const started = performance.now();
    const result = await finish(eventStudySteps(sources, {condition: request.condition, timeframe: request.timeframe, horizons: request.horizons, simulations: request.simulations, seed: request.seed}, others), turn);
    return {...result, reads, ms: Math.round(performance.now() - started)};
  } catch (e) {
    if (e instanceof Abandoned) throw e;
    return {error: (e as Error).message, at: e instanceof ExprError ? e.at : undefined};
  }
}
