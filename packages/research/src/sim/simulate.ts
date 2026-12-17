/**
 * The trade simulator: one position at a time, flat, long or short.
 *
 * At each bar's close a `decide` callback says what to do; its instruction takes effect from
 * the next bar the market is open. Fills inside a bar follow the path in `path.ts`. Bars the
 * calendar says are shut throughout fill nothing. The profile sets the price basis, the rule
 * for bars where the order of the high and low matters, forced exits and costs.
 */

import {type Bars, type Calendar, DAY_MS, MINUTE_MS, type SessionBars, type Timeframe, TIMEFRAME_MINUTES, toYmd, ymdToMs} from '@latticine/core';
import {stopsInDay} from '../frame/session.ts';
import {barClose, barCloses} from '../frame/time.ts';
import {Rng} from '../stats/rng.ts';
import {
  anythingLive,
  atData,
  type BarState,
  type FillCosts,
  type FillHow,
  type FillReason,
  type LevelSpec,
  type PathFill,
  type PathPoint,
  ruleTakesHighFirst,
  sameFills,
  shortestHighFirst,
  type Side,
  type Walk,
  walkBar,
} from './path.ts';
import {costsFor, type Profile} from './profile.ts';

export interface EntryOrder {
  side: Side;
  /** `market` fills at the next open; `stop` and `limit` rest at `price`. */
  type: 'market' | 'stop' | 'limit';
  price?: number;
  stop?: LevelSpec;
  target?: LevelSpec;
  /** 1 when left out. */
  size?: number;
}

/**
 * What to do from the next bar. `enter` while flat places its orders (one filling cancels the
 * rest), which rest for `validBars` open bars (1 when left out). While a position is open, a
 * single market entry on the other side reverses it at the next open; any other entry is
 * ignored. `exit` closes at the next open. `cancel` drops resting entries.
 */
export type Instruction = {kind: 'enter'; orders: EntryOrder[]; validBars?: number} | {kind: 'exit'} | {kind: 'cancel'};

export interface PositionView {
  side: Side | 'flat';
  size: number;
  price: number | null;
  stop: number | null;
  target: number | null;
}

/** Called at the close of every bar, after its fills and any forced exit. */
export type Decide = (bar: number, position: PositionView) => Instruction | null | undefined;

/** What settled a fill: a path both walks agreed on, finer bars, or the profile's rule. */
export type Decider = 'path' | 'finer bars' | 'rule';

export interface Fill {
  bar: number;
  /** UTC seconds: the open of the bar (or finer bar) it filled in, or the close for a fill at the close. */
  t: number;
  price: number;
  reason: FillReason;
  how: FillHow;
  decidedBy: Decider;
}

export interface Waypoint {
  bar: number;
  /** UTC seconds: the bar's open, a finer bar's open, or the bar's close for a fill at the close. */
  t: number;
  kind: PathPoint['kind'];
  price: number;
}

export interface Trade {
  side: Side;
  size: number;
  entry: Fill;
  exit: Fill;
  stop: number | null;
  target: number | null;
  /** Bars from the entry's bar to the exit's, both counted. */
  bars: number;
  /** From the fill prices, so after spread and slippage. */
  gross: number;
  /** Spread and slippage paid; already inside `gross`. */
  spreadPaid: number;
  slippagePaid: number;
  commission: number;
  financing: number;
  /** `gross` less commission and financing. */
  net: number;
  /** A bar decided by the profile's rule falls between the entry's bar and the exit's. */
  ambiguous: boolean;
  /**
   * The path through every bar with a fill or a decided order: open, fills and extremes in the
   * order taken, close. A bar where the order did not matter follows the shorter path.
   */
  path: Waypoint[];
}

export interface SimCounts {
  bars: number;
  /** Bars the calendar says are shut throughout. They fill nothing. */
  closedBars: number;
  /** Bars where high first and low first gave different fills. */
  ambiguousBars: number;
  byFinerBars: number;
  byRule: number;
  trades: number;
  ambiguousTrades: number;
}

export interface SimResult {
  trades: Trade[];
  counts: SimCounts;
}

export interface SimOptions {
  bars: SessionBars;
  calendar: Calendar;
  timeframe: Timeframe;
  symbol: string;
  profile: Profile;
  decide: Decide;
  /** Shorter bars of the same instrument, to settle ambiguous bars when the profile allows. */
  finer?: {bars: Bars; timeframe: Timeframe};
  /** For the `random` rule. 1 when left out. */
  seed?: number;
}

/** True when the calendar is shut for every minute of a bar. */
function shutThroughout(calendar: Calendar, t: number, minutes: number): boolean {
  for (let m = 0; m < minutes; m++) if (calendar.isOpen(t * 1000 + m * MINUTE_MS)) return false;
  return true;
}

/** The first index whose value is at least `x`. */
function lowerBound(values: number[], x: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface Window {
  /** Where the position is closed (ms): `stop` less the profile's minutes. */
  from: number;
  /** Where trading stops (ms). */
  stop: number;
}

interface Live {
  side: Side;
  size: number;
  entry: Fill;
  stop: number | null;
  target: number | null;
  spreadPaid: number;
  slippagePaid: number;
  commission: number;
  financing: number;
  ambiguous: boolean;
  path: Waypoint[];
}

type TaggedFill = PathFill & {t: number; decidedBy: Decider};

function checkLevel(spec: LevelSpec | undefined, where: string): void {
  if (spec === undefined) return;
  if ('price' in spec ? !Number.isFinite(spec.price) : !(Number.isFinite(spec.distance) && spec.distance > 0)) {
    throw new Error(`${where}: must be {price} or a {distance} above 0`);
  }
}

export function simulate(options: SimOptions): SimResult {
  const {bars, calendar, timeframe, profile, decide} = options;
  const row = costsFor(profile, options.symbol);
  const mid = profile.prices === 'mid';
  const costs: FillCosts = {buy: mid ? row.spread / 2 : row.spread, sell: mid ? row.spread / 2 : 0, slippage: row.slippage, commission: row.commission};
  const seed = options.seed ?? 1;
  const n = bars.t.length;
  const closes = barCloses(bars, calendar, timeframe);
  const minutes = TIMEFRAME_MINUTES[timeframe];
  const open = bars.t.map(t => !shutThroughout(calendar, t, minutes));
  const nextOpen = new Int32Array(n).fill(-1);
  for (let i = n - 2; i >= 0; i--) nextOpen[i] = open[i + 1] ? i + 1 : nextOpen[i + 1]!;

  const finer = profile.finerBars ? options.finer : undefined;
  const finerMinutes = finer ? TIMEFRAME_MINUTES[finer.timeframe] : 0;
  const finerOpen = new Map<number, boolean>();
  const isFinerOpen = (j: number) => {
    let v = finerOpen.get(j);
    if (v === undefined) finerOpen.set(j, (v = !shutThroughout(calendar, finer!.bars.t[j]!, finerMinutes)));
    return v;
  };

  const windows = new Map<number, Window[]>();
  const windowsOf = (i: number): Window[] => {
    const day = bars.d[i]!;
    let w = windows.get(day);
    if (w) return w;
    w = [];
    if (profile.flat !== 'never') {
      const dayEnd = barClose(calendar, bars.t[i]!, 'D1') * 1000;
      const stops = stopsInDay(calendar, dayEnd).filter(s => calendar.tradingDay(s - MINUTE_MS) === day && calendar.isOpen(s - MINUTE_MS));
      let chosen = profile.flat === 'everyStop' ? stops : stops.slice(-1);
      if (profile.flat === 'weekEnd' && calendar.isTradingDay(toYmd(ymdToMs(day) + DAY_MS))) chosen = [];
      w = chosen.map(stop => ({from: stop - profile.flatMinutesBefore * MINUTE_MS, stop}));
    }
    windows.set(day, w);
    return w;
  };
  /** The bar opens where no entry may fill: from a window's `from` up to its stop. */
  const blocked = (i: number) => windowsOf(i).some(w => bars.t[i]! * 1000 >= w.from && bars.t[i]! * 1000 < w.stop);
  /** The bar is the last open bar to open before a window's `from`. */
  const forced = (i: number) =>
    windowsOf(i).some(w => bars.t[i]! * 1000 < w.from && (nextOpen[i]! >= 0 ? bars.t[nextOpen[i]!]! * 1000 >= w.from : closes[i]! * 1000 >= w.from));

  let state: BarState = {held: null, entries: [], market: null};
  let entriesLeft = 0;
  // Assigned inside the closures below, so declared this way to keep its type wide.
  let live = null as Live | null;
  let lastDay: number | null = null;
  const trades: Trade[] = [];
  const counts: SimCounts = {bars: n, closedBars: 0, ambiguousBars: 0, byFinerBars: 0, byRule: 0, trades: 0, ambiguousTrades: 0};

  const pay = (target: Live, f: PathFill) => {
    const buy = (f.kind === 'entry') === (f.side === 'long');
    target.spreadPaid += (buy ? costs.buy : costs.sell) * f.size;
    if (f.slipped) target.slippagePaid += costs.slippage * f.size;
    target.commission += costs.commission * f.size;
  };

  /** Applies a bar's fills in order; returns the trades the bar touched. */
  const record = (i: number, fills: TaggedFill[], ruled: boolean): Live[] => {
    const touched: Live[] = live ? [live] : [];
    if (live && ruled) live.ambiguous = true;
    for (const f of fills) {
      const fill: Fill = {bar: i, t: f.t, price: f.price, reason: f.reason, how: f.how, decidedBy: f.decidedBy};
      if (f.kind === 'entry') {
        live = {side: f.side, size: f.size, entry: fill, stop: f.stop ?? null, target: f.target ?? null, spreadPaid: 0, slippagePaid: 0, commission: 0, financing: 0, ambiguous: ruled, path: []};
        pay(live, f);
        touched.push(live);
      } else {
        const l = live!;
        pay(l, f);
        const gross = (f.price - l.entry.price) * (l.side === 'long' ? 1 : -1) * l.size;
        trades.push({
          side: l.side,
          size: l.size,
          entry: l.entry,
          exit: fill,
          stop: l.stop,
          target: l.target,
          bars: i - l.entry.bar + 1,
          gross,
          spreadPaid: l.spreadPaid,
          slippagePaid: l.slippagePaid,
          commission: l.commission,
          financing: l.financing,
          net: gross - l.commission - l.financing,
          ambiguous: l.ambiguous,
          path: l.path,
        });
        live = null;
      }
    }
    return touched;
  };

  const tag = (w: Walk, i: number, t: number, decidedBy: Decider) => ({
    fills: w.fills.map(f => ({...f, t, decidedBy})),
    points: w.points.map(p => ({bar: i, t, kind: p.kind, price: p.price})),
  });

  /** Replays an ambiguous bar through its finer bars, or null when they cannot settle it. */
  const replayFiner = (i: number, start: BarState) => {
    if (!finer) return null;
    const lo = lowerBound(finer.bars.t, bars.t[i]!);
    const hi = lowerBound(finer.bars.t, closes[i]!);
    if (lo >= hi) return null;
    let fh = -Infinity;
    let fl = Infinity;
    for (let j = lo; j < hi; j++) {
      fh = Math.max(fh, finer.bars.h[j]!);
      fl = Math.min(fl, finer.bars.l[j]!);
    }
    // Finer bars are used only when they reach the bar's own high and low.
    if (fh !== bars.h[i] || fl !== bars.l[i]) return null;

    let s = start;
    let ruled = false;
    const fills: TaggedFill[] = [];
    const points: Waypoint[] = [];
    for (let j = lo; j < hi; j++) {
      if (!anythingLive(s)) break;
      if (!isFinerOpen(j)) continue;
      const [o, h, l, c] = [finer.bars.o[j]!, finer.bars.h[j]!, finer.bars.l[j]!, finer.bars.c[j]!];
      const a = walkBar(s, o, h, l, c, true, costs);
      const b = walkBar(s, o, h, l, c, false, costs);
      let w: Walk;
      let by: Decider;
      if (sameFills(a, b)) {
        w = shortestHighFirst(o, h, l, c) ? a : b;
        by = 'finer bars';
      } else {
        w = ruleTakesHighFirst(profile.ambiguity, a, b, o, h, l, c, () => Rng.forStep(seed, n + j).nextF64()) ? a : b;
        by = 'rule';
        ruled = true;
      }
      const tagged = tag(w, i, finer.bars.t[j]!, by);
      fills.push(...tagged.fills);
      points.push(...tagged.points);
      s = w.end;
    }
    return {fills, points, end: s, ruled};
  };

  const closeAt = (i: number, price: number, reason: FillReason) => {
    const held = state.held!;
    const fillPrice = atData(held.side === 'short', price, true, costs);
    const t = closes[i]!;
    const touched = record(i, [{kind: 'exit', side: held.side, size: held.size, price: fillPrice, reason, how: 'close', slipped: true, t, decidedBy: 'path'}], false);
    for (const l of touched) {
      // A bar already on the path (it had a fill) ends at its close; otherwise give its open and close.
      if (l.path.at(-1)?.bar !== i) l.path.push({bar: i, t: bars.t[i]!, kind: 'open', price: bars.o[i]!}, {bar: i, t, kind: 'close', price});
      l.path.push({bar: i, t, kind: 'exit', price: fillPrice});
    }
    state = {...state, held: null};
  };

  const instruct = (i: number, ins: Instruction | null | undefined) => {
    if (!ins) return;
    if (ins.kind === 'cancel') {
      state = {...state, entries: [], market: state.market?.exit ? {...state.market, entry: null} : null};
      return;
    }
    if (ins.kind === 'exit') {
      if (state.held) state = {...state, market: {exit: true, entry: null}};
      return;
    }
    if (!Array.isArray(ins.orders) || ins.orders.length === 0) throw new Error(`bar ${i}: enter needs at least one order`);
    const orders = ins.orders.map((o, k) => {
      const at = `bar ${i}: orders[${k}]`;
      if (o.side !== 'long' && o.side !== 'short') throw new Error(`${at}.side: must be long or short`);
      if (o.type !== 'market' && o.type !== 'stop' && o.type !== 'limit') throw new Error(`${at}.type: must be market, stop or limit`);
      if (o.type !== 'market' && !Number.isFinite(o.price)) throw new Error(`${at}.price: a ${o.type} order needs a price`);
      const size = o.size ?? 1;
      if (!(Number.isFinite(size) && size > 0)) throw new Error(`${at}.size: must be above 0`);
      checkLevel(o.stop, `${at}.stop`);
      checkLevel(o.target, `${at}.target`);
      return {...o, size};
    });
    const markets = orders.filter(o => o.type === 'market');
    if (markets.length && orders.length > 1) throw new Error(`bar ${i}: a market entry must be the only order`);
    const asMarket = (o: (typeof orders)[number]) => ({side: o.side, size: o.size, stop: o.stop, target: o.target});
    if (state.held) {
      if (markets.length === 1 && markets[0]!.side !== state.held.side) state = {...state, market: {exit: true, entry: asMarket(markets[0]!)}};
      return;
    }
    if (markets.length) {
      state = {...state, entries: [], market: {exit: false, entry: asMarket(markets[0]!)}};
      return;
    }
    const valid = ins.validBars ?? 1;
    if (!(Number.isInteger(valid) && valid >= 1)) throw new Error(`bar ${i}: validBars must be a whole number at least 1`);
    state = {...state, market: null, entries: orders.map(o => ({side: o.side, type: o.type as 'stop' | 'limit', price: o.price!, stop: o.stop, target: o.target, size: o.size}))};
    entriesLeft = valid;
  };

  const view = (): PositionView => {
    const h = state.held;
    return h ? {side: h.side, size: h.size, price: h.price, stop: h.stop, target: h.target} : {side: 'flat', size: 0, price: null, stop: null, target: null};
  };

  for (let i = 0; i < n; i++) {
    if (!open[i]) {
      counts.closedBars++;
      instruct(i, decide(i, view()));
      continue;
    }

    const day = bars.d[i]!;
    if (live && state.held && lastDay !== null && day !== lastDay) {
      const days = Math.round((ymdToMs(day) - ymdToMs(lastDay)) / DAY_MS);
      live.financing += (live.side === 'long' ? row.financing.long : row.financing.short) * live.size * days;
    }
    lastDay = day;

    if (blocked(i)) {
      const exit = state.held !== null;
      state = {...state, entries: [], market: exit ? {exit: true, forced: state.market?.exit !== true, entry: null} : null};
    }

    if (anythingLive(state)) {
      const [o, h, l, c] = [bars.o[i]!, bars.h[i]!, bars.l[i]!, bars.c[i]!];
      const a = walkBar(state, o, h, l, c, true, costs);
      const b = walkBar(state, o, h, l, c, false, costs);
      let fills: TaggedFill[];
      let points: Waypoint[];
      let end: BarState;
      let ruled = false;
      let decided = false;
      if (sameFills(a, b)) {
        const w = shortestHighFirst(o, h, l, c) ? a : b;
        ({fills, points} = tag(w, i, bars.t[i]!, 'path'));
        end = w.end;
      } else {
        decided = true;
        counts.ambiguousBars++;
        const viaFiner = replayFiner(i, state);
        if (viaFiner) {
          ({fills, points, end, ruled} = viaFiner);
          if (ruled) counts.byRule++;
          else counts.byFinerBars++;
        } else {
          ruled = true;
          counts.byRule++;
          const w = ruleTakesHighFirst(profile.ambiguity, a, b, o, h, l, c, () => Rng.forStep(seed, i).nextF64()) ? a : b;
          ({fills, points} = tag(w, i, bars.t[i]!, 'rule'));
          end = w.end;
        }
      }
      const touched = record(i, fills, ruled);
      if (fills.length || decided) for (const t of touched) t.path.push(...points);
      state = end;
      if (state.entries.length && --entriesLeft <= 0) state = {...state, entries: []};
    }

    if (forced(i)) {
      if (state.held) closeAt(i, bars.c[i]!, 'forced');
      state = {...state, entries: []};
    }
    instruct(i, decide(i, view()));
  }

  if (state.held && n > 0) closeAt(n - 1, bars.c[n - 1]!, 'end of data');

  counts.trades = trades.length;
  counts.ambiguousTrades = trades.filter(t => t.ambiguous).length;
  return {trades, counts};
}
