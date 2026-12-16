import {type OpenHighLowClose, TechnicalIndicator} from 'trading-signals';

/** A candle with its trading day (yyyymmdd) from the chart's calendar. */
export type DayCandle = OpenHighLowClose<number> & {day: number};

/**
 * An indicator whose result is an object of several outputs and that gives no reading. It keeps
 * the result before the last one, so `replace()` can put it back, as the library's series do.
 */
export abstract class MultiSeries<Result, Input, State extends object = Record<string, never>> extends TechnicalIndicator<Result, Input, State> {
  protected previousResult?: Result;

  protected setResult(value: Result, replace: boolean): Result {
    if (replace) this.result = this.previousResult;
    this.previousResult = this.result;
    return (this.result = value);
  }
}

/** Throws unless `value` is a whole number of at least `min`. */
export function wholeNumber(value: number, min: number, what = 'the period'): void {
  if (!Number.isInteger(value) || value < min) throw new Error(`${what} must be a whole number of at least ${min}, not ${value}`);
}

export function mean(values: readonly number[]): number {
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** The sum of squared differences from the mean. */
export function squares(values: readonly number[], m = mean(values)): number {
  let sum = 0;
  for (const v of values) sum += (v - m) ** 2;
  return sum;
}
