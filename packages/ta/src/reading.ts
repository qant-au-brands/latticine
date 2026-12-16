import {TradingSignal, type TradingSignals} from 'trading-signals';

/**
 * An indicator's reading of the series on one bar, as the library's `getSignal()` reports it:
 * bullish, bearish, sideways or unknown (still warming up). It describes the data, not a trade.
 */
export type Reading = TradingSignals;

/**
 * A reading as a number, so it can sit in a column beside the indicator's other outputs:
 * +1 bullish, -1 bearish, 0 sideways, NaN unknown.
 */
export function readingValue(reading: Reading): number {
  switch (reading) {
    case TradingSignal.BULLISH:
      return 1;
    case TradingSignal.BEARISH:
      return -1;
    case TradingSignal.SIDEWAYS:
      return 0;
    default:
      return NaN;
  }
}

/** The reverse of {@link readingValue}, for reading a column back. */
export function readingOf(value: number): Reading {
  if (value === 1) return TradingSignal.BULLISH;
  if (value === -1) return TradingSignal.BEARISH;
  if (value === 0) return TradingSignal.SIDEWAYS;
  return TradingSignal.UNKNOWN;
}
