import {IndicatorInputShape, type OpenHighLowClose, TradingSignal, type TradingSignals, TrendIndicator} from 'trading-signals';

export interface HeikinAshiCandle {
  open: number;
  high: number;
  low: number;
  close: number;
}

interface Last {
  last: HeikinAshiCandle | null;
}

/**
 * Heikin-Ashi candles, as outputs beside the real bars rather than in place of them:
 * close = (open + high + low + close) / 4; open = the mean of the previous Heikin-Ashi open and
 * close (on the first bar, of the bar's own open and close); high and low take in the new open
 * and close. Reads bullish when the Heikin-Ashi close is above its open, bearish when below.
 */
export class HeikinAshi extends TrendIndicator<HeikinAshiCandle, OpenHighLowClose<number>, Last> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;

  constructor() {
    super();
    this.state = {last: null};
  }

  override getRequiredInputs() {
    return 1;
  }

  override update({open, high, low, close}: OpenHighLowClose<number>, replace: boolean) {
    this.trackState(replace);
    const last = this.state.last;
    const haClose = (open + high + low + close) / 4;
    const haOpen = last ? (last.open + last.close) / 2 : (open + close) / 2;
    const candle = {open: haOpen, high: Math.max(high, haOpen, haClose), low: Math.min(low, haOpen, haClose), close: haClose};
    this.state = {last: candle};
    return this.setResult(candle, replace);
  }

  protected calculateSignalState(result?: HeikinAshiCandle | null): TradingSignals {
    if (!result) return TradingSignal.UNKNOWN;
    return result.close > result.open ? TradingSignal.BULLISH : result.close < result.open ? TradingSignal.BEARISH : TradingSignal.SIDEWAYS;
  }
}
