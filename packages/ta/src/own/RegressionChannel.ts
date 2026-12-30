import {IndicatorInputShape, LinearRegression} from 'trading-signals';
import {MultiSeries, wholeNumber} from './base.ts';

export interface ChannelLines {
  middle: number;
  upper: number;
  lower: number;
}

/**
 * The least squares line through the last `period` values, with a channel about it. `middle` is
 * the line at the newest value. `upper` and `lower` are `width` standard errors of the line above
 * and below that: the root of the sum of the squared distances of the values from the line, over
 * `period - 2`, the line itself using up two of them. So the period is 3 at least.
 *
 * Each bar gives the end of the line fitted to the values up to it, so over a chart the three are
 * curves and not a ruler laid back over the last bars. A straight channel drawn back from the
 * newest bar would show, at the bars before it, a line that was not known then.
 *
 * It runs the library's linear regression as it is, and measures the distances from that line
 * over the values the library keeps for it. A test holds `middle` to the library's intercept and
 * slope on every bar.
 */
export class RegressionChannel extends MultiSeries<ChannelLines, number> {
  override readonly inputShape = IndicatorInputShape.PRICE;

  readonly #line: LinearRegression;

  constructor(
    period: number,
    readonly width: number,
  ) {
    super();
    wholeNumber(period, 3);
    if (!(width > 0)) throw new Error(`the width must be above 0, not ${width}`);
    this.#line = new LinearRegression(period);
  }

  override getRequiredInputs() {
    return this.#line.getRequiredInputs();
  }

  override update(price: number, replace: boolean) {
    const line = this.#line.update(price, replace);
    if (line === null) return null;
    const values = this.#line.prices;
    let squares = 0;
    for (let i = 0; i < values.length; i++) squares += (values[i]! - line.intercept - line.slope * i) ** 2;
    // The library's forecast is the line one bar past the newest value; this is the line at it.
    const middle = line.intercept + line.slope * (values.length - 1);
    const reach = this.width * Math.sqrt(squares / (values.length - 2));
    return this.setResult({middle, upper: middle + reach, lower: middle - reach}, replace);
  }
}
