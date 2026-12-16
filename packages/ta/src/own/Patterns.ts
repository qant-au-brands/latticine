import {IndicatorInputShape, IndicatorSeries, type OpenHighLowClose} from 'trading-signals';
import {MultiSeries, wholeNumber} from './base.ts';

/*
 * Bar and candle patterns, each true (1) or false (0) on the bar where it completes. They describe
 * the bars' shape only: none of them looks at the trend before it, so a hammer here is the shape,
 * not the shape after a fall.
 */

type Candle = OpenHighLowClose<number>;

interface Shape {
  body: number;
  upper: number;
  lower: number;
  range: number;
  rising: boolean;
  falling: boolean;
}

function shape({open, high, low, close}: Candle): Shape {
  return {
    body: Math.abs(close - open),
    upper: high - Math.max(open, close),
    lower: Math.min(open, close) - low,
    range: high - low,
    rising: close > open,
    falling: close < open,
  };
}

interface Previous {
  previous: Candle | null;
}

/** A pattern of this bar and the one before it. */
abstract class TwoBar extends IndicatorSeries<Candle, Previous> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;

  constructor() {
    super();
    this.state = {previous: null};
  }

  override getRequiredInputs() {
    return 2;
  }

  protected abstract test(bar: Candle, previous: Candle): boolean;

  override update(bar: Candle, replace: boolean) {
    this.trackState(replace);
    const {previous} = this.state;
    this.state = {previous: {open: bar.open, high: bar.high, low: bar.low, close: bar.close}};
    return previous ? this.setResult(this.test(bar, previous) ? 1 : 0, replace) : null;
  }
}

/** The bar's high is below the previous high and its low above the previous low. */
export class InsideBar extends TwoBar {
  protected test(bar: Candle, previous: Candle) {
    return bar.high < previous.high && bar.low > previous.low;
  }
}

/** The bar's high is above the previous high and its low below the previous low. */
export class OutsideBar extends TwoBar {
  protected test(bar: Candle, previous: Candle) {
    return bar.high > previous.high && bar.low < previous.low;
  }
}

/** A pattern of one bar. */
abstract class OneBar extends IndicatorSeries<Candle> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;

  override getRequiredInputs() {
    return 1;
  }

  protected abstract test(s: Shape): boolean;

  override update(bar: Candle, replace: boolean) {
    return this.setResult(this.test(shape(bar)) ? 1 : 0, replace);
  }
}

function ratioOf(ratio: number, what: string): number {
  if (!(ratio > 0)) throw new Error(`${what} must be above 0, not ${ratio}`);
  return ratio;
}

/** The body is at most `ratio` of the bar's range (0.1 by default), on a bar with a range. */
export class Doji extends OneBar {
  constructor(readonly ratio: number = 0.1) {
    super();
    ratioOf(ratio, 'the body ratio');
  }

  protected test(s: Shape) {
    return s.range > 0 && s.body <= this.ratio * s.range;
  }
}

/** A lower shadow at least `ratio` times the body (2 by default), and an upper shadow of at most a tenth of the range. */
export class Hammer extends OneBar {
  constructor(readonly ratio: number = 2) {
    super();
    ratioOf(ratio, 'the shadow ratio');
  }

  protected test(s: Shape) {
    return s.range > 0 && s.lower >= this.ratio * s.body && s.upper <= 0.1 * s.range;
  }
}

/** An upper shadow at least `ratio` times the body (2 by default), and a lower shadow of at most a tenth of the range. */
export class ShootingStar extends OneBar {
  constructor(readonly ratio: number = 2) {
    super();
    ratioOf(ratio, 'the shadow ratio');
  }

  protected test(s: Shape) {
    return s.range > 0 && s.upper >= this.ratio * s.body && s.lower <= 0.1 * s.range;
  }
}

interface Ranges {
  ranges: number[];
}

/** The bar's range is narrower than each of the `period - 1` bars before it (NR4, NR7). */
export class NarrowRange extends IndicatorSeries<Candle, Ranges> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;

  constructor(readonly period: number = 7) {
    super();
    wholeNumber(period, 2);
    this.state = {ranges: []};
  }

  override getRequiredInputs() {
    return this.period;
  }

  override update({high, low}: Candle, replace: boolean) {
    this.trackState(replace);
    const ranges = [...this.state.ranges, high - low].slice(-this.period);
    this.state = {ranges};
    if (ranges.length < this.period) return null;
    const current = ranges.at(-1)!;
    return this.setResult(ranges.slice(0, -1).every(r => current < r) ? 1 : 0, replace);
  }
}

/** Two outputs from this bar and the one before. */
abstract class TwoBarPair<Keys extends string> extends MultiSeries<Record<Keys, boolean>, Candle, Previous> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;

  constructor() {
    super();
    this.state = {previous: null};
  }

  override getRequiredInputs() {
    return 2;
  }

  protected abstract test(bar: Candle, previous: Candle): Record<Keys, boolean>;

  override update(bar: Candle, replace: boolean) {
    this.trackState(replace);
    const {previous} = this.state;
    this.state = {previous: {open: bar.open, high: bar.high, low: bar.low, close: bar.close}};
    if (!previous) {
      if (replace) this.result = this.previousResult;
      return null;
    }
    return this.setResult(this.test(bar, previous), replace);
  }
}

/**
 * Bullish: a falling bar, then a rising bar whose body covers the falling bar's body and is larger.
 * Bearish: the reverse.
 */
export class Engulfing extends TwoBarPair<'bullish' | 'bearish'> {
  protected test(bar: Candle, previous: Candle) {
    const now = shape(bar);
    const before = shape(previous);
    const covers = Math.min(bar.open, bar.close) <= Math.min(previous.open, previous.close) && Math.max(bar.open, bar.close) >= Math.max(previous.open, previous.close);
    const larger = now.body > before.body;
    return {
      bullish: before.falling && now.rising && covers && larger,
      bearish: before.rising && now.falling && covers && larger,
    };
  }
}

/** Up: the bar's low is above the previous high. Down: its high is below the previous low. */
export class Gap extends TwoBarPair<'up' | 'down'> {
  protected test(bar: Candle, previous: Candle) {
    return {up: bar.low > previous.high, down: bar.high < previous.low};
  }
}
