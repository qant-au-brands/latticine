/** Bars held column by column. `t` is the bar's opening instant in UTC seconds. */
export interface Bars {
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
}

/** Bars after a calendar has been applied: `d` is each bar's trading day (yyyymmdd). */
export interface SessionBars extends Bars {
  d: number[];
}

export function emptyBars(): Bars {
  return {t: [], o: [], h: [], l: [], c: [], v: []};
}
