import {type HighLowCloseVolume, IndicatorInputShape} from 'trading-signals';
import {MultiSeries, wholeNumber} from './base.ts';

/** A candle with the trading day (yyyymmdd) it belongs to, from the chart's calendar. */
export type ProfileCandle = HighLowCloseVolume<number> & {day: number};

/** Whose profile is given: that of the trading day in progress, as it develops, or that of the day before, as it ended. */
export const PROFILE_SESSIONS = ['today', 'previous'] as const;
export type ProfileSession = (typeof PROFILE_SESSIONS)[number];

export interface ProfileLevels {
  /** The point of control: the middle of the row with the most volume. */
  poc: number;
  /** The top of the value area. */
  vah: number;
  /** The bottom of the value area. */
  val: number;
}

interface Profiled {
  day: number;
  /** How many trading days have begun in what was given, the first of them counted. */
  begun: number;
  /** The range of the day so far. */
  high: number;
  low: number;
  /** Where the day in progress stands, null while nothing has traded in it. */
  current: ProfileLevels | null;
  /** Where the day before ended, null where it was the first day given or nothing traded in it. */
  previous: ProfileLevels | null;
}

/**
 * The volume profile of each trading day: where its volume lies by price. At each bar, from the
 * bars of the day so far:
 * - The range of the day so far, from its lowest low to its highest high, is cut into `rows`
 *   equal rows.
 * - The volume of each bar is spread evenly over the bar's own range, so a row takes the share of
 *   the bar that lies in it. A bar with no range puts all of its volume in the row its price is in.
 * - The point of control is the middle of the row with the most volume. Of rows that have the
 *   same, the one nearer the middle of the range holds, and of two as near, the lower.
 * - The value area grows from that row one row at a time, taking the fuller of the rows next
 *   above and next below it, the upper where they have the same, until it holds `valueArea`
 *   percent of the volume of the day. Its top and bottom are the other two levels.
 *
 * The rows are a share of the range and not a step of price, so they are worked again whenever
 * the day makes a new high or low, and a level can move then with no trade near it. While the day
 * has had one price only, all three levels are that price. On the first bar of a day every row
 * has the same, so the point of control is the row just under the middle, and the area runs up
 * from it to the high before it runs down.
 *
 * With `session` as `previous` the levels are those the day before ended on, held through the
 * day. The first day given is not used either way: it may have begun before the data did, as with
 * the previous day's prices. A day in which nothing has traded has no profile.
 */
export class SessionProfile extends MultiSeries<ProfileLevels, ProfileCandle, Profiled> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE_VOLUME;
  readonly session: ProfileSession;

  /**
   * The bars of the day so far, the bars of the day before, and whether the last bar began a day.
   * A bar is three numbers in a row: its high, its low and its volume. They are kept here and not
   * in the state the library copies before every input: a copy of a day of minute bars for each of
   * them is most of the work. So a replaced bar is put right by hand: it comes off the end, and
   * where it had begun a day, the bars of the day before come back.
   */
  #kept: number[] = [];
  #before: number[] = [];
  #began = false;
  /** The volume in each row, the lowest first, for the bars kept and the range in the state. */
  readonly #volumes: number[];

  /**
   * @param rows how many rows the range of the day is cut into
   * @param valueArea the percent of the day's volume the value area holds
   */
  constructor(
    readonly rows: number,
    readonly valueArea: number,
    session: string = 'today'
  ) {
    super();
    wholeNumber(rows, 1, 'the rows');
    if (!(valueArea > 0 && valueArea <= 100)) throw new Error(`the value area must be above 0 and at most 100, not ${valueArea}`);
    if (!PROFILE_SESSIONS.includes(session as ProfileSession)) throw new Error(`unknown session: ${session}`);
    this.session = session as ProfileSession;
    this.#volumes = new Array<number>(rows).fill(0);
    this.state = {day: NaN, begun: 0, high: NaN, low: NaN, current: null, previous: null};
  }

  /** A bar of the first day, which is not used, and one of the next; for the day before, one of the day after that as well. */
  override getRequiredInputs() {
    return this.session === 'previous' ? 3 : 2;
  }

  override update({high, low, volume, day}: ProfileCandle, replace: boolean) {
    this.trackState(replace);
    let again = false;
    if (replace && this.#kept.length > 0) {
      if (this.#began) this.#kept = this.#before;
      else this.#kept.length -= 3;
      again = true;
    }
    const s = this.state;
    const same = day === s.day;
    if (!same) {
      this.#before = this.#kept;
      this.#kept = [];
    }
    this.#began = !same;
    // Volume here is whatever the data source counts; a negative figure is a data fault, so it is ignored.
    const traded = Math.max(volume, 0);
    const kept = this.#kept;
    kept.push(high, low, traded);
    const top = same ? Math.max(s.high, high) : high;
    const bottom = same ? Math.min(s.low, low) : low;
    const step = (top - bottom) / this.rows;
    if (again || !same || top !== s.high || bottom !== s.low) {
      // The rows have moved, or a bar has come off them: every bar of the day is spread again.
      this.#volumes.fill(0);
      for (let i = 0; i < kept.length; i += 3) this.#spread(kept[i]!, kept[i + 1]!, kept[i + 2]!, bottom, step);
    } else {
      this.#spread(high, low, traded, bottom, step);
    }
    // The day that ends here is handed on unless it is the first one given.
    this.state = {day, begun: same ? s.begun : s.begun + 1, high: top, low: bottom, current: this.#levels(bottom, top, step), previous: same ? s.previous : s.begun > 1 ? s.current : null};
    const levels = this.session === 'previous' ? this.state.previous : this.state.begun > 1 ? this.state.current : null;
    if (!levels) {
      if (replace) this.result = this.previousResult;
      return null;
    }
    return this.setResult(levels, replace);
  }

  /** Adds the volume of a bar to the rows its range lies in, each taking the share of the range that is in it. */
  #spread(high: number, low: number, volume: number, bottom: number, step: number): void {
    const rows = this.#volumes;
    // A day that has had one price only has no rows to tell apart, and all of it is in the first.
    if (step === 0) {
      rows[0]! += volume;
      return;
    }
    const first = Math.min(rows.length - 1, Math.floor((low - bottom) / step));
    if (high === low) {
      rows[first]! += volume;
      return;
    }
    const last = Math.min(rows.length - 1, Math.ceil((high - bottom) / step) - 1);
    for (let k = first; k <= last; k++) {
      const within = Math.min(high, bottom + (k + 1) * step) - Math.max(low, bottom + k * step);
      rows[k]! += (volume * within) / (high - low);
    }
  }

  /** The three levels of the rows as they stand, or null where they hold no volume. */
  #levels(bottom: number, top: number, step: number): ProfileLevels | null {
    const rows = this.#volumes;
    let total = 0;
    let peak = 0;
    for (const volume of rows) {
      total += volume;
      if (volume > peak) peak = volume;
    }
    if (total === 0) return null;
    // A row is a sum of shares, and two that are the same on paper differ in their last digits. So
    // rows within a billionth of the volume of the day of each other are taken as the same.
    const slack = total * 1e-9;
    const middle = (rows.length - 1) / 2;
    let most = -1;
    for (let k = 0; k < rows.length; k++) {
      // Of the rows with the most the one nearest the middle holds, and of two as near, the lower, which is met first.
      if (rows[k]! >= peak - slack && (most < 0 || Math.abs(k - middle) < Math.abs(most - middle))) most = k;
    }
    let from = most;
    let to = most;
    let area = rows[most]!;
    const enough = (this.valueArea / 100) * total - slack;
    while (area < enough && (from > 0 || to < rows.length - 1)) {
      const above = to < rows.length - 1 ? rows[to + 1]! : -Infinity;
      const below = from > 0 ? rows[from - 1]! : -Infinity;
      area += above >= below - slack ? rows[++to]! : rows[--from]!;
    }
    // The top row ends at the high of the day itself, and not at a sum of steps that may fall beside it.
    return {poc: bottom + (most + 0.5) * step, vah: to === rows.length - 1 ? top : bottom + (to + 1) * step, val: bottom + from * step};
  }
}
