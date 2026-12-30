import {ATR, EMA, type HighLowClose, IndicatorInputShape, type MACDResult, TradingSignal, type TradingSignals, TrendIndicator} from 'trading-signals';

interface Normalised {
  /** How many closes have come in, counted no further than the slow period. */
  closes: number;
  /** The signal after the last bar, or null before the first line. */
  signal: number | null;
}

/**
 * MACD measured in average true ranges: the fast average of the close less the slow one, over the
 * ATR, times 100. A plain MACD is in the units of the price, so the same number is a large move
 * on one instrument and nothing on another. This one reads the same on any of them, which is what
 * lets a level be drawn at a fixed number. The signal is the exponential average of the line, and
 * the histogram is the line less its signal.
 *
 * It runs the library's averages of the close and its ATR as they are, and gives a line from the
 * bar the library's MACD does, or from the first bar with an ATR where that is later. A test holds
 * the top of the fraction to the library's MACD line and the bottom to its ATR on every bar.
 *
 * Where the ATR is nought the price has not moved since the first bar. The fraction is nought over
 * nought, and the bar has no value. Its line is not in the signal either, which begins as the
 * first line there is. That is why the signal is kept here and not in an average of the library's:
 * an average cannot give back a line it was fed, when the bar that had it is replaced by one
 * with none. The sum is the library's, and a test holds the signal to the library's average.
 */
export class NormalisedMACD extends TrendIndicator<MACDResult, HighLowClose<number>, Normalised> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;

  readonly #fast: EMA;
  readonly #slow: EMA;
  readonly #range: ATR;
  /** The weight of the newest line in the signal. */
  readonly #weight: number;

  constructor(fast: number, slow: number, signal: number, atr: number) {
    super();
    this.#fast = new EMA(fast);
    this.#slow = new EMA(slow);
    this.#range = new ATR(atr);
    this.#weight = 2 / (signal + 1);
    this.state = {closes: 0, signal: null};
  }

  override getRequiredInputs() {
    return Math.max(this.#slow.getRequiredInputs(), this.#range.getRequiredInputs());
  }

  override update(candle: HighLowClose<number>, replace: boolean) {
    this.trackState(replace);
    const fast = this.#fast.update(candle.close, replace);
    const slow = this.#slow.update(candle.close, replace);
    const range = this.#range.update(candle, replace);
    const closes = Math.min(this.state.closes + 1, this.#slow.interval);
    this.state.closes = closes;
    if (closes < this.#slow.interval || range === null || range === 0) {
      // A replaced bar that had a value has none now.
      if (replace) this.result = this.previousResult;
      return null;
    }
    const macd = ((fast - slow) / range) * 100;
    const signal = this.state.signal === null ? macd : macd * this.#weight + this.state.signal * (1 - this.#weight);
    this.state.signal = signal;
    return this.setResult({macd, signal, histogram: macd - signal}, replace);
  }

  /** Bullish with the line above its signal, bearish with it below, and neither where they are the same. */
  protected calculateSignalState(result?: MACDResult | null): TradingSignals {
    if (!result) return TradingSignal.UNKNOWN;
    if (result.histogram > 0) return TradingSignal.BULLISH;
    return result.histogram < 0 ? TradingSignal.BEARISH : TradingSignal.SIDEWAYS;
  }
}
