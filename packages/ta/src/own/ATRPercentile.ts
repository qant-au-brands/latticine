import {ATR, type HighLowClose, IndicatorInputShape, IndicatorSeries} from 'trading-signals';
import {wholeNumber} from './base.ts';

/**
 * Where the average true range stands against its own recent past: of the last `lookback` values
 * of the ATR before this bar's, the percent that this bar's is above. It is 0 where none of them
 * is lower and 100 where every one is. A value equal to this bar's is not below it, so an ATR
 * that has not moved reads 0. There is no value until there are `lookback` values before this one.
 *
 * It runs the library's ATR as it is. The values looked back over are kept here and not in the
 * state the library copies before every input, which at a lookback of 1000 would be a thousand
 * numbers copied for each bar. A replaced bar takes its own value back out first: the ATR has a
 * value for every bar from its first, so a bar that is replaced always put one in.
 */
export class ATRPercentile extends IndicatorSeries<HighLowClose<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;

  readonly #range: ATR;
  /** The last values of the ATR, this bar's last: the lookback and one more at most. */
  readonly #kept: number[] = [];

  constructor(
    period: number,
    readonly lookback: number,
  ) {
    super();
    wholeNumber(lookback, 1, 'the lookback');
    this.#range = new ATR(period);
  }

  override getRequiredInputs() {
    return this.#range.getRequiredInputs() + this.lookback;
  }

  override update(candle: HighLowClose<number>, replace: boolean) {
    const range = this.#range.update(candle, replace);
    if (range === null) return null;
    const kept = this.#kept;
    if (replace && kept.length > 0) kept.pop();
    else if (kept.length > this.lookback) kept.shift();
    kept.push(range);
    if (kept.length <= this.lookback) return null;
    let below = 0;
    for (let i = 0; i < this.lookback; i++) if (kept[i]! < range) below++;
    return this.setResult((100 * below) / this.lookback, replace);
  }
}
