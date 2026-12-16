/**
 * Signals and the position rules that combine them. Types only for now: nothing evaluates them yet.
 *
 * The idea, in three layers:
 * 1. An indicator gives a reading on every bar (`Reading` in the ta package: bullish, bearish,
 *    sideways or unknown), and can put it in a frame column as +1, -1, 0 or NaN.
 * 2. A signal source turns one such column into a vote for the position after the bar closes.
 * 3. Position rules count the votes, such as "75% vote long", "all agree" or "flat if these two
 *    vote short", and the first rule that holds sets the position.
 *
 * Votes and positions are the outputs of rules under test, for research. They are not advice.
 */

/**
 * What a source says the position should be after this bar closes. `hold` abstains and keeps
 * whatever the position already is. Long and short are used rather than buy and sell because
 * "sell" could mean closing a long or opening a short.
 */
export type Vote = 'long' | 'short' | 'flat' | 'hold';

/** A vote that sets a position: every vote except `hold`. */
export type Position = Exclude<Vote, 'hold'>;

/** One frame column read as votes. */
export interface SignalSource {
  /** The name position rules refer to it by. */
  id: string;
  /** A reading column: +1, -1, 0 or NaN, such as `ma-streak_20_14.reading`. */
  column: string;
  /**
   * The vote each reading casts. When left out, bullish votes long, bearish short and sideways
   * flat. An unknown reading always votes `hold`.
   */
  votes?: {bullish: Vote; bearish: Vote; sideways: Vote};
}

/** Counts one vote among some of the sources, and sets the position when enough cast it. */
export interface PositionRule {
  /** The sources counted; every source when left out. */
  sources?: string[];
  /** The vote counted. */
  vote: Position;
  /** The share of the counted sources that must cast it, above 0 and up to 1. 1 means all of them. */
  atLeast: number;
  /** The position the rule sets when it holds; the counted vote when left out. */
  then?: Position;
}

/**
 * The sources and the rules over them. Rules are checked in order and the first that holds sets
 * the position; when none holds, `otherwise` applies (`hold` keeps the position as it is).
 *
 * Not settled yet: whether a source voting `hold` counts toward the share, and whether a rule
 * may require a vote to persist for several bars.
 */
export interface PositionSpec {
  sources: SignalSource[];
  rules: PositionRule[];
  otherwise: Vote;
}
