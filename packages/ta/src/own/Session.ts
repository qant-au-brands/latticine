import {IndicatorInputShape} from 'trading-signals';
import {weekOf} from './AnchoredVWAP.ts';
import {type DayCandle, MultiSeries, wholeNumber} from './base.ts';

/*
 * Indicators built on the trading day, which comes with each candle from the chart's calendar.
 * A day's values are known once its last bar has closed, so they apply from the next day's first
 * bar.
 *
 * The first day a class is given may have begun before the data did: a file read from a date, or
 * the last weeks of a long one, opens part-way through a day. Nothing in the bars says so, so that
 * day is never taken for a whole one. It has no opening range, and it is not handed on as the
 * previous day. A day counts from the first day change the class sees.
 *
 * The classes built on the day before can be built on the trading week or month before in its
 * place. The same holds of the first week or month they are given, so their values begin in the
 * third.
 */

/** What a class built on the one before can count in: trading days, weeks that begin on a Monday, or months. */
export const PERIODS = ['day', 'week', 'month'] as const;
export type Period = (typeof PERIODS)[number];

/** A number for the day, week or month a trading day (yyyymmdd) is in, which changes when that does. A week is the anchored VWAP's. */
function periodOf(period: Period, day: number): number {
  return period === 'day' ? day : period === 'week' ? weekOf(day) : Math.floor(day / 100);
}

export interface DayPrices {
  open: number;
  high: number;
  low: number;
  close: number;
}

interface Days {
  /** The number of the day, week or month in progress. */
  at: number;
  /** How many of them have begun in what was given, the first of them counted. */
  begun: number;
  current: DayPrices | null;
  previous: DayPrices | null;
}

/** Tracks the trading day in progress and the one before it, or the trading week or month and the one before it. */
abstract class ByDay<Result> extends MultiSeries<Result, DayCandle, Days> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;
  readonly period: Period;

  constructor(period: string = 'day') {
    super();
    if (!PERIODS.includes(period as Period)) throw new Error(`unknown period ${period}`);
    this.period = period as Period;
    this.state = {at: NaN, begun: 0, current: null, previous: null};
  }

  /** A bar of the first day, week or month, which is not used, one of a whole one, and one of the one after it. */
  override getRequiredInputs() {
    return 3;
  }

  protected abstract fromPrevious(previous: DayPrices): Result;

  override update({open, high, low, close, day}: DayCandle, replace: boolean) {
    this.trackState(replace);
    const at = periodOf(this.period, day);
    const {begun, current, previous} = this.state;
    this.state =
      at === this.state.at && current
        ? {at, begun, previous, current: {open: current.open, high: Math.max(current.high, high), low: Math.min(current.low, low), close}}
        : // The day, week or month that ends here is handed on unless it is the first one given.
          {at, begun: begun + 1, previous: begun > 1 ? current : null, current: {open, high, low, close}};
    const prior = this.state.previous;
    if (!prior) {
      if (replace) this.result = this.previousResult;
      return null;
    }
    return this.setResult(this.fromPrevious(prior), replace);
  }
}

/** The open, high, low and close of the trading day before, or of the trading week or month before. */
export class PreviousDay extends ByDay<DayPrices> {
  protected fromPrevious(previous: DayPrices) {
    return {...previous};
  }
}

export type PivotMethod = 'classic' | 'fibonacci' | 'camarilla' | 'woodie';

export interface PivotLevels {
  pivot: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
  /** The central pivot range: the pivot's distance from the midpoint of the day, week or month before, mirrored. */
  cprTop: number;
  cprBottom: number;
}

/**
 * Pivot levels from the high, low and close of the previous trading day, or of the previous
 * trading week or month:
 * - classic: P = (H + L + C) / 3; R1 = 2P - L, S1 = 2P - H; R2 = P + (H - L), S2 = P - (H - L);
 *   R3 = H + 2(P - L), S3 = L - 2(H - P).
 * - fibonacci: P as classic; R and S at P plus or minus 0.382, 0.618 and 1 times (H - L).
 * - camarilla: P as classic; R and S at C plus or minus 1.1 (H - L) / 12, / 6 and / 4.
 * - woodie: P = (H + L + 2C) / 4, the levels as classic.
 * The central pivot range runs from (H + L) / 2 to 2P - (H + L) / 2, the higher as its top.
 */
export class Pivots extends ByDay<PivotLevels> {
  readonly method: PivotMethod;

  constructor(method: string = 'classic', period: string = 'day') {
    super(period);
    if (!['classic', 'fibonacci', 'camarilla', 'woodie'].includes(method)) throw new Error(`unknown pivot method ${method}`);
    this.method = method as PivotMethod;
  }

  protected fromPrevious({high: h, low: l, close: c}: DayPrices): PivotLevels {
    const range = h - l;
    const pivot = this.method === 'woodie' ? (h + l + 2 * c) / 4 : (h + l + c) / 3;
    const mid = (h + l) / 2;
    const other = 2 * pivot - mid;
    const cpr = {cprTop: Math.max(mid, other), cprBottom: Math.min(mid, other)};
    if (this.method === 'fibonacci') {
      return {pivot, r1: pivot + 0.382 * range, r2: pivot + 0.618 * range, r3: pivot + range, s1: pivot - 0.382 * range, s2: pivot - 0.618 * range, s3: pivot - range, ...cpr};
    }
    if (this.method === 'camarilla') {
      const step = 1.1 * range;
      return {pivot, r1: c + step / 12, r2: c + step / 6, r3: c + step / 4, s1: c - step / 12, s2: c - step / 6, s3: c - step / 4, ...cpr};
    }
    return {pivot, r1: 2 * pivot - l, r2: pivot + range, r3: h + 2 * (pivot - l), s1: 2 * pivot - h, s2: pivot - range, s3: l - 2 * (h - pivot), ...cpr};
  }
}

/** The range's high and low, and how far the close is outside them: above the high, below the low as a negative, 0 inside. */
export interface OpeningRangeResult {
  high: number;
  low: number;
  distance: number;
}

interface Range {
  day: number;
  /** How many trading days have begun in what was given, the first of them counted. */
  begun: number;
  /** How many bars of the day are in its range so far. */
  count: number;
  /** By minutes, the instant the day's range ends, in UTC seconds. */
  until: number;
  high: number;
  low: number;
  /** Whether a day's range has been complete yet; until then there is no result. */
  seen: boolean;
}

/**
 * The high and low of the opening range of each trading day, and how far the close is outside
 * them. Empty until the range is known; from then on the same high and low for the rest of the
 * day. The first day given has none: its first bars here are not known to be the first bars of
 * the day.
 *
 * With `minutes` at 0 the range is the first `bars` bars of the day, known on the last of them.
 * Above 0 it is the bars that open within that many minutes of the day's first bar, and `bars`
 * is not read. Nothing says how long a bar is, so the range is then known from the first bar that
 * opens at or after the end of the minutes, and a day with no such bar has none.
 */
export class OpeningRange extends MultiSeries<OpeningRangeResult, DayCandle & {time: number}, Range> {
  override readonly inputShape = IndicatorInputShape.OPEN_HIGH_LOW_CLOSE;

  constructor(
    readonly bars: number,
    readonly minutes: number = 0
  ) {
    super();
    wholeNumber(bars, 1, 'the number of bars');
    wholeNumber(minutes, 0, 'the minutes');
    this.state = {day: NaN, begun: 0, count: 0, until: NaN, high: -Infinity, low: Infinity, seen: false};
  }

  /** A bar of the first day, which is not used, then the bars of the range: by minutes, one of them and one that opens after them. */
  override getRequiredInputs() {
    return this.minutes > 0 ? 3 : this.bars + 1;
  }

  override update({high, low, close, day, time}: DayCandle & {time: number}, replace: boolean) {
    this.trackState(replace);
    const s = day === this.state.day ? this.state : {...this.state, day, begun: this.state.begun + 1, count: 0, until: time + this.minutes * 60, high: -Infinity, low: Infinity};
    const within = this.minutes > 0 ? time < s.until : s.count < this.bars;
    const next = s.begun > 1 && within ? {...s, count: s.count + 1, high: Math.max(s.high, high), low: Math.min(s.low, low)} : {...s};
    const ready = this.minutes > 0 ? next.count > 0 && !within : next.count >= this.bars;
    this.state = {...next, seen: next.seen || ready};
    if (!this.state.seen) {
      if (replace) this.result = this.previousResult;
      return null;
    }
    if (!ready) return this.setResult({high: NaN, low: NaN, distance: NaN}, replace);
    const {high: top, low: bottom} = this.state;
    return this.setResult({high: top, low: bottom, distance: close > top ? close - top : close < bottom ? close - bottom : 0}, replace);
  }
}
