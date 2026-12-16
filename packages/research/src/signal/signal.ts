/**
 * Signals and the position rules that combine them. Types only for now: nothing evaluates the
 * rules yet. Sources are expressions (`src/expr/`), which do evaluate.
 *
 * The idea, in three layers:
 * 1. A source is any expression that gives a vote or a reading on each bar: a `signal(...)`,
 *    or an indicator's reading such as `RSI(14).reading` (+1 bullish, -1 bearish, 0 sideways).
 * 2. Each source's value becomes a vote for the position after the bar closes.
 * 3. Position rules count the votes, such as "75% vote long", "all agree" or "flat if these two
 *    vote short", and the first rule that holds sets the position.
 *
 * A rule that needs a condition to have lasted several bars says so in its expression with
 * bars back, `x and x[1] and x[2]`, rather than through a setting here.
 *
 * Votes and positions are the outputs of rules under test, for research. They are not advice.
 */

/**
 * What a source says the position should be after this bar closes. `hold` keeps whatever the
 * position already is. Long and short are used rather than buy and sell because "sell" could
 * mean closing a long or opening a short.
 */
export type Vote = 'long' | 'short' | 'flat' | 'hold';

/** A vote that sets a position: every vote except `hold`. */
export type Position = Exclude<Vote, 'hold'>;

/** One expression read as votes. */
export interface SignalSource {
  /** The name position rules refer to it by. */
  id: string;
  /**
   * An expression giving a signal (1 long, -1 short, 0 flat, 2 hold) or a reading (+1, -1, 0),
   * such as `streak(14, SMA(20)).reading` or `signal(long = crossesAbove(close, SMA(50)))`.
   */
  expr: string;
  /**
   * For a reading, the vote each value casts. When left out, bullish votes long, bearish short
   * and sideways flat. An unknown value (still warming up) always votes `hold`.
   */
  votes?: {bullish: Vote; bearish: Vote; sideways: Vote};
}

/** Counts one vote among some of the sources, and sets the position when enough cast it. */
export interface PositionRule {
  /** The sources counted; every source when left out. */
  sources?: string[];
  /** The vote counted. */
  vote: Position;
  /**
   * The share of the counted sources that must cast it, above 0 and up to 1; 1 means all of
   * them. Every counted source is in the total, including those voting `hold`.
   */
  atLeast: number;
  /** The position the rule sets when it holds; the counted vote when left out. */
  then?: Position;
}

/**
 * The sources and the rules over them. Rules are checked in order and the first that holds sets
 * the position; when none holds, `otherwise` applies (`hold` keeps the position as it is).
 *
 * `exits`, when given, are checked first while a position is open, so a strategy can leave a
 * position on different terms from the ones it entered on. Without them the same rules apply
 * whether a position is open or not.
 */
export interface PositionSpec {
  sources: SignalSource[];
  rules: PositionRule[];
  exits?: PositionRule[];
  otherwise: Vote;
}
