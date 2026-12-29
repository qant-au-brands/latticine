import {type HighLowClose, IchimokuCloud, type IchimokuCloudConfig, type IchimokuCloudResult, IndicatorInputShape, TradingSignal, type TradingSignals, TrendIndicator} from 'trading-signals';

export interface IchimokuLinesConfig extends IchimokuCloudConfig {
  /** How many bars a chart draws the two spans ahead of their bar, and the lagging span behind it (default: 26). */
  displacement?: number;
}

export interface IchimokuLinesResult extends IchimokuCloudResult {
  /** The lagging span: the close, which a chart draws `displacement` bars behind its bar. */
  lagging: number;
  /** Span A as a chart shows it under this bar: the one worked `displacement` bars ago. Null until the bars reach back that far. */
  cloudA: number | null;
  /** Span B as a chart shows it under this bar, null as `cloudA` is. */
  cloudB: number | null;
}

/**
 * The Ichimoku Cloud in full. The library's class gives the four lines as they are worked at each
 * bar and leaves the rest to a chart: the two spans drawn ahead of their bar, the lagging span
 * (the close) drawn behind it, and the cloud a bar stands in, which is the two spans of some bars
 * ago. This one runs the library's class as it is and gives those beside its four lines.
 *
 * Nothing is moved here. Each value is given on the bar that works it, and the indicator's file
 * says which lines a chart draws ahead or behind. So `cloudA` and `cloudB`, the cloud under a
 * bar, are spans that were worked `displacement` bars before it, and no column reads a later bar.
 *
 * The reading is the close against the cloud under its bar: bullish above it, bearish below it,
 * sideways inside it or on its edge, and unknown until there is a cloud under the bar. The
 * library's own reading is another one, the conversion line against the base line.
 */
export class IchimokuLines extends TrendIndicator<IchimokuLinesResult, HighLowClose<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;

  readonly #inner: IchimokuCloud;
  readonly #displacement: number;
  /** The two spans of the last `displacement` + 1 bars that had them, the oldest first. */
  readonly #spans: [a: number, b: number][] = [];

  constructor({displacement = 26, ...lines}: IchimokuLinesConfig = {}) {
    super();
    this.#inner = new IchimokuCloud(lines);
    this.#displacement = displacement;
  }

  override getRequiredInputs() {
    return this.#inner.getRequiredInputs();
  }

  override update(candle: HighLowClose<number>, replace: boolean) {
    const lines = this.#inner.update(candle, replace);
    if (lines === null) return null;
    // A bar that is replaced had its spans kept, so they go before the new ones are.
    if (replace) this.#spans.pop();
    this.#spans.push([lines.spanA, lines.spanB]);
    if (this.#spans.length > this.#displacement + 1) this.#spans.shift();
    const under = this.#spans.length > this.#displacement ? this.#spans[0]! : null;
    return this.setResult({...lines, lagging: candle.close, cloudA: under ? under[0] : null, cloudB: under ? under[1] : null}, replace);
  }

  protected calculateSignalState(result?: IchimokuLinesResult | null): TradingSignals {
    if (!result || result.cloudA === null || result.cloudB === null) return TradingSignal.UNKNOWN;
    if (result.lagging > Math.max(result.cloudA, result.cloudB)) return TradingSignal.BULLISH;
    return result.lagging < Math.min(result.cloudA, result.cloudB) ? TradingSignal.BEARISH : TradingSignal.SIDEWAYS;
  }
}
