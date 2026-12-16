import {IndicatorInputShape, TradingSignal, type TradingSignals, TrendIndicatorSeries} from 'trading-signals';

interface StreakState {
  previous?: number;
  streak: number;
}

/**
 * How many inputs in a row have risen or fallen: +3 after three rises, -2 after two falls, 0 when
 * an input equals the one before it. The input can be any series, such as the close or another
 * indicator's output, so a streak can be stacked on a moving average to read "rising for 14 bars".
 *
 * Its reading, from `getSignal()`, is bullish once the streak reaches `bars` rises, bearish once it
 * reaches `bars` falls, and sideways in between. That reading describes the input series; what a
 * rule does with it is up to the rule.
 *
 * Our own indicator, built on the library's base class for indicators with a reading, so it
 * behaves like the library's own: `add`, `replace`, warm-up and `getSignal()` all work the same way.
 */
export class Streak extends TrendIndicatorSeries<number, TradingSignals, StreakState> {
  override readonly inputShape = IndicatorInputShape.PRICE;

  constructor(readonly bars: number) {
    super();
    if (!Number.isInteger(bars) || bars < 1) throw new Error(`a streak needs a whole number of bars of at least 1, not ${bars}`);
    this.state = {streak: 0};
  }

  override getRequiredInputs() {
    return 2;
  }

  override update(value: number, replace: boolean) {
    this.trackState(replace);
    const {previous, streak} = this.state;
    if (previous === undefined) {
      this.state = {previous: value, streak: 0};
      return null;
    }
    const next = value > previous ? Math.max(streak, 0) + 1 : value < previous ? Math.min(streak, 0) - 1 : 0;
    this.state = {previous: value, streak: next};
    return this.setResult(next, replace);
  }

  protected calculateSignalState(result?: number | null) {
    if (result === null || result === undefined) return TradingSignal.UNKNOWN;
    if (result >= this.bars) return TradingSignal.BULLISH;
    if (result <= -this.bars) return TradingSignal.BEARISH;
    return TradingSignal.SIDEWAYS;
  }
}
