import {type Bars, TIMEFRAME_MINUTES} from '@latticine/core';
import {buildFrame, type Frame, type FrameSpec, type Source} from './frame.ts';

/** The source as it stood at `cut` (UTC seconds): only the bars that had closed by then. */
export function sourceAt(source: Source, cut: number): Source {
  const span = TIMEFRAME_MINUTES[source.timeframe] * 60;
  let n = 0;
  while (n < source.bars.t.length && source.bars.t[n]! + span <= cut) n++;
  const b = source.bars;
  const bars: Bars = {t: b.t.slice(0, n), o: b.o.slice(0, n), h: b.h.slice(0, n), l: b.l.slice(0, n), c: b.c.slice(0, n), v: b.v.slice(0, n)};
  return {...source, bars};
}

export interface LookAheadDifference {
  cut: number;
  column: string;
  /** Opening instant of the bar whose value changed, UTC seconds. */
  bar: number;
  full: number;
  atCut: number;
}

/**
 * Rebuilds the frame from the data as it stood at each cut and compares every column of every
 * bar that had closed by the cut with the full build. Any difference means a value used
 * something that was not yet known. Returns the differences (at most `limit` per cut).
 */
export function checkLookAhead(source: Source, spec: FrameSpec, cuts: number[], full?: Frame, limit = 5): LookAheadDifference[] {
  const whole = full ?? buildFrame(source, spec);
  const out: LookAheadDifference[] = [];
  for (const cut of cuts) {
    const partial = buildFrame(sourceAt(source, cut), {
      ...spec,
      references: spec.references?.map(r => ({...r, source: sourceAt(r.source, cut)})),
    });
    let closed = 0;
    while (closed < whole.close.length && whole.close[closed]! <= cut) closed++;
    let found = 0;
    for (let i = 0; i < closed && found < limit; i++) {
      if (partial.bars.t[i] !== whole.bars.t[i]) {
        out.push({cut, column: 'bar time', bar: whole.bars.t[i]!, full: whole.bars.t[i]!, atCut: partial.bars.t[i] ?? NaN});
        found++;
        continue;
      }
      for (const [name, column] of whole.columns) {
        const a = column.values[i]!;
        const b = partial.columns.get(name)?.values[i] ?? NaN;
        if (a === b || (Number.isNaN(a) && Number.isNaN(b))) continue;
        out.push({cut, column: name, bar: whole.bars.t[i]!, full: a, atCut: b});
        if (++found >= limit) break;
      }
    }
  }
  return out;
}
