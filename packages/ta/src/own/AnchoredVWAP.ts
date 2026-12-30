import {DAY_MS, ymdToMs} from '@latticine/core';
import {type HighLowCloseVolume, IndicatorInputShape} from 'trading-signals';
import {MultiSeries, wholeNumber} from './base.ts';

/** A candle with the trading day (yyyymmdd) it belongs to, from the chart's calendar, and the instant it opened, in UTC seconds. */
export type AnchorCandle = HighLowCloseVolume<number> & {day: number; time: number};

/** Where an anchored VWAP begins. */
export const ANCHORS = ['time', 'session', 'week', 'month', 'highest', 'lowest'] as const;
export type Anchor = (typeof ANCHORS)[number];

export interface AnchoredVWAPResult {
  value: number;
  upper1: number;
  lower1: number;
  upper2: number;
  lower2: number;
}

/** What has traded since an anchor. */
interface Totals {
  priceVolume: number;
  volume: number;
  /** The volume-weighted average so far, which the spread is measured about. */
  mean: number;
  /** The sum, over the bars, of volume times the squared distance of the typical price from the average. */
  spread: number;
}

const NOTHING: Totals = {priceVolume: 0, volume: 0, mean: 0, spread: 0};

/**
 * Adds a bar to the totals. The spread is carried from bar to bar as the average moves, each bar
 * adding its volume times its distance from the average before it and from the average after it.
 * That is the sum of squares about the final average, without the loss of figures that taking
 * one large sum from another has when prices are far from zero and close to each other.
 */
function take(totals: Totals, price: number, volume: number): void {
  if (volume === 0) return;
  const before = totals.mean;
  totals.priceVolume += price * volume;
  totals.volume += volume;
  totals.mean += (volume / totals.volume) * (price - before);
  totals.spread += volume * (price - before) * (price - totals.mean);
}

/** The week a trading day is in, counted in whole weeks that begin on a Monday. */
export function weekOf(day: number): number {
  // 1 January 1970 was a Thursday, so the Monday of its week was three days before it.
  return Math.floor((ymdToMs(day) / DAY_MS + 3) / 7);
}

interface Anchored {
  /** The trading day, week or month in progress, for an anchor that follows the calendar. */
  period: number;
  /** How many of them have begun in what was given, the first of them counted. */
  begun: number;
  totals: Totals;
}

/** One bar as an anchor at an extreme keeps it: its high or its low, its typical price and its volume. */
type Kept = [edge: number, price: number, volume: number];

/**
 * Volume-weighted average price from an anchor: the volume-weighted typical price,
 * (high + low + close) / 3, of the bars since the anchor, with bands at two widths of the
 * volume-weighted deviation of the typical price about it. A width of 0 gives no band.
 *
 * The anchor is one of:
 * - `time`: a moment. There is no value before the first bar that opens at or after it.
 * - `session`, `week`, `month`: the first bar of each trading day, week or month, by the trading
 *   day that comes with each candle from the chart's calendar. A week begins on a Monday. The first
 *   one given has no value: it may have begun before the data did, as with the session VWAP.
 * - `highest`, `lowest`: the bar of the highest high, or the lowest low, of the last `bars` bars,
 *   this one included. It is found from the bars so far and never from a later one, so the line
 *   begins again when a new extreme is made, and when the old one is more than `bars` bars back.
 *   Where two bars share the extreme it is the earlier: a bar that only equals it is not a new one.
 */
export class AnchoredVWAP extends MultiSeries<AnchoredVWAPResult, AnchorCandle, Anchored> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE_VOLUME;

  /**
   * The last `bars` bars, oldest first, for an anchor at an extreme. They are kept here and not in
   * the state the library copies before every input: a copy of a thousand bars for each bar of a
   * long file is most of the work. A replaced bar is taken off the end and nothing need come back:
   * the bar it pushed out when it was added would be pushed out again.
   */
  readonly #kept: Kept[] = [];

  /**
   * @param from the moment of a `time` anchor, in UTC seconds, as the time of a candle is
   * @param bars how far back a `highest` or `lowest` anchor looks
   * @param band1 the width of the first pair of bands, in deviations
   * @param band2 the width of the second pair
   */
  constructor(
    readonly anchor: Anchor,
    readonly from: number,
    readonly bars: number,
    readonly band1: number,
    readonly band2: number
  ) {
    super();
    if (!ANCHORS.includes(anchor)) throw new Error(`unknown anchor: ${anchor}`);
    wholeNumber(bars, 1, 'the bars');
    this.state = {period: NaN, begun: 0, totals: {...NOTHING}};
  }

  /** One bar from a moment, a bar of a first day, week or month and one of the next, or the bars an extreme is looked for in. */
  override getRequiredInputs() {
    return this.anchor === 'time' ? 1 : this.anchor === 'highest' || this.anchor === 'lowest' ? this.bars : 2;
  }

  override update(candle: AnchorCandle, replace: boolean) {
    this.trackState(replace);
    const totals = this.#since(candle, replace);
    if (!totals || totals.volume === 0) {
      if (replace) this.result = this.previousResult;
      return null;
    }
    const value = totals.priceVolume / totals.volume;
    const deviation = Math.sqrt(totals.spread / totals.volume);
    const band = (width: number, side: 1 | -1) => (width === 0 ? NaN : value + side * width * deviation);
    return this.setResult({value, upper1: band(this.band1, 1), lower1: band(this.band1, -1), upper2: band(this.band2, 1), lower2: band(this.band2, -1)}, replace);
  }

  /** What has traded from the anchor to this candle, or null where there is no anchor yet. */
  #since(candle: AnchorCandle, replace: boolean): Totals | null {
    const price = (candle.high + candle.low + candle.close) / 3;
    // Volume here is whatever the data source counts; a negative figure is a data fault, so it is ignored.
    const volume = Math.max(candle.volume, 0);
    const {anchor, state} = this;

    if (anchor === 'highest' || anchor === 'lowest') {
      const kept = this.#kept;
      if (replace && kept.length > 0) kept.pop();
      else if (kept.length === this.bars) kept.shift();
      kept.push([anchor === 'highest' ? candle.high : candle.low, price, volume]);
      if (kept.length < this.bars) return null;
      // The first bar that holds the extreme: a later one that only equals it does not take its place.
      let first = 0;
      for (let i = 1; i < kept.length; i++) {
        if (anchor === 'highest' ? kept[i]![0] > kept[first]![0] : kept[i]![0] < kept[first]![0]) first = i;
      }
      const totals = {...NOTHING};
      for (let i = first; i < kept.length; i++) take(totals, kept[i]![1], kept[i]![2]);
      return totals;
    }

    if (anchor === 'time') {
      if (candle.time < this.from) return null;
      const totals = {...state.totals};
      take(totals, price, volume);
      this.state = {...state, totals};
      return totals;
    }

    const period = anchor === 'session' ? candle.day : anchor === 'week' ? weekOf(candle.day) : Math.floor(candle.day / 100);
    const same = period === state.period;
    const totals = same ? {...state.totals} : {...NOTHING};
    take(totals, price, volume);
    this.state = {...state, period, begun: same ? state.begun : state.begun + 1, totals};
    return this.state.begun < 2 ? null : totals;
  }
}
