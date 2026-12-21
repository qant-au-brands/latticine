/**
 * The path through one bar.
 *
 * A bar gives its open, high, low and close, but not whether the high or the low came first.
 * The price is taken to run from the open to one extreme, to the other, to the close, and the
 * bar is walked both ways. Live orders fill where the walk reaches them. A resting entry that
 * fills inside the bar adds a third way: from the entry's price the rest of the bar can run
 * either way, so the walk is also taken turned at the entry (see `walksOf`). When every walk
 * gives the same fills, the order did not matter; when they differ, the caller decides which
 * walk stands (from finer bars, or by the profile's rule).
 *
 * Prices here are the data's own (the bid, or the mid). A buy fills at the data price plus
 * `buy` and a sell at the data price less `sell`, so a buy order is reached when the data
 * price is `buy` below its level.
 */

import type {AmbiguityRule} from './profile.ts';

export type Side = 'long' | 'short';

/** A stop or target given as a price, or as a distance from the entry's fill price. */
export type LevelSpec = {price: number} | {distance: number};

export type FillReason = 'market' | 'stop' | 'limit' | 'target' | 'forced' | 'reverse' | 'end of data';

/** At the open (a market order), at the open past its level (a gap), at its level, or at the close. */
export type FillHow = 'open' | 'gap' | 'touch' | 'close';

/** What a fill pays against the data's prices. */
export interface FillCosts {
  /** Added to a data price for a buy: the spread on bid data, half of it on mid data. */
  buy: number;
  /** Taken from a data price for a sell: 0 on bid data, half the spread on mid data. */
  sell: number;
  /** Lost on market, stop and forced fills. */
  slippage: number;
  /** Charged per unit on every fill. */
  commission: number;
}

/** An entry order resting at a price. */
export interface RestingEntry {
  side: Side;
  type: 'stop' | 'limit';
  price: number;
  stop?: LevelSpec;
  target?: LevelSpec;
  size: number;
}

/** An entry or exit to be made at the next open. */
export interface MarketOrder {
  /** Close the position first. */
  exit: boolean;
  /** The exit is forced by the profile's session rule. */
  forced?: boolean;
  entry: {side: Side; size: number; stop?: LevelSpec; target?: LevelSpec} | null;
}

/** The open position. */
export interface Held {
  side: Side;
  size: number;
  /** The entry's fill price. */
  price: number;
  stop: number | null;
  target: number | null;
}

export interface BarState {
  held: Held | null;
  /** Resting entries; one filling cancels the rest. Only while flat. */
  entries: RestingEntry[];
  market: MarketOrder | null;
}

export interface PathFill {
  kind: 'entry' | 'exit';
  side: Side;
  size: number;
  price: number;
  reason: FillReason;
  how: FillHow;
  /** Whether slippage was taken. */
  slipped: boolean;
  /** For an entry: the stop and target it set. */
  stop?: number | null;
  target?: number | null;
}

export interface PathPoint {
  kind: 'open' | 'high' | 'low' | 'close' | 'entry' | 'exit';
  price: number;
}

export interface Walk {
  fills: PathFill[];
  points: PathPoint[];
  end: BarState;
  /**
   * The account's change over the bar, as far as this bar's fills decide it: each exit
   * against its entry price, less commission on each fill, plus the position still open
   * valued at the close against its entry price.
   */
  value: number;
}

interface Level {
  /** Reached when the data price rises to `trigger` (otherwise when it falls to it). */
  up: boolean;
  /** The data price at which the order is reached. */
  trigger: number;
  /** The order's own price. */
  price: number;
  buy: boolean;
  slips: boolean;
  kind: 'entry' | 'stop' | 'target';
  entry?: RestingEntry;
}

const sign = (side: Side) => (side === 'long' ? 1 : -1);

/** The price a stop or target sits at, for an entry filled at `fill`. */
export function levelPrice(spec: LevelSpec | undefined, side: Side, fill: number, what: 'stop' | 'target'): number | null {
  if (!spec) return null;
  if ('price' in spec) return spec.price;
  const away = what === 'target' ? 1 : -1;
  return fill + sign(side) * away * spec.distance;
}

function levels(state: BarState, costs: FillCosts): Level[] {
  const out: Level[] = [];
  const held = state.held;
  if (held) {
    // A long leaves by selling, a short by buying.
    const buy = held.side === 'short';
    const at = (price: number) => (buy ? price - costs.buy : price + costs.sell);
    if (held.stop !== null) out.push({up: buy, trigger: at(held.stop), price: held.stop, buy, slips: true, kind: 'stop'});
    if (held.target !== null) out.push({up: !buy, trigger: at(held.target), price: held.target, buy, slips: false, kind: 'target'});
  }
  for (const entry of state.entries) {
    const buy = entry.side === 'long';
    const up = (entry.type === 'stop') === buy;
    out.push({up, trigger: buy ? entry.price - costs.buy : entry.price + costs.sell, price: entry.price, buy, slips: entry.type === 'stop', kind: 'entry', entry});
  }
  return out;
}

/** The fill price of a buy or sell at a data price, with slippage when it applies. */
export const atData = (buy: boolean, x: number, slips: boolean, costs: FillCosts) =>
  buy ? x + costs.buy + (slips ? costs.slippage : 0) : x - costs.sell - (slips ? costs.slippage : 0);

/** The fill price at an order's own level. */
const atLevel = (level: Level, costs: FillCosts) => level.price + (level.slips ? (level.buy ? costs.slippage : -costs.slippage) : 0);

/** High first is the shorter path when the bar closes below its open; on a tie, the extreme nearer the open comes first. */
export function shortestHighFirst(o: number, h: number, l: number, c: number): boolean {
  if (c !== o) return c < o;
  return h - o < o - l;
}

/** The extreme nearer the open comes first; on a tie, high first when the bar closes below its open. */
export function nearestHighFirst(o: number, h: number, l: number, c: number): boolean {
  if (h - o !== o - l) return h - o < o - l;
  return c < o;
}

/** Whether anything can fill in a bar with this state. */
export const anythingLive = (state: BarState) => state.held !== null || state.entries.length > 0 || state.market !== null;

/**
 * Walks a bar from its open through both extremes, high first or low first, to its close.
 *
 * With `turn`, a resting entry that fills at its level on the way to the first extreme turns
 * the walk: from the entry's price it goes to the other extreme, then the first, then the close.
 *
 * With `from`, the bar is a shorter bar in the replay of a longer one, and `from` is the price
 * the path stood at before it: the close of the shorter bar before, which this bar need not
 * open at when bars are missing between them. The walk starts there, and an order between
 * `from` and the open fills at its own price, as it would inside a bar. Without `from` the bar
 * is one of the run's own, and an order its open is already past fills at the open (a gap).
 * Market orders belong to the run's own bars, so a walk with `from` is given none.
 */
export function walkBar(start: BarState, o: number, h: number, l: number, c: number, highFirst: boolean, costs: FillCosts, turn = false, from?: number): Walk {
  let held = start.held;
  let entries = start.entries;
  const fills: PathFill[] = [];
  const points: PathPoint[] = [];
  let value = 0;

  const open = (side: Side, size: number, price: number, stop: LevelSpec | undefined, target: LevelSpec | undefined, reason: FillReason, how: FillHow, slipped: boolean) => {
    held = {side, size, price, stop: levelPrice(stop, side, price, 'stop'), target: levelPrice(target, side, price, 'target')};
    entries = [];
    value -= costs.commission * size;
    fills.push({kind: 'entry', side, size, price, reason, how, slipped, stop: held.stop, target: held.target});
    points.push({kind: 'entry', price});
  };
  const close = (price: number, reason: FillReason, how: FillHow, slipped: boolean) => {
    const h0 = held!;
    value += (price - h0.price) * sign(h0.side) * h0.size - costs.commission * h0.size;
    fills.push({kind: 'exit', side: h0.side, size: h0.size, price, reason, how, slipped});
    points.push({kind: 'exit', price});
    held = null;
  };
  const fill = (level: Level, price: number, how: FillHow) => {
    if (level.kind === 'entry') {
      const e = level.entry!;
      open(e.side, e.size, price, e.stop, e.target, e.type, how, level.slips);
    } else close(price, level.kind, how, level.slips);
  };
  /** Fills every order the price `x` is already past, at `x`. */
  const settle = (x: number) => {
    for (;;) {
      const passed = levels({held, entries, market: null}, costs).find(lv => (lv.up ? x >= lv.trigger : x <= lv.trigger));
      if (!passed) return;
      fill(passed, atData(passed.buy, x, passed.slips, costs), 'gap');
    }
  };

  let x = from ?? o;
  /** Fills the nearest order between `x` and `q` at its own price and stops there; with none, goes on to `q`. */
  const next = (q: number): Level | null => {
    let best: Level | null = null;
    for (const lv of levels({held, entries, market: null}, costs)) {
      if (q > x && lv.up && lv.trigger > x && lv.trigger <= q && (!best || lv.trigger < best.trigger)) best = lv;
      if (q < x && !lv.up && lv.trigger < x && lv.trigger >= q && (!best || lv.trigger > best.trigger)) best = lv;
    }
    if (!best) {
      x = q;
      return null;
    }
    x = best.trigger;
    fill(best, atLevel(best, costs), 'touch');
    settle(x);
    return best;
  };

  // In a replay, from where the bar before left the price to this bar's open.
  if (from !== undefined) while (next(o) !== null);
  points.push({kind: 'open', price: o});

  const market = start.market;
  if (market) {
    if (market.exit && held) close(atData(held.side === 'short', o, true, costs), market.forced ? 'forced' : market.entry ? 'reverse' : 'market', 'open', true);
    if (market.entry && !held) {
      const e = market.entry;
      open(e.side, e.size, atData(e.side === 'long', o, true, costs), e.stop, e.target, 'market', 'open', true);
    }
  }
  if (from === undefined) settle(o);

  type Leg = [PathPoint['kind'], number];
  const first: Leg = highFirst ? ['high', h] : ['low', l];
  const second: Leg = highFirst ? ['low', l] : ['high', h];
  const legs: Leg[] = [first, second, ['close', c]];
  // A turned walk turns once, and only before it has reached its first extreme.
  let mayTurn = turn;
  while (legs.length) {
    const [kind, q] = legs[0]!;
    const filled = next(q);
    if (!filled) {
      points.push({kind, price: q});
      legs.shift();
      mayTurn = false;
    } else if (mayTurn && filled.kind === 'entry') {
      legs.splice(0, 2, second, first);
      mayTurn = false;
    }
  }

  if (held) {
    const h0: Held = held;
    value += (atData(h0.side === 'short', c, false, costs) - h0.price) * sign(h0.side) * h0.size;
  }
  return {fills, points, end: {held, entries, market: null}, value};
}

/** Whether two walks fill the same orders at the same prices. */
export function sameFills(a: Walk, b: Walk): boolean {
  if (a.fills.length !== b.fills.length) return false;
  return a.fills.every((f, k) => {
    const g = b.fills[k]!;
    return f.kind === g.kind && f.side === g.side && f.size === g.size && f.price === g.price && f.reason === g.reason && f.how === g.how;
  });
}

/**
 * The walks of a bar to compare: high first, low first, and then each of the two turned at a
 * resting entry it fills on the way to its first extreme.
 *
 * After an entry fills, the rest of the bar can run either way from the entry's price. The two
 * plain walks hold one of those ways each time (on to the extreme the entry was reached on the
 * way to); the turned walk holds the other, in which a buy stop filled on the way up is
 * followed by the low before the high. An entry filled on the way to the second extreme is on
 * the way to the first extreme of the other walk, whose turned walk is the same from the entry
 * on, so it needs none of its own. Market entries, entries filled at the open and positions
 * already open are at the start of the bar, where the two plain walks are every way there is.
 *
 * A turned walk with the fills of a walk already listed is left out. So two walks back means
 * nothing turned, or turning changed nothing.
 *
 * `from` is as for `walkBar`. An entry filled between `from` and the open is filled before the
 * bar starts, so the two plain walks are every way there is from it, and nothing turns.
 */
export function walksOf(start: BarState, o: number, h: number, l: number, c: number, costs: FillCosts, from?: number): Walk[] {
  const walks = [walkBar(start, o, h, l, c, true, costs, false, from), walkBar(start, o, h, l, c, false, costs, false, from)];
  if (start.entries.length === 0) return walks;
  for (const highFirst of [true, false]) {
    const turned = walkBar(start, o, h, l, c, highFirst, costs, true, from);
    if (!walks.some(w => sameFills(w, turned))) walks.push(turned);
  }
  return walks;
}

/** Whether the walks of a bar (see `walksOf`) all give the same fills, so its path does not matter. */
export const walksAgree = (walks: Walk[]) => walks.length === 2 && sameFills(walks[0]!, walks[1]!);

/**
 * The walk the rule takes among the walks of a bar (see `walksOf`). `shortest` and `nearest`
 * are rules about the order of the extremes, so they choose between the two plain walks. The
 * others choose among all of them: `pessimistic` and `optimistic` by the account's value, and
 * on a tie the shorter plain walk, then the other, then the turned ones; `random` by its draw.
 */
export function ruleTakes(rule: AmbiguityRule, walks: Walk[], o: number, h: number, l: number, c: number, draw: () => number): Walk {
  const [a, b] = [walks[0]!, walks[1]!];
  if (walks.length === 2 || rule === 'shortest' || rule === 'nearest') return ruleTakesHighFirst(rule, a, b, o, h, l, c, draw) ? a : b;
  if (rule === 'random') return walks[Math.min(walks.length - 1, Math.floor(draw() * walks.length))]!;
  const order = shortestHighFirst(o, h, l, c) ? walks : [b, a, ...walks.slice(2)];
  return order.reduce((best, w) => ((rule === 'pessimistic' ? w.value < best.value : w.value > best.value) ? w : best));
}

/** Whether the rule takes the high-first walk `a` over the low-first walk `b`. */
export function ruleTakesHighFirst(rule: AmbiguityRule, a: Walk, b: Walk, o: number, h: number, l: number, c: number, draw: () => number): boolean {
  const shortest = shortestHighFirst(o, h, l, c);
  switch (rule) {
    case 'pessimistic':
      return a.value === b.value ? shortest : a.value < b.value;
    case 'optimistic':
      return a.value === b.value ? shortest : a.value > b.value;
    case 'shortest':
      return shortest;
    case 'nearest':
      return nearestHighFirst(o, h, l, c);
    case 'random':
      return draw() < 0.5;
  }
}
