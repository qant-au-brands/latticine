import {IndicatorInputShape, IndicatorSeries} from 'trading-signals';
import {mean, squares, wholeNumber} from './base.ts';

interface WindowState {
  window: number[];
}

/** Sample (divides by n - 1) or population (divides by n). */
export type Basis = 'sample' | 'population';

/** A statistic of the last `size` inputs, this one included. */
abstract class Rolling extends IndicatorSeries<number, WindowState> {
  override readonly inputShape = IndicatorInputShape.PRICE;

  constructor(
    readonly interval: number,
    min: number,
  ) {
    super();
    wholeNumber(interval, min);
    this.state = {window: []};
  }

  /** How many inputs the statistic reads. */
  protected get size(): number {
    return this.interval;
  }

  override getRequiredInputs() {
    return this.size;
  }

  protected abstract compute(window: number[]): number;

  override update(value: number, replace: boolean) {
    this.trackState(replace);
    const window = [...this.state.window, value].slice(-this.size);
    this.state = {window};
    return window.length < this.size ? null : this.setResult(this.compute(window), replace);
  }
}

function basisOf(basis: string): Basis {
  if (basis !== 'sample' && basis !== 'population') throw new Error(`the basis must be sample or population, not ${basis}`);
  return basis;
}

/** Variance of the last `interval` inputs: sample (n - 1) by default, or population (n). */
export class Variance extends Rolling {
  readonly basis: Basis;

  constructor(interval: number, basis: string = 'sample') {
    super(interval, basis === 'population' ? 1 : 2);
    this.basis = basisOf(basis);
  }

  protected compute(window: number[]) {
    return squares(window) / (this.basis === 'sample' ? window.length - 1 : window.length);
  }
}

/** Standard deviation of the last `interval` inputs: sample (n - 1) by default, or population (n). */
export class StandardDeviation extends Variance {
  protected override compute(window: number[]) {
    return Math.sqrt(super.compute(window));
  }
}

/** The z-scores of a window, using the sample standard deviation; empty when the values are all equal. */
function zScores(window: number[]): number[] {
  // Equal values are found by comparing them. Their mean is often not the value itself in
  // floating point, and the deviation then comes out near 1e-17 where it should be zero.
  const first = window[0];
  if (window.every(v => v === first)) return [];
  const m = mean(window);
  const sd = Math.sqrt(squares(window, m) / (window.length - 1));
  return sd === 0 ? [] : window.map(v => (v - m) / sd);
}

/**
 * Adjusted sample skewness (G1): n / ((n - 1)(n - 2)) times the sum of the cubed z-scores.
 * Positive when the window has a longer tail above its mean. Empty when every value is equal.
 */
export class Skewness extends Rolling {
  constructor(interval: number) {
    super(interval, 3);
  }

  protected compute(window: number[]) {
    const z = zScores(window);
    if (z.length === 0) return NaN;
    const n = window.length;
    return (n / ((n - 1) * (n - 2))) * z.reduce((s, v) => s + v ** 3, 0);
  }
}

/**
 * Sample excess kurtosis (G2): 0 for a normal distribution, positive for heavier tails. Empty when
 * every value is equal.
 */
export class Kurtosis extends Rolling {
  constructor(interval: number) {
    super(interval, 4);
  }

  protected compute(window: number[]) {
    const z = zScores(window);
    if (z.length === 0) return NaN;
    const n = window.length;
    const fourth = z.reduce((s, v) => s + v ** 4, 0);
    return ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * fourth - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
  }
}

/** The middle value of the last `interval` inputs; the mean of the two middle values for an even count. */
export class Median extends Rolling {
  constructor(interval: number) {
    super(interval, 1);
  }

  protected compute(window: number[]) {
    const sorted = [...window].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  }
}

/**
 * Where this input ranks among the `interval` inputs before it, from 0 (below all of them) to 100
 * (above all of them). A value equal to an earlier one counts half: 100 * (below + equal / 2) / interval.
 */
export class PercentileRank extends Rolling {
  constructor(interval: number) {
    super(interval, 1);
  }

  protected override get size() {
    return this.interval + 1;
  }

  protected compute(window: number[]) {
    const current = window.at(-1)!;
    let below = 0;
    let equal = 0;
    for (const v of window.slice(0, -1)) {
      if (v < current) below++;
      else if (v === current) equal++;
    }
    return (100 * (below + equal / 2)) / this.interval;
  }
}
