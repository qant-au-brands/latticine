import {IndicatorInputShape, IndicatorSeries} from 'trading-signals';

interface WindowState {
  window: number[];
}

abstract class Extreme extends IndicatorSeries<number, WindowState> {
  override readonly inputShape = IndicatorInputShape.PRICE;

  constructor(readonly interval: number) {
    super();
    if (!Number.isInteger(interval) || interval < 1) throw new Error(`the period must be a whole number of at least 1, not ${interval}`);
    this.state = {window: []};
  }

  override getRequiredInputs() {
    return this.interval;
  }

  protected abstract pick(values: number[]): number;

  override update(value: number, replace: boolean) {
    this.trackState(replace);
    const window = [...this.state.window, value].slice(-this.interval);
    this.state = {window};
    return window.length < this.interval ? null : this.setResult(this.pick(window), replace);
  }
}

/**
 * The highest input over the last `interval` bars, this one included. On the highs it is the
 * highest high (`HH` in an expression); on any other series, the highest value of it.
 */
export class Highest extends Extreme {
  protected pick(values: number[]) {
    return Math.max(...values);
  }
}

/** The lowest input over the last `interval` bars, this one included (`LL` on the lows). */
export class Lowest extends Extreme {
  protected pick(values: number[]) {
    return Math.min(...values);
  }
}
