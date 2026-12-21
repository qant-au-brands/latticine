/**
 * The trade simulator: one position at a time, flat, long or short.
 *
 * At each bar's close a `decide` callback says what to do; its instruction takes effect from
 * the next bar the market is open. Fills inside a bar follow the path in `path.ts`. Bars the
 * calendar says are shut throughout fill nothing. The profile sets the price basis, the rule
 * for bars where the order of the high and low matters, forced exits and costs.
 */

import {type Calendar, DAY_MS, MINUTE_MS, type SessionBars, shutThroughout, type Timeframe, TIMEFRAME_SECONDS, toYmd, ymdToMs} from '@latticine/core';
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
  ruleTakes,
  shortestHighFirst,
  type Side,
  type Walk,
  walkBar,
  walksAgree,
  walksOf,
} from './path.ts';
import {coverOf, finerLevels, type PathLevel, toleranceFor} from './levels.ts';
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

/**
 * What settled a fill: the bar's own walks agreeing ('path'), a shorter bar whose walks agreed
 * ('finer bars'), or the profile's rule. The walks of a bar are those of `walksOf` in path.ts.
 */
export type Decider = 'path' | 'finer bars' | 'rule';

export interface Fill {
  bar: number;
  /** UTC seconds: the open of the bar (or finer bar) it filled in, or the close for a fill at the close. */
  t: number;
  price: number;
  reason: FillReason;
  how: FillHow;
  decidedBy: Decider;
  /** The timeframe of the bar it filled in: the run's own, or a shorter level's. */
  timeframe: Timeframe;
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
  /** Bars whose walks gave different fills. */
  ambiguousBars: number;
  /** Settled by shorter bars with no rule anywhere inside. */
  byFinerBars: number;
  /** Settled by shorter bars, but some shorter bar inside needed the rule. */
  mixed: number;
  /** No shorter bars covered them, so the rule decided. */
  byRule: number;
  /** The ambiguous bars each level of shorter bars covered first (by finer bars or mixed). */
  byLevel: Partial<Record<Timeframe, number>>;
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
  /**
   * Shorter bars of the same instrument, any number of levels, to settle ambiguous bars when the
   * profile allows (see levels.ts).
   */
  levels?: PathLevel[];
  /** The instrument's tick: shorter bars cover a bar when they reach its high and low within half of it. Exact when left out. */
  tickSize?: number;
  /** For the `random` rule. 1 when left out. */
  seed?: number;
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

type TaggedFill = PathFill & {t: number; decidedBy: Decider; timeframe: Timeframe};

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
  const seconds = TIMEFRAME_SECONDS[timeframe];
  const open = bars.t.map(t => !shutThroughout(calendar, t * 1000, seconds));
  const nextOpen = new Int32Array(n).fill(-1);
  for (let i = n - 2; i >= 0; i--) nextOpen[i] = open[i + 1] ? i + 1 : nextOpen[i + 1]!;

  const levels = profile.finerBars ? finerLevels(options.levels ?? [], timeframe) : [];
  const tolerance = toleranceFor(options.tickSize);
  // Each shorter bar draws its own step of the random rule's sequence, after the run's bars.
  const stepBase: number[] = [];
  levels.reduce((base, level) => (stepBase.push(base), base + level.bars.t.length), n);
  const levelOpen = levels.map(() => new Map<number, boolean>());
  const isLevelOpen = (k: number, j: number) => {
    let v = levelOpen[k]!.get(j);
    if (v === undefined) levelOpen[k]!.set(j, (v = !shutThroughout(calendar, levels[k]!.bars.t[j]! * 1000, TIMEFRAME_SECONDS[levels[k]!.timeframe])));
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
  const counts: SimCounts = {bars: n, closedBars: 0, ambiguousBars: 0, byFinerBars: 0, mixed: 0, byRule: 0, byLevel: {}, trades: 0, ambiguousTrades: 0};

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
      const fill: Fill = {bar: i, t: f.t, price: f.price, reason: f.reason, how: f.how, decidedBy: f.decidedBy, timeframe: f.timeframe};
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

  const tag = (w: Walk, i: number, t: number, decidedBy: Decider, tf: Timeframe) => ({
    fills: w.fills.map(f => ({...f, t, decidedBy, timeframe: tf})),
    points: w.points.map(p => ({bar: i, t, kind: p.kind, price: p.price})),
  });

  interface Settled {
    fills: TaggedFill[];
    points: Waypoint[];
    end: BarState;
    /** Shorter bars (or this bar) the rule decided. */
    ruled: number;
    /** The level that covered this bar, or null. */
    level: number | null;
    /** The price the path stood at when the bar was done: its close, or the close of the last shorter bar read. */
    at: number;
  }

  /**
   * Replays an ambiguous shorter bar (or the run's bar, at `start` 0) through the first level
   * from `start` that covers it, each of its bars settled the same way in turn; at the shortest
   * level, or where nothing covers, the rule decides. `step` is the bar's place in the random
   * rule's sequence, and `walks` its walks, which differ. `from` is given for a shorter bar: the
   * price the path stood at before it (see `walkBar`). Without it the bar is the run's own.
   */
  const settle = (i: number, s: BarState, t: number, close: number, o: number, h: number, l: number, c: number, tf: Timeframe, start: number, step: number, walks: Walk[], from?: number): Settled => {
    const cover = coverOf(levels, start, t, close, h, l, tolerance);
    if (!cover) {
      const w = ruleTakes(profile.ambiguity, walks, o, h, l, c, () => Rng.forStep(seed, step).nextF64());
      return {...tag(w, i, t, 'rule', tf), end: w.end, ruled: 1, level: null, at: c};
    }
    const level = levels[cover.level]!;
    const fb = level.bars;
    let state = s;
    let ruled = 0;
    const fills: TaggedFill[] = [];
    const points: Waypoint[] = [];
    // Where the path stands. The shorter bars are read from it, each from the close of the one before.
    let x = from ?? o;
    if (from === undefined) {
      // The run's own bar: at its open, which the shorter bars may not start at, market orders
      // fill and so does any order the open is already past. Shorter bars have no gap of their own.
      const atOpen = walkBar(state, o, o, o, o, true, costs);
      const tagged = tag(atOpen, i, t, 'path', tf);
      fills.push(...tagged.fills);
      points.push(...tagged.points.filter(p => p.kind === 'entry' || p.kind === 'exit'));
      state = atOpen.end;
    }
    for (let j = cover.lo; j < cover.hi; j++) {
      if (!anythingLive(state)) break;
      if (!isLevelOpen(cover.level, j)) continue;
      const [fo, fh, fl, fc] = [fb.o[j]!, fb.h[j]!, fb.l[j]!, fb.c[j]!];
      const finer = walksOf(state, fo, fh, fl, fc, costs, x);
      let part: Settled;
      if (walksAgree(finer)) {
        const w = shortestHighFirst(fo, fh, fl, fc) ? finer[0]! : finer[1]!;
        part = {...tag(w, i, fb.t[j]!, 'finer bars', level.timeframe), end: w.end, ruled: 0, level: null, at: fc};
      } else {
        const fclose = Math.min(fb.t[j]! + TIMEFRAME_SECONDS[level.timeframe], close);
        part = settle(i, state, fb.t[j]!, fclose, fo, fh, fl, fc, level.timeframe, cover.level + 1, stepBase[cover.level]! + j, finer, x);
      }
      fills.push(...part.fills);
      points.push(...part.points);
      ruled += part.ruled;
      state = part.end;
      x = part.at;
    }
    return {fills, points, end: state, ruled, level: cover.level, at: x};
  };

  const closeAt = (i: number, price: number, reason: FillReason) => {
    const held = state.held!;
    const fillPrice = atData(held.side === 'short', price, true, costs);
    const t = closes[i]!;
    const touched = record(i, [{kind: 'exit', side: held.side, size: held.size, price: fillPrice, reason, how: 'close', slipped: true, t, decidedBy: 'path', timeframe}], false);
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
      const walks = walksOf(state, o, h, l, c, costs);
      let fills: TaggedFill[];
      let points: Waypoint[];
      let end: BarState;
      let ruled = false;
      let decided = false;
      if (walksAgree(walks)) {
        const w = shortestHighFirst(o, h, l, c) ? walks[0]! : walks[1]!;
        ({fills, points} = tag(w, i, bars.t[i]!, 'path', timeframe));
        end = w.end;
      } else {
        decided = true;
        counts.ambiguousBars++;
        const settled = settle(i, state, bars.t[i]!, closes[i]!, o, h, l, c, timeframe, 0, i, walks);
        ({fills, points, end} = settled);
        ruled = settled.ruled > 0;
        if (settled.level === null) counts.byRule++;
        else {
          if (ruled) counts.mixed++;
          else counts.byFinerBars++;
          const tf = levels[settled.level]!.timeframe;
          counts.byLevel[tf] = (counts.byLevel[tf] ?? 0) + 1;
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

  // At the close of the last bar the exchange was open for: a bar it was shut for fills nothing.
  const last = open.lastIndexOf(true);
  if (state.held && last >= 0) closeAt(last, bars.c[last]!, 'end of data');

  counts.trades = trades.length;
  counts.ambiguousTrades = trades.filter(t => t.ambiguous).length;
  return {trades, counts};
}
