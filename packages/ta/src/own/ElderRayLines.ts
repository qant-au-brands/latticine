import {ElderRay, type ElderRayResult, EMA, type HighLowClose, IndicatorInputShape, TradingSignal, type TradingSignals, TrendIndicator} from 'trading-signals';

export interface ElderRayLinesResult extends ElderRayResult {
  /** The exponential average of the close, which the two powers are measured from. */
  average: number;
}

/**
 * The Elder Ray Index with the average it measures from. The library's class works the average
 * out and keeps it to itself, giving the two powers alone, so a chart could not show the line the
 * powers are read against. This one runs the library's class as it is, and the same average
 * beside it, and gives all three. A test holds the average to the high less the bull power on
 * every bar, so the two cannot come apart.
 */
export class ElderRayLines extends TrendIndicator<ElderRayLinesResult, HighLowClose<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;

  readonly #inner: ElderRay;
  readonly #average: EMA;

  constructor(interval: number) {
    super();
    this.#inner = new ElderRay(interval);
    this.#average = new EMA(interval);
  }

  override getRequiredInputs() {
    return this.#inner.getRequiredInputs();
  }

  override update(candle: HighLowClose<number>, replace: boolean) {
    const powers = this.#inner.update(candle, replace);
    const average = this.#average.update(candle.close, replace);
    // The library gives no powers until its average has its period of closes.
    if (powers === null) return null;
    return this.setResult({...powers, average}, replace);
  }

  /** The library's reading: bullish with both powers above zero, bearish with both below. */
  protected calculateSignalState(result?: ElderRayLinesResult | null): TradingSignals {
    if (!result) return TradingSignal.UNKNOWN;
    if (result.bullPower > 0 && result.bearPower > 0) return TradingSignal.BULLISH;
    return result.bullPower < 0 && result.bearPower < 0 ? TradingSignal.BEARISH : TradingSignal.SIDEWAYS;
  }
}
