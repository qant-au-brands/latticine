import type {StudyRead} from './api.ts';
import {daySpan} from './dates.ts';
import type {EventDoc} from './model.ts';

/** What an event study tab asks the server for. Its dates go as UTC seconds, both days whole; a large file is read for them. */
export function eventRequest(doc: EventDoc, horizons: number[]) {
  return {datasets: doc.datasets, timeframe: doc.timeframe, condition: doc.condition, horizons, simulations: doc.simulations, seed: doc.seed, ...daySpan(doc.from, doc.to)};
}

const whole = (n: number) => n.toLocaleString('en');
/** UTC seconds as 2026-12-21 09:30. */
const minute = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ');

/** What a study read of one of its files, in a sentence: the bars, the span they cover, and whether its dates hold more than one read gives. */
export function readLine(read: StudyRead): string {
  if (read.first === null || read.last === null) return `${read.file}: no bars in these dates.`;
  const span = `${read.file}: ${whole(read.bars)} ${read.bars === 1 ? 'bar' : 'bars'} read, ${minute(read.first)} to ${minute(read.last)} UTC.`;
  return read.cut ? `${span} These are the latest of the ${whole(read.inRange)} bars in its dates: one read gives ${whole(read.limit)}.` : span;
}
