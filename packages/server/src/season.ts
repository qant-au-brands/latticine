import {type Timeframe, ymdToMs} from '@latticine/core';
import {seasonalitySteps, type SeasonalityResult} from '@latticine/research';
import type {DataStore, StudyRead} from './data.ts';
import {Abandoned, finish, noTurns, type Turn} from './work.ts';

export interface SeasonalityRequest {
  dataset: string;
  timeframe: Timeframe;
  /** Defaults to the file's own calendar. */
  calendar?: string;
  from?: number;
  to?: number;
  simulations?: number;
  seed?: number;
}

/**
 * The UTC seconds to read from a large file for trading days from..to (yyyymmdd). A trading day
 * can start the evening before its date, so a day is added on each side; the grid keeps only
 * the trading days asked for.
 */
function dayRange(from: number | undefined, to: number | undefined): {from?: number; to?: number} {
  return {from: from ? ymdToMs(from) / 1000 - 86_400 : undefined, to: to ? ymdToMs(to) / 1000 + 2 * 86_400 : undefined};
}

/** Grids one data file by local time of day and weekday on the chosen calendar. */
export async function runSeasonality(store: DataStore, request: SeasonalityRequest, turn: Turn = noTurns): Promise<(SeasonalityResult & {reads: StudyRead[]; ms: number}) | {error: string}> {
  const dataset = store.dataset(request.dataset);
  if (!dataset) return {error: store.absent(request.dataset)};
  const calendar = store.calendar(request.calendar ?? dataset.defaultCalendar);
  if (!calendar) return {error: `no calendar ${request.calendar}`};
  const got = await store.bars(dataset.id, dayRange(request.from, request.to));
  const source = {symbol: dataset.symbol, bars: got.bars, timeframe: dataset.baseTimeframe, calendar};
  try {
    const started = performance.now();
    const result = await finish(seasonalitySteps(source, {timeframe: request.timeframe, from: request.from, to: request.to, simulations: request.simulations, seed: request.seed}), turn);
    return {...result, reads: [{dataset: dataset.id, file: dataset.file, ...got.read}], ms: Math.round(performance.now() - started)};
  } catch (e) {
    if (e instanceof Abandoned) throw e;
    return {error: (e as Error).message};
  }
}
