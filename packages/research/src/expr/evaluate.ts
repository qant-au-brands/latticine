import {type Calendar, instantOnClock, resample, type SessionBars, type Timeframe, TIMEFRAME_SECONDS, TIMEFRAMES, atLeast} from '@latticine/core';
import {type BarInput, brokenRule, findIndicator, hasIndicator, type IndicatorDef, type OutputKind, type ParamValue} from '@latticine/ta';
import {asOf, type Frame, gather, type Source} from '../frame/frame.ts';
import {barCloses} from '../frame/time.ts';
import {autocorrelation, concordance, covariance, distanceCorrelation, exponentialMoments, partialAutocorrelation, partialCorrelation, pearson, quadrantCorrelation, rollingKendall, spearman, trendCorrelation, xiCorrelation} from '../stats/correlation.ts';
import {lastResidual, lineIntercept, lineSlope, orthogonalSlope, standardError} from '../stats/leastSquares.ts';
import {rollingSum} from '../stats/numerics.ts';
import {type Arg, type BinaryOp, ExprError, type Node, parse} from './parse.ts';

/**
 * What a series holds. Numbers are plain values; `bool` is 1 (true) or 0 (false); `reading` is
 * an indicator's +1 / -1 / 0; `signal` is a vote: 1 long, -1 short, 0 flat, 2 hold. NaN is
 * "not known" in every kind: still warming up, or no data on that bar.
 */
export type SeriesKind = OutputKind | 'signal';

/** The signal codes. Hold is a value of its own so it can be drawn and counted. */
export const SIGNAL = {long: 1, short: -1, flat: 0, hold: 2} as const;

export interface SeriesOutput {
  key: string;
  label: string;
  kind: SeriesKind;
  style?: 'line' | 'histogram';
  /**
   * Set for an output that is not drawn where the others are: 'separate' for one that is not on
   * their scale, to be drawn in a pane of its own, and 'price' for a price among outputs that have
   * a pane of their own, to be drawn over the bars.
   */
  pane?: 'price' | 'separate';
  /**
   * What it was worked out from that reads a later bar, by name; left out when nothing. The mark
   * stays on everything built from such a value, a bar back included.
   */
  looksAhead?: string[];
  values: Float64Array;
}

/** A value an expression read that looks ahead, and the first place in the text it is named. */
export interface LooksAhead {
  name: string;
  at: number;
}

export interface ExprResult {
  /** The expression as written. */
  text: string;
  /** All outputs; the first is the one used when the result feeds something else. */
  outputs: SeriesOutput[];
  /** Where it belongs on a chart: over the price, or in a pane of its own. */
  pane: 'price' | 'separate';
  /**
   * True when it reads the frame instrument's own prices: a price, one of its own timeframes,
   * an indicator on its own bars, or one of its price, indicator, longer-timeframe or custom
   * columns. False when it reads only the calendar, numbers or other instruments.
   */
  readsOwnPrices: boolean;
  /**
   * The most bars any part of the expression needs before it has a value. A condition can be
   * known sooner, as false, when one side of an `and` already is; its true values wait this long.
   */
  warmup: number;
  /**
   * What the outputs were worked out from that reads a later bar, in the order of the text. Empty
   * for every expression but one that reads the position of the perfect equity curve.
   */
  looksAhead: LooksAhead[];
  /** The steps its functions took, as counted before they ran; see {@link WORK_LIMIT}. */
  work: number;
  /** The milliseconds its indicators ran for, by the context's clock; see {@link INDICATOR_SECONDS}. */
  indicatorMs: number;
}

/** Everything an expression can read. */
export interface ExprContext {
  /** The bars every result is lined up on, with its columns (prices, session features and any others). */
  frame: Frame;
  /** The frame's instrument as it arrived, for building its longer timeframes. */
  source: Source;
  /** Other instruments, by symbol, for `XAUUSD.close` and `ATR(24, XAUUSD)`. */
  instruments?: Map<string, Source>;
  /** The clock the indicators' allowance is read from, in milliseconds; the machine's when left out. */
  now?: () => number;
}

/** Bars of an instrument and timeframe, with how they line up on the frame. */
interface BarsScope {
  label: string;
  bars: SessionBars;
  /** For each frame bar, the index of the scope bar to use, or -1. Null when the scope is the frame itself. */
  index: Int32Array | null;
}

type Value = {type: 'series'; outputs: SeriesOutput[]; pane: 'price' | 'separate'} | {type: 'bars'; scope: BarsScope} | {type: 'namespace'; name: string};

const PRICE_NAMES: Record<string, (b: SessionBars, i: number) => number> = {
  open: (b, i) => b.o[i]!,
  high: (b, i) => b.h[i]!,
  low: (b, i) => b.l[i]!,
  close: (b, i) => b.c[i]!,
  volume: (b, i) => b.v[i]!,
  hl2: (b, i) => (b.h[i]! + b.l[i]!) / 2,
  hlc3: (b, i) => (b.h[i]! + b.l[i]! + b.c[i]!) / 3,
  typical: (b, i) => (b.h[i]! + b.l[i]! + b.c[i]!) / 3,
  ohlc4: (b, i) => (b.o[i]! + b.h[i]! + b.l[i]! + b.c[i]!) / 4,
};
const SHORT: Record<string, string> = {O: 'open', H: 'high', L: 'low', C: 'close', V: 'volume'};

/**
 * What a table of names holds under a name that was typed, and nothing the table merely
 * inherits: `constructor` and `toString` are on every object, and are no price and no function.
 */
const entry = <T>(table: Record<string, T>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);

/**
 * The most steps the functions of one expression may take. A function that works on a window
 * reads it again on every bar, so its work is the bars times the period (times the period again
 * for distCorrel), and without a limit one line can hold the program for minutes. The weights
 * were measured on 89,548 minute bars so that a thousand million steps is about a second: this
 * is about five seconds.
 */
export const WORK_LIMIT = 5_000_000_000;

/**
 * The seconds the indicators of one expression may run for between them. They have no count of
 * steps, most coming from a library, so they are timed instead and stopped past this.
 */
export const INDICATOR_SECONDS = 5;

/** Parses and evaluates an expression on the context's frame. */
export function evaluate(text: string, ctx: ExprContext): ExprResult {
  const ev = new Evaluator(ctx);
  const tree = parse(text);
  // Counted on the whole expression before any of it is worked out, so a refusal costs nothing.
  const work = plannedWork(tree, ctx.frame.bars.t.length);
  const value = ev.eval(tree);
  if (value.type !== 'series') throw new ExprError(value.type === 'bars' ? `${value.scope.label} is bars, not a series: pick a field such as ${value.scope.label}.close` : `${value.name} needs a field after it`, 0);
  return {text, outputs: value.outputs, pane: value.pane, readsOwnPrices: ev.readsOwnPrices, warmup: ev.warmup, looksAhead: ev.aheadIn(value.outputs), work, indicatorMs: ev.indicatorMs};
}

/** The steps the functions of an expression take on that many bars; throws where they pass {@link WORK_LIMIT}. */
export function expressionWork(text: string, bars: number): number {
  return plannedWork(parse(text), bars);
}

const millions = (steps: number) => Math.ceil(steps / 1e6).toLocaleString('en');

function plannedWork(node: Node, bars: number, done = {steps: 0}): number {
  switch (node.type) {
    case 'field':
    case 'shift':
    case 'unary':
      plannedWork(node.of, bars, done);
      break;
    case 'binary':
      plannedWork(node.left, bars, done);
      plannedWork(node.right, bars, done);
      break;
    case 'call': {
      for (const arg of node.args) plannedWork(arg.value, bars, done);
      const spec = entry(FUNCTIONS, node.name.toLowerCase());
      if (!spec?.work) break;
      const fixed = Object.entries(spec.whole ?? {});
      const params = fixed.map(([i, w]) => (node.args[Number(i)] ? written(compared(node.args[Number(i)]!)) : w.default));
      // A fault in the numbers is reported as itself, where the function is worked out.
      if (!params.every((v, k) => Number.isInteger(v) && v >= fixed[k]![1].min && v <= fixed[k]![1].max)) break;
      const steps = spec.work(params, bars);
      const room = WORK_LIMIT - done.steps;
      if (steps > room) {
        // The longest period that fits in what is left, found by halving; the period is the first of the numbers.
        let fits = fixed[0]![1].min - 1;
        let over = params[0]!;
        while (over - fits > 1) {
          const middle = Math.floor((fits + over) / 2);
          if (spec.work([middle, ...params.slice(1)], bars) <= room) fits = middle;
          else over = middle;
        }
        const taken = done.steps ? ` on top of ${millions(done.steps)} million` : '';
        const advice = fits >= fixed[0]![1].min ? `use a period of at most ${fits}` : 'use shorter periods';
        throw new ExprError(
          `${node.name} over ${params[0]} bars is too much work on ${bars.toLocaleString('en')} bars (about ${millions(steps)} million steps${taken}, where one expression may take ${millions(WORK_LIMIT)} million); ${advice}, a longer timeframe or fewer dates`,
          node.at,
        );
      }
      done.steps += steps;
      break;
    }
  }
  return done.steps;
}

/** Columns computed from the frame instrument's own prices. */
const OWN_COLUMNS = new Set(['price', 'indicator', 'higher', 'custom']);

class Evaluator {
  readonly #ctx: ExprContext;
  readonly #n: number;
  readonly #scopes = new Map<string, BarsScope>();
  /** Set when anything evaluated reads the frame instrument's own prices. */
  readsOwnPrices = false;
  /** The latest first value of any series evaluated (one with no values at all aside). */
  warmup = 0;
  /** The milliseconds the indicators evaluated so far have run for. */
  indicatorMs = 0;
  /** The look-ahead values the node being worked out has read so far. */
  #reads = new Set<string>();
  /** The first place in the text each look-ahead value is named. */
  readonly #aheadAt = new Map<string, number>();

  constructor(ctx: ExprContext) {
    this.#ctx = ctx;
    this.#n = ctx.frame.bars.t.length;
  }

  eval(node: Node): Value {
    // What this node reads is kept apart from what the node around it reads.
    const outer = this.#reads;
    const reads = (this.#reads = new Set());
    let value = this.#evalNode(node);
    this.#reads = outer;
    if (value.type === 'series') {
      // Whatever a node works out from a value that looks ahead looks ahead too.
      if (reads.size) value = {...value, outputs: value.outputs.map(o => ({...o, looksAhead: [...new Set([...(o.looksAhead ?? []), ...reads])]}))};
      const first = value.outputs[0]!.values.findIndex(v => !Number.isNaN(v));
      if (first > this.warmup) this.warmup = first;
    }
    return value;
  }

  #evalNode(node: Node): Value {
    switch (node.type) {
      case 'number':
        return this.#single(new Float64Array(this.#n).fill(node.value), 'number', String(node.value));
      case 'column': {
        const column = this.#ctx.frame.columns.get(node.name);
        if (!column) throw new ExprError(`there is no column named '${node.name}'`, node.at);
        if (OWN_COLUMNS.has(column.kind)) this.readsOwnPrices = true;
        const value = this.#single(column.values, 'number', node.name);
        if (column.lookAhead) value.outputs[0]!.looksAhead = [this.#ahead(node.name, node.at)];
        return value;
      }
      case 'name':
        return this.#name(node.name, node.at);
      case 'field':
        return this.#field(node);
      case 'shift': {
        const v = this.#series(this.eval(node.of), node.at);
        return {...v, outputs: v.outputs.map(o => ({...o, label: `${held(o.label, node.of, ATOM)}[${node.bars}]`, values: shift(o.values, node.bars)}))};
      }
      case 'unary': {
        const v = this.#first(this.eval(node.of), node.at);
        if (node.op === '-') return this.#single(map1(v.values, x => -x), 'number', `-${held(v.label, node.of, MINUS)}`);
        return this.#single(map1(v.values, x => (Number.isNaN(x) ? NaN : x ? 0 : 1)), 'bool', `not ${held(v.label, node.of, NOT)}`);
      }
      case 'binary':
        return this.#binary(node);
      case 'call':
        return this.#call(node);
    }
  }

  #single(values: Float64Array, kind: SeriesKind, label: string, pane: 'price' | 'separate' = 'separate'): Extract<Value, {type: 'series'}> {
    return {type: 'series', outputs: [{key: 'value', label, kind, values}], pane};
  }

  #series(v: Value, at: number): Extract<Value, {type: 'series'}> {
    if (v.type === 'series') return v;
    if (v.type === 'bars') throw new ExprError(`${v.scope.label} is bars, not a series: pick a field such as ${v.scope.label}.close`, at);
    throw new ExprError(`${v.name} needs a field after it, such as ${v.name}.minute`, at);
  }

  #first(v: Value, at: number): SeriesOutput {
    return this.#read(this.#series(v, at).outputs[0]!);
  }

  /** Notes that the node being worked out reads this output, so its own outputs carry what this one looks ahead to. */
  #read(output: SeriesOutput): SeriesOutput {
    for (const name of output.looksAhead ?? []) this.#reads.add(name);
    return output;
  }

  /** Names a value that looks ahead, keeping the first place in the text it is named. */
  #ahead(name: string, at: number): string {
    if (at < (this.#aheadAt.get(name) ?? Infinity)) this.#aheadAt.set(name, at);
    return name;
  }

  /** What these outputs were worked out from that looks ahead, in the order of the text. */
  aheadIn(outputs: SeriesOutput[]): LooksAhead[] {
    const names = new Set(outputs.flatMap(o => o.looksAhead ?? []));
    return [...names].map(name => ({name, at: this.#aheadAt.get(name)!})).sort((a, b) => a.at - b.at);
  }

  #name(name: string, at: number): Value {
    const lower = name.toLowerCase();
    const price = entry(SHORT, name) ?? (entry(PRICE_NAMES, lower) ? lower : undefined);
    if (price) {
      const f = PRICE_NAMES[price]!;
      const b = this.#ctx.frame.bars;
      this.readsOwnPrices = true;
      return this.#single(Float64Array.from({length: this.#n}, (_, i) => f(b, i)), 'number', name, price === 'volume' ? 'separate' : 'price');
    }
    if (lower === 'true' || lower === 'false') return this.#single(new Float64Array(this.#n).fill(lower === 'true' ? 1 : 0), 'bool', lower);
    if (lower === 'session') return {type: 'namespace', name: 'session'};
    if ((TIMEFRAMES as readonly string[]).includes(name)) return {type: 'bars', scope: this.#timeframe(name as Timeframe, at)};
    if (this.#ctx.instruments?.has(name)) return {type: 'bars', scope: this.#instrument(name)};
    throw new ExprError(`unknown name ${name}`, at);
  }

  #field(node: Extract<Node, {type: 'field'}>): Value {
    const of = this.eval(node.of);
    if (of.type === 'namespace') {
      const name = `${of.name}.${node.field}`;
      const column = this.#ctx.frame.columns.get(name);
      if (!column) throw new ExprError(`there is no column named ${name}`, node.at);
      if (OWN_COLUMNS.has(column.kind)) this.readsOwnPrices = true;
      return this.#single(column.values, 'number', name);
    }
    if (of.type === 'bars') {
      const f = entry(PRICE_NAMES, entry(SHORT, node.field) ?? node.field.toLowerCase());
      if (!f) throw new ExprError(`${node.field} is not a bar field; use open, high, low, close, volume, hl2, hlc3 or ohlc4`, node.at);
      const own = Float64Array.from({length: of.scope.bars.t.length}, (_, i) => f(of.scope.bars, i));
      return this.#single(of.scope.index ? gather(own, of.scope.index) : own, 'number', `${of.scope.label}.${node.field}`, of.scope.index && !this.#isAxisInstrument(of.scope) ? 'separate' : 'price');
    }
    const out = of.outputs.find(o => o.key === node.field);
    if (!out) throw new ExprError(`no output named ${node.field}; this has ${of.outputs.map(o => o.key).join(', ')}`, node.at);
    return {type: 'series', outputs: [out], pane: out.kind === 'reading' ? 'separate' : (out.pane ?? of.pane)};
  }

  #isAxisInstrument(scope: BarsScope): boolean {
    return scope.label.split('.')[0] === this.#ctx.frame.symbol || (TIMEFRAMES as readonly string[]).includes(scope.label);
  }

  #binary(node: Extract<Node, {type: 'binary'}>): Value {
    const a = this.#first(this.eval(node.left), node.left.at);
    const b = this.#first(this.eval(node.right), node.right.at);
    const [left, right] = sides(node.op);
    const label = `${held(a.label, node.left, left)} ${node.op} ${held(b.label, node.right, right)}`;
    const x = a.values;
    const y = b.values;
    const out = new Float64Array(this.#n);
    const bool = (f: (p: number, q: number) => boolean) => {
      for (let i = 0; i < out.length; i++) out[i] = Number.isNaN(x[i]!) || Number.isNaN(y[i]!) ? NaN : f(x[i]!, y[i]!) ? 1 : 0;
      return this.#single(out, 'bool', label);
    };
    switch (node.op) {
      case '+':
      case '-':
      case '*':
      case '/':
      case '%':
      case '^': {
        const op = node.op;
        for (let i = 0; i < out.length; i++) {
          const p = x[i]!;
          const q = y[i]!;
          out[i] = op === '+' ? p + q : op === '-' ? p - q : op === '*' ? p * q : op === '^' ? p ** q : q === 0 ? NaN : op === '/' ? p / q : p % q;
        }
        const pane = op === '+' || op === '-' ? (this.#onPrice(a) && b.kind === 'number' && b.label === String(Number(b.label)) ? 'price' : 'separate') : 'separate';
        return this.#single(out, 'number', label, pane);
      }
      case '>':
        return bool((p, q) => p > q);
      case '>=':
        return bool((p, q) => p >= q);
      case '<':
        return bool((p, q) => p < q);
      case '<=':
        return bool((p, q) => p <= q);
      case '==':
        return bool((p, q) => p === q);
      case '!=':
        return bool((p, q) => p !== q);
      case 'and':
        // Unknown and false is false; unknown and true is unknown.
        for (let i = 0; i < out.length; i++) out[i] = x[i] === 0 || y[i] === 0 ? 0 : Number.isNaN(x[i]!) || Number.isNaN(y[i]!) ? NaN : 1;
        return this.#single(out, 'bool', label);
      case 'or':
        for (let i = 0; i < out.length; i++) out[i] = (x[i]! !== 0 && !Number.isNaN(x[i]!)) || (y[i]! !== 0 && !Number.isNaN(y[i]!)) ? 1 : Number.isNaN(x[i]!) || Number.isNaN(y[i]!) ? NaN : 0;
        return this.#single(out, 'bool', label);
    }
  }

  #onPrice(o: SeriesOutput): boolean {
    return o.kind === 'number' && /^(open|high|low|close|hl2|hlc3|typical|ohlc4|[OHLC])(\[\d+\])?$/i.test(o.label);
  }

  #call(node: Extract<Node, {type: 'call'}>): Value {
    const name = node.name;
    const lower = name.toLowerCase();
    if (lower === 'hh' || lower === 'll') {
      // Highest high and lowest low: highest/lowest on the high or low of the bars given.
      const [periodArg, inputArg, ...rest] = node.args;
      if (!periodArg || rest.length) throw new ExprError(`${name} takes a period, and optionally an instrument or timeframe: ${name}(12) or ${name}(12, H4)`, node.at);
      const field = lower === 'hh' ? 'high' : 'low';
      const input: Node = inputArg ? {type: 'field', of: inputArg.value, field, at: inputArg.value.at} : {type: 'name', name: field, at: node.at};
      const v = this.#indicator(findIndicator(lower === 'hh' ? 'highest' : 'lowest'), [periodArg, {value: input}], node);
      return {...v, outputs: v.outputs.map(o => ({...o, label: o.label.replace(/^(HIGHEST|LOWEST)/, name.toUpperCase())}))};
    }
    if (lower === 'crossesabove' || lower === 'crossesbelow') {
      const [a, b] = this.#positional(node, 2).map(arg => this.#first(this.eval(arg.value), arg.value.at));
      const above = lower === 'crossesabove';
      const out = new Float64Array(this.#n).fill(NaN);
      for (let i = 1; i < out.length; i++) {
        const now = a!.values[i]! - b!.values[i]!;
        const before = a!.values[i - 1]! - b!.values[i - 1]!;
        if (Number.isNaN(now) || Number.isNaN(before)) continue;
        out[i] = above ? (now > 0 && before <= 0 ? 1 : 0) : now < 0 && before >= 0 ? 1 : 0;
      }
      return this.#single(out, 'bool', `${name}(${a!.label}, ${b!.label})`);
    }
    if (lower === 'signal') return this.#signal(node);
    if (entry(FUNCTIONS, lower)) return this.#function(lower, node);
    if (hasIndicator(name)) return this.#indicator(findIndicator(name), node.args, node);
    throw new ExprError(`unknown function ${name}`, node.at);
  }

  #positional(node: Extract<Node, {type: 'call'}>, count: number): Arg[] {
    if (node.args.length !== count) throw new ExprError(`${node.name} takes ${count} input${count === 1 ? '' : 's'}`, node.at);
    return node.args.map(a => ({value: compared(a)}));
  }

  /** One of the built-in functions in FUNCTIONS. */
  #function(name: string, node: Extract<Node, {type: 'call'}>): Value {
    const spec = FUNCTIONS[name]!;
    const nodes = node.args.map(compared);
    if (nodes.length < spec.min || nodes.length > spec.max) {
      const count = spec.min === spec.max ? `${spec.min}` : spec.max === Infinity ? `${spec.min} or more` : `${spec.min} to ${spec.max}`;
      throw new ExprError(`${name} takes ${count} input${spec.max === 1 ? '' : 's'}: ${spec.usage}`, node.at);
    }
    // Inputs that must be a whole number written out: a window length or a number of decimals.
    const whole = (i: number, fallback: number, min: number, max: number, what: string) => {
      const n = nodes[i];
      if (!n) return fallback;
      const v = written(n);
      if (!Number.isInteger(v) || v < min || v > max) throw new ExprError(`${name}'s ${what} must be a whole number from ${min} to ${max}, written out`, n.at);
      return v;
    };
    const fixed = spec.whole ?? {};
    const series = nodes.map((n, i) => (i in fixed ? null : this.#series(this.eval(n), n.at)));
    const inputs = series.flatMap(v => (v ? [this.#read(v.outputs[0]!)] : []));
    const label = `${name}(${nodes.map((n, i) => (series[i] ? series[i]!.outputs[0]!.label : this.#describe(n))).join(', ')})`;
    // Keeps the price's scale when every series it reads is on it and nothing changes the units.
    const onPrice = spec.keepsScale && series.every((v, i) => !v || (spec.scaleFrom && !spec.scaleFrom.includes(i)) || nodes[i]!.type === 'number' || (v.pane === 'price' && v.outputs[0]!.kind === 'number'));
    const params = Object.entries(fixed).map(([i, w]) => whole(Number(i), w.default, w.min, w.max, w.what));
    const fault = spec.check?.(params);
    if (fault) throw new ExprError(`${name}: ${fault}`, node.at);
    const {values, kind} = spec.run(inputs, params, this.#n);
    return this.#single(values, kind ?? 'number', label, onPrice ? 'price' : 'separate');
  }

  /** signal(long = ..., short = ..., flat = ...): the first condition that holds sets the vote; none holding is hold. */
  #signal(node: Extract<Node, {type: 'call'}>): Value {
    const order = ['long', 'short', 'flat'] as const;
    const conditions = new Map<string, SeriesOutput>();
    node.args.forEach((given, i) => {
      const arg: Arg = given.name && !(order as readonly string[]).includes(given.name.toLowerCase()) ? {value: compared(given)} : given;
      const key = arg.name?.toLowerCase() ?? order[i];
      if (!key || !(order as readonly string[]).includes(key)) throw new ExprError('signal takes long, short and flat conditions: signal(long = ..., short = ...)', arg.value.at);
      if (conditions.has(key)) throw new ExprError(`signal has two ${key} conditions`, arg.value.at);
      conditions.set(key, this.#first(this.eval(arg.value), arg.value.at));
    });
    if (conditions.size === 0) throw new ExprError('signal needs at least one condition', node.at);
    const out = new Float64Array(this.#n);
    for (let i = 0; i < out.length; i++) {
      let value: number = SIGNAL.hold;
      for (const key of order) {
        const c = conditions.get(key)?.values[i];
        if (c === undefined) continue;
        if (Number.isNaN(c)) {
          value = NaN;
          break;
        }
        if (c !== 0) {
          value = SIGNAL[key];
          break;
        }
      }
      out[i] = value;
    }
    return this.#single(out, 'signal', `signal(${[...conditions.entries()].map(([k, c]) => `${k}: ${c.label}`).join('; ')})`, 'price');
  }

  #indicator(def: IndicatorDef, args: Arg[], node: Extract<Node, {type: 'call'}>): Extract<Value, {type: 'series'}> {
    const params: Record<string, ParamValue> = Object.fromEntries(def.params.map(p => [p.key, p.default]));
    let input: Arg | undefined;
    let position = 0;
    for (const given of args) {
      const known = given.name && (given.name === 'input' || def.params.some(p => p.key.toLowerCase() === given.name!.toLowerCase()));
      const arg: Arg = !given.name || known ? given : {value: compared(given)};
      const key = arg.name;
      // Leaving the parameters at their defaults and naming only the input is fine: MACD(XAUUSD).
      // A date and time is written in quotes, as the full name of a column is: where a setting that is one is due, quoted text is the setting.
      const quotedTime = def.params[position]?.type === 'time' && arg.value.type === 'column';
      const notANumber = !key && arg.value.type !== 'number' && !(arg.value.type === 'unary' && arg.value.op === '-') && def.params[position]?.type !== 'choice' && !quotedTime;
      if (key === 'input' || (!key && position >= def.params.length) || (notANumber && !input)) {
        if (input) throw new ExprError(`${def.name} takes one input`, arg.value.at);
        input = arg;
        continue;
      }
      const param = key ? def.params.find(p => p.key.toLowerCase() === key.toLowerCase()) : def.params[position++];
      if (!param) throw new ExprError(`${def.name} has no parameter ${key}; it takes ${def.params.map(p => p.key).join(', ') || 'none'}`, arg.value.at);
      params[param.key] = this.#constant(arg.value, param, def);
    }
    const broken = brokenRule(def.descriptor, params);
    if (broken) throw new ExprError(broken, node.at);

    const values = new Map<string, Float64Array>(def.outputs.map(o => [o.key, new Float64Array(this.#n).fill(NaN)]));
    // A look-ahead output arrives one input late and is placed on the input before (`before`, or -1 on the first).
    const store = (into: Map<string, Float64Array>, i: number, before: number, r: Record<string, number> | null) => {
      if (!r) return;
      for (const o of def.outputs) {
        const at = o.lookAhead ? before : i;
        if (at >= 0) into.get(o.key)![at] = r[o.key] ?? NaN;
      }
    };

    let onAxis = true;
    const inputValue = input ? this.eval(input.value) : undefined;
    const inputLabel = !input ? [] : inputValue!.type === 'series' && !['number', 'column', 'name', 'field', 'shift'].includes(input.value.type) ? [inputValue!.outputs[0]!.label] : [this.#describe(input.value)];
    const label = `${def.id.toUpperCase().replace(/-/g, '_')}(${[...def.params.map(p => (p.type === 'time' ? `'${params[p.key]}'` : String(params[p.key]))), ...inputLabel].join(', ')})`;
    if (inputValue === undefined || inputValue.type === 'bars') {
      const scope = inputValue?.type === 'bars' ? inputValue.scope : null;
      if (!scope) this.readsOwnPrices = true;
      const bars = scope?.bars ?? this.#ctx.frame.bars;
      const own = new Map(def.outputs.map(o => [o.key, new Float64Array(bars.t.length).fill(NaN)]));
      const step = def.create(params, this.#ctx.source.calendar.timezone);
      this.#timed(node, bars.t.length, i => store(own, i, i - 1, step(barAt(bars, i))));
      for (const o of def.outputs) values.set(o.key, scope?.index ? gather(own.get(o.key)!, scope.index) : own.get(o.key)!);
      onAxis = !scope || this.#isAxisInstrument(scope);
    } else {
      if (inputValue.type === 'namespace') throw new ExprError(`${inputValue.name} needs a field after it`, input!.value.at);
      if (def.input !== 'price' && def.input !== 'volume') {
        throw new ExprError(`${def.name} reads ${def.input.replace(/-/g, ', ')}, so its input must be bars (an instrument or a timeframe), not a single series`, input!.value.at);
      }
      const series = this.#read(inputValue.outputs[0]!);
      const step = def.createSeries(params);
      let before = -1;
      this.#timed(node, this.#n, i => {
        const v = series.values[i]!;
        if (Number.isNaN(v)) return;
        store(values, i, before, step(v));
        before = i;
      });
      onAxis = inputValue.pane === 'price';
    }
    return {
      type: 'series',
      // A price is over this chart's bars only where it is a price of this chart's instrument.
      outputs: def.outputs.map(o => {
        const name = o.key === 'value' ? label : `${label}.${o.key}`;
        return {key: o.key, label: name, kind: o.kind, style: o.style, ...(o.pane === 'separate' || (o.pane === 'price' && onAxis) ? {pane: o.pane} : {}), ...(o.lookAhead ? {looksAhead: [this.#ahead(name, node.at)]} : {}), values: values.get(o.key)!};
      }),
      pane: def.pane === 'price' && onAxis ? 'price' : 'separate',
    };
  }

  /** Steps an indicator through its inputs, and stops it once the indicators of this expression have run too long between them. */
  #timed(node: Extract<Node, {type: 'call'}>, count: number, step: (i: number) => void): void {
    const now = this.#ctx.now ?? (() => performance.now());
    const started = now();
    for (let i = 0; i < count; i++) {
      if ((i & 63) === 63 && this.indicatorMs + (now() - started) > INDICATOR_SECONDS * 1000) {
        throw new ExprError(`${node.name} was stopped: the indicators of one expression may run for ${INDICATOR_SECONDS} s between them; use a shorter period, a longer timeframe or fewer dates`, node.at);
      }
      step(i);
    }
    this.indicatorMs += now() - started;
  }

  #constant(node: Node, param: IndicatorDef['params'][number], def: IndicatorDef): ParamValue {
    if (param.type === 'choice') {
      const name = node.type === 'name' ? node.name : node.type === 'column' ? node.name : null;
      const match = name && param.options.find(o => o.toLowerCase() === name.toLowerCase());
      if (!match) throw new ExprError(`${def.name}'s ${param.label.toLowerCase()} must be one of ${param.options.join(', ')}`, node.at);
      return match;
    }
    if (param.type === 'time') {
      const about = `${def.name}'s ${param.label.toLowerCase()}`;
      if (node.type !== 'column') throw new ExprError(`${about} must be a date and time in quotes, such as '${param.default}'`, node.at);
      try {
        // It is kept as it is written. It is read here to refuse what the clock of the chart's exchange never shows.
        instantOnClock(node.name, this.#ctx.source.calendar.timezone);
      } catch (e) {
        throw new ExprError(`${about}: ${(e as Error).message}`, node.at);
      }
      return node.name;
    }
    const value = node.type === 'number' ? node.value : node.type === 'unary' && node.op === '-' && node.of.type === 'number' ? -node.of.value : NaN;
    if (Number.isNaN(value)) throw new ExprError(`${def.name}'s ${param.label.toLowerCase()} must be a number written out, such as ${param.default}`, node.at);
    if (value < param.min || value > param.max) throw new ExprError(`${def.name}'s ${param.label.toLowerCase()} must be from ${param.min} to ${param.max}`, node.at);
    if (param.type === 'integer' && !Number.isInteger(value)) throw new ExprError(`${def.name}'s ${param.label.toLowerCase()} must be a whole number`, node.at);
    return value;
  }

  #describe(node: Node): string {
    switch (node.type) {
      case 'number':
        return String(node.value);
      case 'column':
        return `'${node.name}'`;
      case 'name':
        return node.name;
      case 'field':
        return `${this.#describe(node.of)}.${node.field}`;
      case 'shift':
        return `${this.#describe(node.of)}[${node.bars}]`;
      default:
        return '…';
    }
  }

  /** This instrument at a longer timeframe, lined up by each bar's close. No age limit: its own last closed bar is the newest thing known. */
  #timeframe(tf: Timeframe, at: number): BarsScope {
    const {frame, source} = this.#ctx;
    this.readsOwnPrices = true;
    if (tf === frame.timeframe) return {label: tf, bars: frame.bars, index: null};
    if (TIMEFRAME_SECONDS[tf] < TIMEFRAME_SECONDS[frame.timeframe]) {
      throw new ExprError(`${tf} is shorter than the chart's ${frame.timeframe}; only longer timeframes can be lined up on it`, at);
    }
    return this.#scope(tf, () => {
      const bars = resample(source.bars, source.calendar, tf, source.timeframe).bars;
      return {label: tf, bars, index: this.#lineUp(bars, source.calendar, tf, Infinity)};
    });
  }

  /** Another instrument at the frame's timeframe, on its own calendar; a value may be at most one of its bars old. */
  #instrument(symbol: string): BarsScope {
    return this.#scope(symbol, () => {
      const other = this.#ctx.instruments!.get(symbol)!;
      const tf = this.#ctx.frame.timeframe;
      if (!atLeast(tf, other.timeframe)) throw new ExprError(`${symbol}'s file holds ${other.timeframe} bars, so it cannot be lined up at ${tf}`, 0);
      const bars = resample(other.bars, other.calendar, tf, other.timeframe).bars;
      return {label: symbol, bars, index: this.#lineUp(bars, other.calendar, tf, TIMEFRAME_SECONDS[tf])};
    });
  }

  #lineUp(bars: SessionBars, calendar: Calendar, tf: Timeframe, maxAgeSec: number): Int32Array {
    const {frame} = this.#ctx;
    return asOf(frame.close, TIMEFRAME_SECONDS[frame.timeframe], barCloses(bars, calendar, tf), maxAgeSec, tf).index;
  }

  #scope(key: string, make: () => BarsScope): BarsScope {
    let scope = this.#scopes.get(key);
    if (!scope) this.#scopes.set(key, (scope = make()));
    return scope;
  }
}

/** A number written out, as a period must be, with or without a minus sign: its value, or NaN for anything else. */
/*
 * A label is read back as an expression, so it keeps the brackets its expression needs. How
 * tightly each kind of node holds together is the order the parser reads them in: or, and, not,
 * one comparison, sums, products, a leading minus, a power, and then a name, a number, a call or
 * anything with [n] or a field after it.
 */
const HOLD: Record<BinaryOp, number> = {or: 1, and: 2, '>': 4, '>=': 4, '<': 4, '<=': 4, '==': 4, '!=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8};
const NOT = 3;
const MINUS = 7;
const ATOM = 9;

/** The label of `node`, in brackets where it holds together less tightly than `least`, the place it is put, asks. */
function held(label: string, node: Node, least: number): string {
  const hold = node.type === 'binary' ? HOLD[node.op] : node.type === 'unary' ? (node.op === 'not' ? NOT : MINUS) : ATOM;
  return hold < least ? `(${label})` : label;
}

/**
 * What the left and the right of an operator must hold together as tightly as. Sums, products,
 * and and or group to the left, so the right side must be tighter than the operator itself. A
 * comparison takes a sum on each side and no other comparison. A power takes a name, number or
 * call on its left, and on its right another power or a leading minus.
 */
function sides(op: BinaryOp): [left: number, right: number] {
  const hold = HOLD[op];
  if (op === '^') return [ATOM, MINUS];
  return hold === 4 ? [5, 5] : [hold, hold + 1];
}

function written(n: Node): number {
  return n.type === 'number' ? n.value : n.type === 'unary' && n.op === '-' && n.of.type === 'number' ? -n.of.value : NaN;
}

/** An argument written `name = value` where no such name is taken reads as the comparison `name == value`. */
function compared(arg: Arg): Node {
  return arg.name ? {type: 'binary', op: '==', left: {type: 'name', name: arg.name, at: arg.value.at}, right: arg.value, at: arg.value.at} : arg.value;
}

interface FunctionSpec {
  min: number;
  max: number;
  usage: string;
  /** Arguments, by position, that are whole numbers written out rather than series. */
  whole?: Record<number, {default: number; min: number; max: number; what: string}>;
  /** True when the result is in the same units as its inputs, so it can share the price's scale. */
  keepsScale?: boolean;
  /** The inputs, by position, whose scale the result takes; all of them when left out. */
  scaleFrom?: number[];
  /** A rule across the whole numbers, such as a lag shorter than the period: the fault, or undefined. */
  check?(whole: number[]): string | undefined;
  /**
   * The steps it takes on that many bars, beyond one pass over them, when that grows with its
   * period; the period is the first of the whole numbers. Left out by a function that makes one
   * pass whatever it is given. See {@link WORK_LIMIT}.
   */
  work?(whole: number[], bars: number): number;
  run(inputs: SeriesOutput[], whole: number[], n: number): {values: Float64Array; kind?: SeriesKind};
}

/** Applies `f` to the inputs bar by bar. NaN in, NaN out, unless `f` says otherwise. */
function each(inputs: SeriesOutput[], n: number, f: (...xs: number[]) => number): Float64Array {
  const out = new Float64Array(n);
  const xs = new Array<number>(inputs.length);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < inputs.length; j++) xs[j] = inputs[j]!.values[i]!;
    out[i] = f(...xs);
  }
  return out;
}

/** The bars on which every input has a value, and each input's values on just those bars. */
function pack(inputs: SeriesOutput[], n: number): {at: number[]; packed: Float64Array[]} {
  const at: number[] = [];
  for (let i = 0; i < n; i++) if (inputs.every(s => !Number.isNaN(s.values[i]!))) at.push(i);
  return {at, packed: inputs.map(s => Float64Array.from(at, i => s.values[i]!))};
}

/** Puts values worked out on the packed bars back on their own bars; the rest stay unknown. */
function unpack(values: Float64Array, at: number[], n: number): Float64Array {
  const out = new Float64Array(n).fill(NaN);
  at.forEach((i, k) => (out[i] = values[k]!));
  return out;
}

/**
 * Applies `f` to the last `size` bars on which every input has a value. A bar where one is
 * unknown has no value of its own, and the window reaches back past it, so a gap in one series
 * (gold's daily pause, an indicator warming up) does not empty every window that spans it.
 */
function matched(inputs: SeriesOutput[], size: number, n: number, f: (...ws: Float64Array[]) => number): Float64Array {
  const {at, packed} = pack(inputs, n);
  const values = new Float64Array(at.length).fill(NaN);
  for (let k = size - 1; k < at.length; k++) values[k] = f(...packed.map(p => p.subarray(k - size + 1, k + 1)));
  return unpack(values, at, n);
}

/** Rounds half away from zero, on the decimal value as written, so round(1.005, 2) is 1.01 and not 1.00. */
function roundTo(v: number, decimals: number): number {
  if (!Number.isFinite(v)) return v;
  const text = String(Math.abs(v));
  // Shifting the decimal point in the text avoids binary error; a number already in exponent form is shifted arithmetically.
  const shifted = text.includes('e') ? Math.abs(v) * 10 ** decimals : Number(`${text}e${decimals}`);
  const whole = Math.round(shifted);
  return Math.sign(v) * (text.includes('e') ? whole / 10 ** decimals : Number(`${whole}e${-decimals}`));
}

/** The longest window distCorrel takes: its cost on each bar grows with the square of the window. */
const DISTANCE_MAX = 1000;

/**
 * The steps a function takes when each bar costs `each` of them for every value in its window.
 * The weights are what the gold minute sample measured from a fresh start, rounded up: 3 for a
 * window read twice, 7 for partialCorrel's three pairs, 12 for the pair counts kendall carries.
 */
const perValue =
  (each: number) =>
  ([p]: number[], bars: number) =>
    each * p! * bars;

/** A measure of two series over a rolling window: name(a, b, period). */
function correlation(usage: string, measure: (a: Float64Array, b: Float64Array) => number, max = 100000, work = perValue(3)): FunctionSpec {
  return {min: 3, max: 3, usage, whole: {2: {default: 2, min: 2, max, what: 'period'}}, work, run: ([a, b], [p], n) => ({values: matched([a!, b!], p!, n, measure)})};
}

/**
 * A measure of two series on weights that halve every so many bars back: name(a, b, halfLife).
 * It weighs the bars on which both have a value, in one pass whatever the half-life, so it
 * takes none of the work allowance.
 */
function weighted(usage: string, which: 'covariance' | 'correlation'): FunctionSpec {
  return {
    min: 3,
    max: 3,
    usage,
    whole: {2: {default: 2, min: 1, max: 100000, what: 'half-life'}},
    run: ([a, b], [halfLife], n) => {
      const {at, packed} = pack([a!, b!], n);
      return {values: unpack(exponentialMoments(packed[0]!, packed[1]!, halfLife!)[which], at, n)};
    },
  };
}
const math1 = (f: (x: number) => number): FunctionSpec => ({min: 1, max: 1, usage: 'f(x)', run: ([x], _, n) => ({values: each([x!], n, f)})});
const PERIOD = {default: 1, min: 1, max: 100000, what: 'period'};

/** The built-in functions, by lower-case name. */
export const FUNCTIONS: Record<string, FunctionSpec> = {
  abs: {...math1(Math.abs), usage: 'abs(x)', keepsScale: false},
  sign: {...math1(Math.sign), usage: 'sign(x): 1, 0 or -1'},
  sqrt: {...math1(x => (x < 0 ? NaN : Math.sqrt(x))), usage: 'sqrt(x)'},
  exp: {...math1(Math.exp), usage: 'exp(x)'},
  log: {...math1(x => (x > 0 ? Math.log(x) : NaN)), usage: 'log(x), the natural logarithm'},
  log10: {...math1(x => (x > 0 ? Math.log10(x) : NaN)), usage: 'log10(x)'},
  floor: {...math1(Math.floor), usage: 'floor(x)', keepsScale: true},
  ceil: {...math1(Math.ceil), usage: 'ceil(x)', keepsScale: true},
  round: {
    min: 1,
    max: 2,
    usage: 'round(x) or round(x, decimals)',
    whole: {1: {default: 0, min: -10, max: 15, what: 'number of decimals'}},
    keepsScale: true,
    // Halves round away from zero, on the decimal value as written: round(1.005, 2) is 1.01.
    run: ([x], [d], n) => ({values: each([x!], n, v => roundTo(v, d!))}),
  },
  pow: {min: 2, max: 2, usage: 'pow(x, y), the same as x ^ y', run: ([x, y], _, n) => ({values: each([x!, y!], n, (a, b) => a ** b)})},
  mod: {min: 2, max: 2, usage: 'mod(x, y), the remainder of x / y, the same as x % y', run: ([x, y], _, n) => ({values: each([x!, y!], n, (a, b) => (b === 0 ? NaN : a % b))})},
  min: {min: 2, max: Infinity, usage: 'min(a, b, ...)', keepsScale: true, run: (xs, _, n) => ({values: each(xs, n, Math.min)})},
  max: {min: 2, max: Infinity, usage: 'max(a, b, ...)', keepsScale: true, run: (xs, _, n) => ({values: each(xs, n, Math.max)})},
  avg: {min: 1, max: Infinity, usage: 'avg(a, b, ...), the mean of its inputs on each bar', keepsScale: true, run: (xs, _, n) => ({values: each(xs, n, (...v) => v.reduce((s, x) => s + x, 0) / v.length)})},
  clamp: {min: 3, max: 3, usage: 'clamp(x, low, high)', keepsScale: true, run: ([x, lo, hi], _, n) => ({values: each([x!, lo!, hi!], n, (v, a, b) => Math.min(Math.max(v, a), b))})},
  if: {
    min: 3,
    max: 3,
    usage: 'if(condition, then, else)',
    keepsScale: true,
    scaleFrom: [1, 2],
    run: ([c, a, b], _, n) => ({values: each([c!, a!, b!], n, (k, x, y) => (Number.isNaN(k) ? NaN : k !== 0 ? x : y)), kind: a!.kind === b!.kind ? a!.kind : 'number'}),
  },
  nz: {
    min: 1,
    max: 2,
    usage: 'nz(x) or nz(x, value): x, or the value (0 by default) where x is unknown',
    keepsScale: true,
    run: ([x, v], _, n) => ({values: each(v ? [x!, v] : [x!], n, (a, b = 0) => (Number.isNaN(a) ? b : a)), kind: x!.kind}),
  },
  // Both carry their total from bar to bar, so a long period costs no more than a short one.
  sum: {min: 2, max: 2, usage: 'sum(x, period)', whole: {1: PERIOD}, run: ([x], [p]) => ({values: rollingSum(x!.values, p!)})},
  count: {
    min: 2,
    max: 2,
    usage: 'count(condition, period): on how many of the last bars it was true',
    whole: {1: PERIOD},
    run: ([x], [p]) => ({values: rollingSum(map1(x!.values, v => (Number.isNaN(v) ? NaN : v !== 0 ? 1 : 0)), p!)}),
  },
  barssince: {
    min: 1,
    max: 1,
    usage: 'barsSince(condition): 0 on a bar where it is true, empty before it first is',
    run: ([x], _, n) => {
      const out = new Float64Array(n).fill(NaN);
      let last = -1;
      for (let i = 0; i < n; i++) {
        const v = x!.values[i]!;
        if (!Number.isNaN(v) && v !== 0) last = i;
        if (last >= 0) out[i] = i - last;
      }
      return {values: out};
    },
  },
  change: {
    min: 1,
    max: 2,
    usage: 'change(x) or change(x, bars): x minus x that many bars back (1 by default)',
    whole: {1: PERIOD},
    run: ([x], [p], n) => ({values: Float64Array.from({length: n}, (_, i) => (i >= p! ? x!.values[i]! - x!.values[i - p!]! : NaN))}),
  },
  pctchange: {
    min: 1,
    max: 2,
    usage: 'pctChange(x) or pctChange(x, bars): the percentage change from that many bars back (1 by default)',
    whole: {1: PERIOD},
    run: ([x], [p], n) => ({values: Float64Array.from({length: n}, (_, i) => (i >= p! && x!.values[i - p!] !== 0 ? 100 * (x!.values[i]! / x!.values[i - p!]! - 1) : NaN))}),
  },
  // How series move together, over the last bars on which every input has a value; see stats/correlation.ts for each measure.
  correl: correlation('correl(a, b, period): the Pearson correlation of a and b over the period', pearson),
  // It sorts both windows on every bar.
  spearman: correlation('spearman(a, b, period): the rank correlation of a and b over the period', spearman, 100000, ([p], bars) => 30 * p! * Math.log2(p!) * bars),
  // It sorts both windows on every bar too, as plain numbers.
  quadrant: correlation('quadrant(a, b, period): the quadrant correlation of a and b over the period, the share of bars on the same side of both medians less the share on opposite sides', quadrantCorrelation, 100000, ([p], bars) => 8 * p! * Math.log2(p!) * bars),
  // It sorts the bars of each window by a, and finds the rank of each b among the sorted b.
  xicorrel: correlation('xiCorrel(a, b, period): the xi coefficient over the period, how far b is some function of a, straight or not', xiCorrelation, 100000, ([p], bars) => 30 * p! * Math.log2(p!) * bars),
  kendall: {
    min: 3,
    max: 3,
    usage: "kendall(a, b, period): Kendall's tau-b of a and b over the period",
    whole: {2: {...PERIOD, min: 2}},
    work: perValue(12),
    run: ([a, b], [p], n) => {
      const {at, packed} = pack([a!, b!], n);
      return {values: unpack(rollingKendall(packed[0]!, packed[1]!, p!), at, n)};
    },
  },
  // Every pair of values in the window, on every bar.
  distcorrel: correlation('distCorrel(a, b, period): the distance correlation of a and b over the period, from 0 to 1', distanceCorrelation, DISTANCE_MAX, ([p], bars) => 3 * p! * p! * bars),
  partialcorrel: {
    min: 4,
    max: 4,
    usage: 'partialCorrel(a, b, c, period): the correlation of a and b over the period with c held fixed',
    whole: {3: {...PERIOD, min: 3}},
    work: perValue(7),
    run: ([a, b, c], [p], n) => ({values: matched([a!, b!, c!], p!, n, partialCorrelation)}),
  },
  autocorrel: {
    min: 2,
    max: 3,
    usage: 'autoCorrel(x, period) or autoCorrel(x, period, lag): x against itself lag bars back (1 by default), over the period',
    whole: {1: {...PERIOD, min: 2}, 2: {default: 1, min: 1, max: 100000, what: 'lag'}},
    check: ([p, lag]) => (lag! < p! ? undefined : 'the lag must be shorter than the period'),
    work: perValue(3),
    run: ([x], [p, lag], n) => ({values: matched([x!], p!, n, w => autocorrelation(w, lag!))}),
  },
  partialautocorrel: {
    min: 2,
    max: 3,
    usage: 'partialAutoCorrel(x, period) or partialAutoCorrel(x, period, lag): x against itself lag bars back (1 by default) over the period, with what the shorter lags explain taken out',
    whole: {1: {...PERIOD, min: 2}, 2: {default: 1, min: 1, max: 100000, what: 'lag'}},
    check: ([p, lag]) => (lag! < p! ? undefined : 'the lag must be shorter than the period'),
    // It reads the window once for each lag up to its own.
    work: ([p, lag], bars) => 3 * p! * lag! * bars,
    run: ([x], [p, lag], n) => ({values: matched([x!], p!, n, w => partialAutocorrelation(w, lag!))}),
  },
  trendcorrel: {
    min: 2,
    max: 2,
    usage: 'trendCorrel(x, period): the correlation of x with a straight rising line over the period',
    whole: {1: {...PERIOD, min: 2}},
    // More than twice the weight of the others like it: as the first thing a fresh program is asked for, a long one ran three times slower than it does later.
    work: perValue(7),
    run: ([x], [p], n) => ({values: matched([x!], p!, n, trendCorrelation)}),
  },
  rsquared: correlation('rsquared(a, b, period): the correlation of a and b squared, the share of the variance of a that a straight line on b explains', (a, b) => pearson(a, b) ** 2),
  covar: correlation('covar(a, b, period): the sample covariance of a and b over the period', covariance),
  // Every bar so far, each bar back for less; see exponentialMoments.
  ewcorrel: weighted('ewCorrel(a, b, halfLife): the correlation of a and b over every bar so far, on weights that halve every halfLife bars back', 'correlation'),
  ewcovar: weighted('ewCovar(a, b, halfLife): the covariance of a and b over every bar so far, on weights that halve every halfLife bars back', 'covariance'),
  concord: correlation('concord(a, b, period): the concordance correlation coefficient of a and b over the period, how close they lie to the line on which the two are equal', concordance),
  // The least squares line of a on b, a = alpha + beta * b, over the same windows; see stats/leastSquares.ts.
  beta: correlation('beta(a, b, period): the slope of the least squares line of a on b over the period, their covariance over the variance of b', lineSlope),
  alpha: correlation('alpha(a, b, period): the intercept of the least squares line of a on b over the period', lineIntercept),
  resid: correlation('resid(a, b, period): how far a is above its least squares line on b, on the last bar of the period', lastResidual),
  // It passes over the window once more than the others, for the residuals, and still measured under their weight: 2.7 to their 2.3.
  stderr: {...correlation('stdErr(a, b, period): the standard error of the least squares line of a on b over the period', standardError), whole: {2: {...PERIOD, min: 3}}},
  orthobeta: correlation('orthoBeta(a, b, period): the slope of the orthogonal (total least squares) line of a and b over the period', orthogonalSlope),
};

function barAt(b: SessionBars, i: number): BarInput {
  return {open: b.o[i]!, high: b.h[i]!, low: b.l[i]!, close: b.c[i]!, volume: b.v[i]!, day: b.d[i]!, time: b.t[i]!};
}

function shift(values: Float64Array, bars: number): Float64Array {
  const out = new Float64Array(values.length).fill(NaN);
  for (let i = bars; i < values.length; i++) out[i] = values[i - bars]!;
  return out;
}

function map1(values: Float64Array, f: (x: number) => number): Float64Array {
  return Float64Array.from(values, f);
}

/** Every instrument symbol an expression names, so a caller can load just those. */
export function instrumentsIn(text: string, known: Iterable<string>): string[] {
  const names = new Set<string>();
  const walk = (n: Node): void => {
    switch (n.type) {
      case 'name':
        names.add(n.name);
        break;
      case 'call':
        n.args.forEach(a => walk(a.value));
        break;
      case 'shift':
      case 'field':
      case 'unary':
        walk(n.of);
        break;
      case 'binary':
        walk(n.left);
        walk(n.right);
        break;
    }
  };
  walk(parse(text));
  return [...known].filter(s => names.has(s));
}
