import {IndicatorInputShape, IndicatorSeries} from 'trading-signals';
import {wholeNumber} from './base.ts';

/** The smallest block the rescaled range is worked on. */
const SMALLEST = 8;

/**
 * The rescaled range of `size` values from `start`: the range of their running sum about their
 * mean, over their standard deviation (which divides by the count). NaN where the values are all
 * the same, as there is no deviation to measure the range in.
 */
export function rescaledRange(values: readonly number[], start: number, size: number): number {
  const first = values[start]!;
  let total = 0;
  let same = true;
  for (let i = start; i < start + size; i++) {
    total += values[i]!;
    // Equal values are found by comparing them: their mean is often not the value itself in
    // floating point, and the deviation then comes out near 1e-17 where it should be nought.
    if (values[i] !== first) same = false;
  }
  if (same) return NaN;
  const mean = total / size;
  let run = 0;
  let top = 0;
  let bottom = 0;
  let squares = 0;
  for (let i = start; i < start + size; i++) {
    const off = values[i]! - mean;
    run += off;
    if (run > top) top = run;
    else if (run < bottom) bottom = run;
    squares += off * off;
  }
  return (top - bottom) / Math.sqrt(squares / size);
}

/**
 * The Hurst exponent of the last `period` changes in the log of the input, by the rescaled range:
 * about 0.5 for a series with no memory, above it where moves tend to carry on (persistence),
 * and below it where they tend to turn back (reversion). It says how a series has moved, not
 * which way, so it gives no reading.
 *
 * - The changes are taken whole, then as 2 blocks of half the length, then 4 of a quarter, and so
 *   on while a block has 8 changes at least. A length that does not divide is rounded down, and
 *   the blocks are counted back from the newest change, so the oldest are the ones left out.
 * - Each block has a rescaled range (see `rescaledRange`), and each length the average of those
 *   of its blocks.
 * - The value is the slope of the least squares line of the log of that average on the log of
 *   the length.
 *
 * This is the plain estimate, with no correction for short windows, so a series with no memory
 * reads a little above 0.5: about 0.57 at a period of 128, and nearer 0.5 the longer the period.
 * It can pass a little outside 0 and 1. The period is 32 at least, which gives three lengths to
 * put the line through. Where the changes of any block are all the same, as where the input has
 * not moved, there is no value.
 *
 * The rescaled range of a block does not change once its last change is in. So each is worked
 * once, when its block is the newest of its length, and kept for the bars on which that block is
 * one of the earlier ones: a bar works one block of each length and not all of them. The changes
 * and what is kept are held here and not in the state the library copies before every input,
 * which at a period of 1024 would be thousands of numbers copied for each bar.
 */
export class Hurst extends IndicatorSeries<number> {
  override readonly inputShape = IndicatorInputShape.PRICE;

  /** The lengths of block, from the whole period down by halves. There are 1, 2, 4 ... blocks of them. */
  readonly #sizes: number[] = [];
  /** For each length, the rescaled range of the block that ended at each of the last changes, by its number. */
  readonly #ranges: Float64Array[] = [];
  /** The last changes in the log of the input, the newest last: the period at most. */
  readonly #changes: number[] = [];
  /** How many inputs there have been. */
  #inputs = 0;
  /** The newest input, and the one before it. */
  #last = NaN;
  #before = NaN;

  constructor(readonly period: number) {
    super();
    wholeNumber(period, 4 * SMALLEST);
    for (let size = period; size >= SMALLEST; size = Math.floor(size / 2)) {
      this.#sizes.push(size);
      this.#ranges.push(new Float64Array(period));
    }
  }

  /** The period is in changes, and the first input has none. */
  override getRequiredInputs() {
    return this.period + 1;
  }

  override update(value: number, replace: boolean) {
    const changes = this.#changes;
    if (!replace) {
      this.#inputs++;
      this.#before = this.#last;
    }
    this.#last = value;
    if (this.#inputs === 1) return null;
    // A replaced input takes its own change back out; a new one pushes the oldest out of a full window.
    if (replace) changes.pop();
    else if (changes.length === this.period) changes.shift();
    changes.push(Math.log(value / this.#before));
    // The newest block of each length there are changes enough for, kept under the number of its last change.
    const at = (this.#inputs - 1) % this.period;
    this.#sizes.forEach((size, k) => {
      if (changes.length >= size) this.#ranges[k]![at] = rescaledRange(changes, changes.length - size, size);
    });
    if (changes.length < this.period) return null;
    return this.setResult(this.#slope(), replace);
  }

  /** The slope of the log of the average rescaled range on the log of the length of the block. */
  #slope(): number {
    const newest = this.#inputs - 1;
    let [points, sumX, sumY, sumXY, sumXX] = [0, 0, 0, 0, 0];
    this.#sizes.forEach((size, k) => {
      const blocks = 2 ** k;
      let ranges = 0;
      for (let b = 0; b < blocks; b++) ranges += this.#ranges[k]![(newest - b * size) % this.period]!;
      const x = Math.log(size);
      const y = Math.log(ranges / blocks);
      points++;
      sumX += x;
      sumY += y;
      sumXY += x * y;
      sumXX += x * x;
    });
    return (points * sumXY - sumX * sumY) / (points * sumXX - sumX * sumX);
  }
}
