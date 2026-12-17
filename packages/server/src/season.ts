import type {Timeframe} from '@latticine/core';
import {seasonality, type SeasonalityResult} from '@latticine/research';
import type {DataStore} from './data.ts';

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

/** Grids one data file by local time of day and weekday on the chosen calendar. */
export async function runSeasonality(store: DataStore, request: SeasonalityRequest): Promise<(SeasonalityResult & {ms: number}) | {error: string}> {
  const dataset = store.dataset(request.dataset);
  if (!dataset) return {error: `no dataset ${request.dataset}`};
  const calendar = store.calendar(request.calendar ?? dataset.defaultCalendar);
  if (!calendar) return {error: `no calendar ${request.calendar}`};
  const source = {symbol: dataset.symbol, bars: (await store.parsed(dataset.id)).bars, timeframe: dataset.baseTimeframe, calendar};
  try {
    const started = performance.now();
    const result = seasonality(source, {timeframe: request.timeframe, from: request.from, to: request.to, simulations: request.simulations, seed: request.seed});
    return {...result, ms: Math.round(performance.now() - started)};
  } catch (e) {
    return {error: (e as Error).message};
  }
}
