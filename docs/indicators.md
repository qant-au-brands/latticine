# Indicators

What Latticine has, how to add your own, and what is still missing.

## What there is

**In the charts and frames** (the registry, `packages/ta/src/registry.ts`), 14 indicators:

- Over the price: simple, exponential and weighted moving averages, Bollinger bands,
  Keltner channels, Donchian channels, session VWAP.
- In panes: moving average streak, RSI, MACD, stochastic oscillator, ATR, CCI, ADX.

**In the vendored library**, 131 indicator classes: 51 momentum, 44 trend, 21 volatility and 15
volume. Any of them can be used from code today; only the 14 above have a registry entry.

**Readings.** 101 of the library's classes give a reading on every bar from `getSignal()`:
bullish, bearish, sideways, or unknown while warming up. A moving average, for example, reads
bullish when it is higher than it was one period ago. The other 30 give none: mostly the
volatility measures (ATR, true range, the volatility estimators), ADX and its relatives, and the
swing and zigzag detectors. A reading describes the series, not a trade.

**Our own**, in `packages/ta/src/own/`:

- `SessionVWAP`: volume-weighted average price, restarted at the start of each trading day in
  the chart's calendar.
- `Streak`: how many inputs in a row have risen (+) or fallen (-). Its reading is bullish once
  the streak reaches a set number of rises, and bearish once it reaches that many falls. Its
  input can be any series, so it stacks on another indicator. The registry's *moving average
  streak* (`ma-streak`) runs it on a simple moving average, which reads as "the average has
  risen for 14 bars". It writes the count (`ma-streak_20_14.streak`) and the reading as
  +1, -1, 0 or empty (`ma-streak_20_14.reading`).

## Adding your own

The library stays unchanged in `vendor/`, and our indicators sit beside it:

1. Extend one of the library's base classes in `packages/ta/src/own/`. Use
   `TrendIndicatorSeries` (one number per bar) or `TrendIndicator` (several outputs) when the
   indicator has a reading, and `IndicatorSeries` when it has none. Keep mutable values in
   `this.state` and call `this.trackState(replace)` first in `update`, so `replace()` works.
2. Run the library's own contract test on it (`testIndicatorContract`, as
   `packages/ta/test/streak.test.ts` does). It checks the warm-up and that `replace()` restores
   state exactly.
3. Add a registry entry to show it in the charts and make it a frame column.
4. Add it to the look-ahead check in `packages/research/test/lookahead.test.ts`.

## Signals (planned)

Signals are planned in three layers. Only the types exist so far, in
`packages/research/src/signal/signal.ts`:

1. An indicator gives a reading on each bar, and can put it in a column as +1, -1, 0 or empty.
2. A *signal source* turns one reading column into a vote for the position after the bar
   closes: `long`, `short`, `flat` or `hold` (abstain). By default bullish votes long, bearish
   short and sideways flat; a source can map them differently, for example to read a stretched
   value the other way round.
3. *Position rules* count the votes, for example "at least 75% vote long", "all agree", or
   "flat if these two vote short". They are checked in order, and the first that holds sets
   the position.

Votes and positions are outputs of rules under test, for research. They are not advice.

## Gaps

### In how indicators fit together

1. **Most of the library is unreachable from the charts.** The registry has 14 entries for
   131 classes. Add the rest, grouped by kind, with their parameters and outputs declared.
2. **Every registry indicator reads the close.** Add a source choice: open, high, low,
   (high + low) / 2, (high + low + close) / 3, (open + high + low + close) / 4, or another
   indicator's output.
3. **Stacking is written by hand for each pair.** `ma-streak` joins one moving average to one
   streak in code. Any indicator should be able to take another's output as its input, in the
   registry, in frames and in the chart's indicator dialog, with the name saying what is
   stacked on what.
4. **Parameters can only be numbers.** Some need a choice: a moving average type, a source, an
   anchor (the session start, a chosen bar).
5. **Only one indicator puts its reading in a column.** Write a `.reading` output for each of
   the 101 classes that have one. Define readings for the 30 that have none, for example ADX
   above a level, or ATR rising. Some readings worth having are not any one indicator's, such
   as price above or below a moving average.
6. **The signal layer is types only.** It still needs the evaluator, the position manager and
   its place in the simulator. Open questions:
   - Does a source voting `hold` count toward a rule's share?
   - May a rule ask for a vote to persist for several bars?
   - Should entries and exits have separate rules?
   - Is there a waiting period after a position changes?
7. **Some indicators confirm late.** Swing highs and lows confirm a pivot `lookback` bars after
   it, and the zigzag marks an extreme only once price has turned from it by the set percentage. In a frame the
   value sits on the bar where it became known, which is right. Before these are exposed, they
   need to pass the look-ahead check, and the chart must not draw a pivot on its own bar as if
   it had been known then.
8. **Bar transforms are not indicators.** Heikin-Ashi candles, Renko, range bars and point and
   figure replace the bars themselves. They need a step in the data pipeline ahead of the
   indicators, and the simulator must still fill on real prices.
9. **The registry tests only check shapes.** The library's own known-value tests are not run
   here. Either run them, or give each exposed indicator a known-value test.

### Indicators neither the library nor Latticine has

From the session and the calendar, which Latticine's calendars make straightforward:

- Pivot points (classic, Fibonacci, Camarilla, Woodie) and the central pivot range, from the
  previous trading day.
- Previous day and week high, low and close.
- Opening range and initial balance: the high and low of the first minutes of the trading day.
- Average daily range.
- Anchored VWAP (from a chosen bar or session event), and deviation bands around a VWAP.
- Volume profile per session: the point of control and the value area.

Rolling statistics:

- Standard deviation, variance, skew, kurtosis, median and percentile rank.
- Correlation and beta against the reference instrument, and the ratio or spread between them.
- Rolling Sharpe and Sortino ratios, and rolling maximum drawdown.
- Volatility estimators: close-to-close, Parkinson, Garman-Klass and Yang-Zhang
  (Rogers-Satchell is in the library).
- Hurst exponent, variance ratio and autocorrelation.

Cycles and filters:

- Hilbert transform dominant cycle period and phase, sine wave, and trend-or-cycle mode. The
  library has the transform and its trendline only.
- High-pass, band-pass and roofing filters.

Price patterns:

- Candlestick patterns: doji, engulfing, hammer, harami, stars and the rest (about 60 in
  common use).
- Inside and outside bars, and gaps.

Small additions, each a few lines on what is there:

- Midpoint and mid-price over a period, and a moving average envelope.
- MACD with a choice of moving average type, and a volatility-normalised MACD.
- Aroon oscillator (up minus down), and the plus and minus directional lines from DX as outputs.
- KDJ, and the correlation trend indicator.
