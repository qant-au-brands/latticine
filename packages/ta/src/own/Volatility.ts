import {type HighLow, IndicatorInputShape, IndicatorSeries, type OpenHighLowClose} from 'trading-signals';
import {mean, squares, wholeNumber} from './base.ts';

/*
 * Volatility estimators over the last `interval` bars. Each gives the standard deviation of log
 * returns per bar, not annualised, as the library's Rogers-Satchell does: multiply by the square
 * root of the bars in a year to annualise. A bar with a price of zero or below has no log return,
 * so it makes the result empty while it is in the window.
 */

const LN2 = Math.log(2);
/** ln(a / b), or NaN unless both prices are above zero. */
const ln = (a: number, b: number) => (a > 0 && b > 0 ? Math.log(a / b) : NaN);

interface Terms {
  terms: number[];
}

/** Keeps one term per bar for the last `interval` bars and combines them. */
abstract class PerBar<Input> extends IndicatorSeries<Input, Terms> {
  constructor(
    readonly interval: number,
    min = 1,
  ) {
    super();
    wholeNumber(interval, min);
    this.state = {terms: []};
  }

  override getRequiredInputs() {
    return this.interval;
  }

  protected abstract term(input: Input): number;
  protected abstract combine(terms: number[]): number;

  override update(input: Input, replace: boolean) {
    this.trackState(replace);
    const terms = [...this.state.terms, this.term(input)].slice(-this.interval);
    this.state = {terms};
    return terms.length < this.interval ? null : this.setResult(this.combine(terms), replace);
  }
}

/** Parkinson: from each bar's high and low, sqrt(sum of ln(high / low)^2 / (4 n ln 2)). */
export class ParkinsonVolatility extends PerBar<HighLow<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW;

  protected term({high, low}: HighLow<number>) {
    return ln(high, low) ** 2;
  }

  protected combine(terms: number[]) {
    return Math.sqrt(terms.reduce((s, v) => s + v, 0) / (4 * terms.length * LN2));
  }
}

/** Garman-Klass: sqrt(mean of 0.5 ln(high / low)^2 - (2 ln 2 - 1) ln(close / open)^2). */
export class GarmanKlassVolatility extends PerBar<OpenHighLowClose<number>> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;

  protected term({open, high, low, close}: OpenHighLowClose<number>) {
    return 0.5 * ln(high, low) ** 2 - (2 * LN2 - 1) * ln(close, open) ** 2;
  }

  protected combine(terms: number[]) {
    return Math.sqrt(mean(terms));
  }
}

/** Average of each bar's high minus low. On daily bars, `AVERAGE_RANGE(14, D1)`, it is the average daily range. */
export class AverageRange extends PerBar<HighLow<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW;

  protected term({high, low}: HighLow<number>) {
    return high - low;
  }

  protected combine(terms: number[]) {
    return mean(terms);
  }
}

interface WithPrevious {
  previousClose: number | null;
  terms: {gap: number; body: number; rs: number}[];
}

/** Needs the previous bar's close as well as this bar's prices. */
abstract class FromPreviousClose extends IndicatorSeries<OpenHighLowClose<number>, WithPrevious> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;

  constructor(readonly interval: number) {
    super();
    wholeNumber(interval, 2);
    this.state = {previousClose: null, terms: []};
  }

  override getRequiredInputs() {
    return this.interval + 1;
  }

  protected abstract combine(terms: WithPrevious['terms']): number;

  override update({open, high, low, close}: OpenHighLowClose<number>, replace: boolean) {
    this.trackState(replace);
    const {previousClose} = this.state;
    const terms =
      previousClose === null
        ? this.state.terms
        : [
            ...this.state.terms,
            {
              gap: ln(open, previousClose),
              body: ln(close, open),
              rs: ln(high, close) * ln(high, open) + ln(low, close) * ln(low, open),
            },
          ].slice(-this.interval);
    this.state = {previousClose: close, terms};
    return terms.length < this.interval ? null : this.setResult(this.combine(terms), replace);
  }
}

/** Close to close: the sample standard deviation of the last `interval` log returns. */
export class HistoricalVolatility extends FromPreviousClose {
  protected combine(terms: WithPrevious['terms']) {
    const returns = terms.map(t => t.gap + t.body);
    return Math.sqrt(squares(returns) / (returns.length - 1));
  }
}

/**
 * Yang-Zhang: the variance of the opening jumps, plus k times the variance of open to close,
 * plus (1 - k) times the Rogers-Satchell term, with k = 0.34 / (1.34 + (n + 1) / (n - 1)).
 */
export class YangZhangVolatility extends FromPreviousClose {
  protected combine(terms: WithPrevious['terms']) {
    const n = terms.length;
    const gaps = terms.map(t => t.gap);
    const bodies = terms.map(t => t.body);
    const k = 0.34 / (1.34 + (n + 1) / (n - 1));
    const variance = squares(gaps) / (n - 1) + k * (squares(bodies) / (n - 1)) + (1 - k) * mean(terms.map(t => t.rs));
    return Math.sqrt(variance);
  }
}
