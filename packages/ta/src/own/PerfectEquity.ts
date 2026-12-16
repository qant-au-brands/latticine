import {IndicatorInputShape} from 'trading-signals';
import {MultiSeries} from './base.ts';

export interface PerfectEquityResult {
  /** The running total of every move so far, from 0 on the first input. */
  equity: number;
  /** The side that was right over the move just made: 1 up, -1 down, 0 unchanged. */
  direction: number;
}

interface PerfectState {
  previous?: number;
  equity: number;
}

/**
 * The perfect equity curve: one unit held long over every move up and short over every move
 * down, with no costs or slippage, so every move adds its full size. On each input it gives the
 * total so far and the side that was right over the move just made.
 *
 * The class itself only reads what it has been given. Its descriptor places `direction` back on
 * the input before, as the position that would have been taken there, which makes that output
 * look one bar ahead. It is the only indicator allowed to: it is a yardstick for correlation and
 * for scoring, never an input to a rule.
 */
export class PerfectEquity extends MultiSeries<PerfectEquityResult, number, PerfectState> {
  override readonly inputShape = IndicatorInputShape.PRICE;

  constructor() {
    super();
    this.state = {equity: 0};
  }

  override getRequiredInputs() {
    return 1;
  }

  override update(value: number, replace: boolean) {
    this.trackState(replace);
    const {previous, equity} = this.state;
    if (previous === undefined) {
      this.state = {previous: value, equity: 0};
      return this.setResult({equity: 0, direction: NaN}, replace);
    }
    const move = value - previous;
    this.state = {previous: value, equity: equity + Math.abs(move)};
    return this.setResult({equity: this.state.equity, direction: Math.sign(move)}, replace);
  }
}
