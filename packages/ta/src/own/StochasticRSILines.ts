import {
  IndicatorInputShape,
  type MovingAverage,
  type SignalThresholds,
  SMA,
  StochasticRSI,
  TradingSignal,
  type TradingSignals,
  TrendIndicator,
  WSMA,
} from 'trading-signals';

/** The class of the average that smooths the RSI, as the library takes it. */
type RSISmoothing = ConstructorParameters<typeof StochasticRSI>[1];

export interface StochasticRSIResult {
  /** The raw value, from 0 to 1: where the RSI sits between its lowest and highest of the period. */
  value: number;
  /** %K: the raw value smoothed. */
  k: number;
  /** %D: %K smoothed. */
  d: number;
}

/**
 * Stochastic RSI with its two smoothed lines. The library's class works %K and %D out and keeps
 * them on the instance, giving the raw value alone, so the two smoothing settings changed nothing
 * a chart could show. This one runs the library's class as it is and gives all three.
 *
 * While the RSI has not moved over the period its highest and lowest are the same, and the value
 * is a division by zero. The library answers 100 there, on a scale that runs from 0 to 1; here
 * such a bar has no value and no reading, and the two lines carry on from the bar after it.
 */
export class StochasticRSILines extends TrendIndicator<StochasticRSIResult, number> {
  override readonly inputShape = IndicatorInputShape.PRICE;

  readonly #inner: StochasticRSI;
  readonly #overbought: number;
  readonly #oversold: number;

  constructor(
    period: number,
    SmoothingRSI: RSISmoothing = WSMA,
    smoothing: {readonly k: MovingAverage; readonly d: MovingAverage} = {k: new SMA(3), d: new SMA(3)},
    {overbought = 0.8, oversold = 0.2}: SignalThresholds = {},
  ) {
    super();
    // The library's class checks the two thresholds, so a wrong pair is refused as it was.
    this.#inner = new StochasticRSI(period, SmoothingRSI, smoothing, {overbought, oversold});
    this.#overbought = overbought;
    this.#oversold = oversold;
  }

  override getRequiredInputs() {
    return this.#inner.getRequiredInputs();
  }

  override update(price: number, replace: boolean) {
    const raw = this.#inner.update(price, replace);
    if (raw === null) {
      if (replace) this.result = this.previousResult;
      return null;
    }
    // A value above 1 is the library's answer for a flat window, the only way it gives one.
    if (raw > 1) return this.setResult({value: NaN, k: NaN, d: NaN}, replace);
    const {k, d} = this.#inner.smoothing;
    return this.setResult({value: raw, k: k.getResult() ?? NaN, d: d.getResult() ?? NaN}, replace);
  }

  /** The library's reading of the raw value against the two thresholds; none where there is no value. */
  protected calculateSignalState(result?: StochasticRSIResult | null): TradingSignals {
    if (!result || Number.isNaN(result.value)) return TradingSignal.UNKNOWN;
    if (result.value <= this.#oversold) return TradingSignal.BEARISH;
    return result.value >= this.#overbought ? TradingSignal.BULLISH : TradingSignal.SIDEWAYS;
  }
}
