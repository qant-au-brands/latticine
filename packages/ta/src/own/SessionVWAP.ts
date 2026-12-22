import {type HighLowCloseVolume, IndicatorInputShape, IndicatorSeries} from 'trading-signals';

/** A candle with the trading day (yyyymmdd) it belongs to, from the chart's calendar. */
export type SessionCandle = HighLowCloseVolume<number> & {day: number};

interface Totals {
  day: number;
  /** How many trading days have begun in what was given, the first of them counted. */
  begun: number;
  priceVolume: number;
  volume: number;
}

/**
 * Session volume-weighted average price: the volume-weighted typical price, (high + low + close) / 3,
 * restarted at the first bar of every trading day. The library's VWAP never restarts, and only the
 * calendar knows where a trading day begins, so this one takes the day with each candle.
 *
 * The first day it is given has no value. That day may have begun before the data did, and an
 * average from part-way through a day is not the day's VWAP.
 *
 * It is our own indicator built on the library's base class, which is how Latticine adds its own
 * functions without changing the vendored library.
 */
export class SessionVWAP extends IndicatorSeries<SessionCandle> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE_VOLUME;

  #totals: Totals = {day: NaN, begun: 0, priceVolume: 0, volume: 0};
  #beforeLast: Totals = {...this.#totals};

  /** A bar of the first day, which has no value, and one of the day after it. */
  override getRequiredInputs() {
    return 2;
  }

  override update(candle: SessionCandle, replace: boolean) {
    if (replace) this.#totals = {...this.#beforeLast};
    else this.#beforeLast = {...this.#totals};

    const totals = candle.day === this.#totals.day ? {...this.#totals} : {day: candle.day, begun: this.#totals.begun + 1, priceVolume: 0, volume: 0};
    // Volume here is whatever the data source counts; a negative figure is a data fault, so it is ignored.
    const volume = Math.max(candle.volume, 0);
    totals.priceVolume += ((candle.high + candle.low + candle.close) / 3) * volume;
    totals.volume += volume;
    this.#totals = totals;

    if (totals.begun < 2 || totals.volume === 0) return null;
    return this.setResult(totals.priceVolume / totals.volume, replace);
  }
}
