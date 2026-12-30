# Indicators

What Latticine has, how an indicator is declared, how to keep the list current, and what is still
to come. Writing indicators into conditions and signals is in [expressions.md](expressions.md).

## What There Is

**168 indicators**, every one in the chart's picker, in frames and in expressions. Each is a
JSON file in `packages/ta/indicators/`, grouped as trend (47), momentum (52), volatility (27),
volume (15), price action (11), statistics (8) and session (8). 128 are the vendored library's
classes and 40 are our own. Every indicator the library has is here. Four of its classes have no
file of their own: `Period`, a rolling window helper that `highest` and `lowest` already cover;
`StochasticRSI` and `ElderRay`, which run inside our own `StochasticRSILines` and
`ElderRayLines` so that what each works out and keeps to itself can be shown, the %K and %D
lines of the one and the average of the other; and `IchimokuCloud`, which runs inside our own
`IchimokuLines` so that the cloud can be shown in full.

On a chart or in an expression, the indicators of one line may run for 5 seconds between them:
see [expressions.md](expressions.md#how-much-work-one-expression-may-ask-for).

**Our own**, in `packages/ta/src/own/`, sit beside the library on its base classes:

- `SessionVWAP`: volume-weighted average price, restarted at the start of each trading day in
  the chart's calendar. The Session VWAP in the picker is built on `AnchoredVWAP`, anchored to
  the session, so that it has that class's bands at two widths: `SESSION_VWAP(1, 2).upper2`.
  Each comes at a width of 0, which is no band, so `SESSION_VWAP()` is the line alone. This
  class stays as the plain line that a test holds the other to on every bar.
- `AnchoredVWAP`: volume-weighted average price from an anchor, with bands at two widths of the
  volume-weighted deviation of the typical price about it (a width of 0 for none), the first
  pair shaded between. The anchor is a date and time on the clock of the chart's exchange, from
  the first bar that opens at or after it; the start of each trading day, week or month in the
  chart's calendar, a week beginning on a Monday; or the bar of the highest high or lowest low
  of the last bars, this one included. An extreme is found from the bars so far and never from
  a later one, so the line begins again when a new one is made, and where two bars share it
  the earlier holds. Anchored to the session, which is how it comes, its line is the session
  VWAP. In an expression: `ANCHORED_VWAP(time, '2026-10-01 09:30')`, `ANCHORED_VWAP(week)`,
  `ANCHORED_VWAP(highest, bars = 50).upper2`.
- `Streak`: how many inputs in a row have risen (+) or fallen (-). Its reading is bullish once
  the streak reaches a set number of rises, and bearish once it reaches that many falls. It
  stacks on any series: `STREAK(14, SMA(20))` reads as "the average has risen for 14 bars".
- `Highest` and `Lowest`: the highest and lowest value over a period, behind `HH(n)` and `LL(n)`.
- Statistics (`Statistics.ts`), on any series: standard deviation and variance (sample or
  population), adjusted skewness, excess kurtosis, median, and percentile rank against the
  values before.
- Volatility estimators (`Volatility.ts`), per bar and not annualised, like the library's
  Rogers-Satchell: close to close, Parkinson, Garman-Klass and Yang-Zhang; and the average range,
  which on daily bars (`AVERAGE_RANGE(14, D1)`) is the average daily range.
- Session (`Session.ts`), on the calendar's trading day: the open, high, low and close of the
  previous day, and of the previous trading week and month, a week beginning on a Monday; pivot
  points (classic, Fibonacci, Camarilla or Woodie) with the central pivot range, from the day
  before as they come and from the week or month before by their Period, as in `PIVOTS(classic,
  week)`; and the opening range, the high and low of the first bars of the day, with the
  distance of the close outside it (`OPENING_RANGE().distance`: above the high, below the low as
  a negative, 0 inside) in a pane of its own. With Minutes above 0 the range is the bars that
  open within that many minutes of the day's first, as in `OPENING_RANGE(2, 30)`. A class is not
  told how long a bar is, so that range is known from the first bar that opens at or after the
  end of the minutes, one bar later than the same bars counted as bars.
- `SessionProfile`: the volume profile of each trading day, which is where its volume lies by
  price. The range of the day so far is cut into Rows equal rows (24), and the volume of each
  bar is spread evenly over the bar's own range. The point of control is the middle of the row
  with the most volume. The value area grows from that row, one row at a time and the fuller
  side first, until it holds Value Area percent (70) of the day's volume, and its top and bottom
  are the other two levels. The three are those of the day so far, and move as it trades; with
  Session as `previous` they are those the day before ended on, held through the day. The rows
  are a share of the range and not a step of price, so nothing has to be set for the instrument.
  They are worked again at each new high or low of the day, and a level can move then with no
  trade near it. Of rows with the same volume the one nearer the middle of the range holds, then
  the lower, and of two sides with the same the area takes the upper. So on the first bar of a
  day, where every row has the same, the point of control is the row just under the middle and
  the area runs up from it to the high before it runs down. Volume is what the file counts,
  which for many instruments is ticks. A day is worked again from all of its bars at each new
  high or low: that is nothing on bars of a minute, about a second for a day of one-second bars,
  and several where such a day makes a new high or low on most of its bars. In an expression:
  `VOLUME_PROFILE()`, `VOLUME_PROFILE().vah`, `VOLUME_PROFILE(48, 68, previous).poc`.
- `RegressionChannel`: the least squares line through the last Period bars (100), read at the
  newest of them, with a channel of Width standard errors of that line (2) above and below it,
  shaded between. The standard error is the root of the sum of the squared distances of the bars
  from the line, over the period less two, as `stdErr` counts it. It is not the standard
  deviation of the closes, which is the wider of the two wherever the price trends. Each bar
  shows the end of the line fitted to the bars up to it, so the three are curves and not a ruler
  laid back over the last bars: a straight channel drawn back from the newest bar would show, at
  the bars before it, a line that was not known then. It runs the library's `LinearRegression`
  as it is, so its middle is `LINREG(100).intercept + LINREG(100).slope * 99`, the line one bar
  before the library's forecast, and a test holds it to that on every bar. It has no reading. In
  an expression: `LINREG_CHANNEL()`, `LINREG_CHANNEL(50, 1.5).upper`, `LINREG_CHANNEL(20, 2,
  high).lower`.
- `Hurst`: the Hurst exponent of the last Period changes in the log of the close (128), by the
  rescaled range, in a pane of its own with a line at 0.5. It is about a half for a series with
  no memory, above it where moves tend to carry on (persistence) and below it where they tend to
  turn back (reversion). It says how a series has moved and not which way, so it has no reading.
  The changes are taken whole, then as 2 blocks of half the length, then 4 of a quarter, and so
  on while a block has 8 at least; a length that does not divide is rounded down, and its blocks
  are counted back from the newest change. Each block has a rescaled range, which is the range
  of its running sum about its mean over its standard deviation, and the value is the slope of
  the log of the average rescaled range of a length on the log of that length. This is the plain
  estimate, with no correction for short windows, so a walk with no memory reads a little above
  the line: about 0.59 at a period of 32, 0.57 at 128 and 0.55 at 1024. Read it against that,
  and not against 0.5 to the digit. At a short period it can pass a little outside 0 and 1. The
  period is 32 to 1024. There is no value where the changes of a block are all the same, as
  where the price has not moved through the 8 bars of one, nor for a series that passes through
  nought. In an expression: `HURST()`, `HURST(256)`, `HURST(64, high)`.
- `KalmanTrend`: the local linear trend filter, which is a Kalman filter that follows a level
  and a slope that the level moves on by each bar. The level is drawn over the price and the
  slope in a pane of its own. A close is taken as the level with noise on it. On each bar the
  filter looks for the level at the one before moved on by the slope, and gives a share of how
  far the close is from that to the level and a share to the slope. The shares are its gains.
  They come from how unsure it is of each and not from the closes, so the same settings give the
  same gains on any instrument. The settings are Level Noise (0.01) and Slope Noise (0.001): the
  variance of the level's own move in a bar and of the slope's, each as a share of the variance
  of the noise on the close, which is taken as 1. More level noise keeps the level closer to the
  close, and more slope noise turns the slope sooner. Each is 0 to 100 and takes any fraction.
  As they come, the gains settle at 0.2373 of a surprise to the level and 0.0276 of it to the
  slope. It starts sure of the first close and of a slope of 0, so the first bars lean on that
  start: the gains grow from nothing, and are within one percent of where they settle from the
  25th bar. With Slope Noise at 0 the slope stays at 0 and the level is an average of the
  closes, and with both at 0 nothing moves from the first close. The reading is bullish with the
  slope above 0, bearish with it below, and neither at 0. In an expression: `KALMAN()`,
  `KALMAN().slope`, `KALMAN(0.1, 0.01, high)`.
- Patterns (`Patterns.ts`), each true or false: inside and outside bars, narrow range (NR4,
  NR7), doji, hammer, shooting star, bullish and bearish engulfing, and gaps up and down. They
  test the bars' shape only, not the trend before them.
- `HeikinAshi`: Heikin-Ashi candles as outputs beside the real bars, with a reading.
- `StochasticRSILines`: Stochastic RSI with its two smoothed lines, %K and %D. The library's
  class works the two out and returns the raw value alone, so this one runs it and gives all
  three. A bar on which the RSI has not moved over the period has no value; the library answers
  100 there, on a scale that runs from 0 to 1.
- `ElderRayLines`: the Elder Ray Index with the average its two powers are measured from, the
  exponential average of the close. The library's class keeps the average to itself, so this
  one runs it, and the same average beside it, and gives all three. The average is a price, so
  it is drawn over the bars while the two powers keep their pane.
- `NormalisedMACD`: MACD measured in average true ranges, so that it reads the same on any
  instrument: the fast average of the close less the slow one, over the ATR, times 100. Its
  signal is the exponential average of that line, and its histogram is the line less the signal.
  It runs the library's averages and its ATR as they are, and a test holds the top of the
  fraction to the library's MACD line and the bottom to its ATR on every bar. A bar on which the
  ATR is nought has no value, and its line is not in the signal. The Overbought and Oversold
  settings (150 and -150) are drawn as levels, with a true or false output for each side. The
  reading is the line against its signal, and neither on a bar where the two are the same, which
  is where the library's MACD reads bearish. In an expression: `MACD_NORM()`, `MACD_NORM(12, 26,
  9, 26).histogram`, `MACD_NORM(overbought = 100).overbought`.
- `ATRPercentile`: where the average true range stands against its own recent past. Of the last
  Lookback values of the ATR before this bar's, it is the percent that this bar's is above, from
  0 to 100, and there is no value until there are that many before it. A value the same as this
  bar's is not below it, so an ATR that has not moved reads 0; `PERCENTILE_RANK(100, ATR(14))`
  counts such a value as half. It runs the library's ATR as it is. The High and Low settings (80
  and 20) are drawn as levels, with a true or false output for each side. In an expression:
  `ATR_PERCENTILE()`, `ATR_PERCENTILE(14, 250)`, `ATR_PERCENTILE(14, 100, 90, 10).high`.
- `IchimokuLines`: the Ichimoku Cloud in full. The library's class gives its four lines as they
  are worked at each bar and leaves the rest to a chart, so this one runs it and adds the
  lagging span (the close), the cloud under each bar (`cloudA` and `cloudB`, the two spans of
  Displacement bars before) and a reading: the close above that cloud, below it, or inside it.
  The library's own reading was the conversion line against the base line. On a chart the two
  spans are drawn Displacement bars ahead of their bar, with the cloud shaded between them in
  two tones, and the lagging span as far behind. In the frame and in an expression nothing is
  moved: every value is at the bar that worked it, so none reads a later bar, and `cloudA` and
  `cloudB` are what a bar has under it. Displacement is counted in whole bars from the bar
  itself: at 26 a span is drawn 26 bars after its own. Where the bar itself is counted as the
  first, the same picture is a displacement of 25.
- `PerfectEquity`: the perfect equity curve, one unit long over every rise and short over every
  fall with no costs, and the position that takes it. The position is the one output allowed to
  look ahead, by one bar: its descriptor marks it `"lookAhead": 1`, the code that runs indicators
  places it on the bar before the one that gave it, and a test fails if any other output carries
  the mark. The look-ahead check passes its equity and fails its position on exactly the last
  closed bar, and a test holds it to that. See [expressions.md](expressions.md#correlation).

**Readings.** 105 indicators give a reading on every bar: bullish, bearish, sideways, or unknown
while warming up. A moving average, for example, reads bullish when it is higher than it was one
period ago. The others give none: mostly the volatility measures (ATR, true range, the
volatility estimators), ADX and its relatives, and the swing and zigzag detectors. A reading is
the `.reading` output, +1, -1, 0 or empty. It describes the series, not a trade.

**Outputs worked in the file.** A true or false output need not be the class's own: the file can
work it from an output the class gives, with `when` (below). The Choppiness Index has two,
beside its line: `choppy`, true while the index is above its Choppy setting (61.8), and
`trending`, true while it is below its Trending setting (38.2). The two settings are drawn as
levels across its pane, and `CHOP(14, 55, 45).choppy` reads the index against 55. The
volatility-normalised MACD has two the same way: `overbought`, true while its line is above its
Overbought setting (150), and `oversold`, true while it is below its Oversold setting (-150).
The ATR percentile has `high` and `low`, against its High and Low settings (80 and 20). The
Squeeze has `fired`, labelled Released: true on the first bar that is no longer squeezed after a
squeezed one, which is the bar the squeeze releases, and false on every other bar.

**Late confirmation.** Swing highs and lows, the higher-low trail, the sequential count and the
zigzag only give a value on the bar where a pivot or count is confirmed, which is some bars after
the pivot itself. The value sits on the bar where it became known, so they pass the look-ahead
check, and the chart draws them there.

**The first day.** The five indicators built on the trading day (previous day, pivots, opening
range, session VWAP and volume profile) give nothing for the first day of the bars they are
given. A file read from a date, or the last weeks of a long one, usually opens part-way through
a trading day, and nothing in the bars says so. So that day has no opening range, no session
VWAP and no volume profile, and it is not used as a previous day: the previous day's levels, the
pivots and the volume profile of the day before start on the third day. The previous week and
month, and pivots from either, leave out the first week or month they are given in the same way,
so their levels start in the third. From there on the values are the same wherever the reading
began, and a test holds them to that. The anchored VWAP gives nothing for the first trading day,
week or month it is given, whichever of those it is anchored to. Anchored to a moment or to an
extreme it reads only the bars it has, so it gives a value from the first bar it can.

## The Descriptor Files

Each indicator is one file, `packages/ta/indicators/<id>.json`, checked against
[`schemas/indicator.schema.json`](../schemas/indicator.schema.json) and by the tests. The app
checks a file with rules written by hand, and a test holds those rules and the schema together:
a field neither knows is refused wherever it sits, in a parameter and an output as well. Adding a
file adds the indicator everywhere; no code changes. The server reads the files when it starts,
so restart it to see a new or changed one.

A file that cannot be used stops the server as it starts, with a line that begins with the
file's name: text that is not JSON, a field that breaks a rule above, a class name that is not
an indicator, or a class that cannot be built from the file's defaults. Each file is built once
as it is read, so none of these waits for the first chart that asks for the indicator.

```json
{
  "$schema": "../../../schemas/indicator.schema.json",
  "id": "abands",
  "name": "Acceleration Bands",
  "group": "volatility",
  "class": "AccelerationBands",
  "pane": "price",
  "params": [
    {"key": "period", "label": "Period", "type": "integer", "default": 20, "min": 1, "max": 1000},
    {"key": "width", "label": "Width", "type": "number", "default": 4, "min": 0.1, "max": 50, "step": 0.1},
    {"key": "smoothing", "label": "Smoothing", "type": "choice", "default": "SMA", "options": ["ALMA", "EMA", "FRAMA", "HMA", "McGinleyDynamic", "RMA", "SMA", "SuperSmoother", "T3", "TRIMA", "VIDYA", "WMA", "WSMA", "ZLEMA"]}
  ],
  "construct": ["$period", "$width", {"$class": "$smoothing"}],
  "outputs": [
    {"key": "upper", "label": "Upper", "from": "upper"},
    {"key": "middle", "label": "Middle", "from": "middle"},
    {"key": "lower", "label": "Lower", "from": "lower"}
  ]
}
```

- `id`: lower case words joined by `-`. Expressions write it in any case with `_` for `-`.
- `name`, and each parameter's and output's `label`: in Title Case, as the picker and the
  settings box show them. Small words (a, an, and, as, at, by, for, in, of, on, or, the, to,
  vs) stay lower case unless they come first, last or after a colon; acronyms keep their
  capitals. A test fails on any that is not.
- `group`: trend, momentum, volatility, volume, price-action, statistics or session. The picker
  groups by it.
- `class`: an indicator class exported by the library or by `packages/ta/src/own/`.
- `pane`: `price` to draw over the bars, `separate` for a pane below.
- `description`: optional, a sentence saying what the indicator measures.
- `params`: `integer`, `number` (with `min`, `max`, `step`), `choice` (with `options`) or
  `time`. The range is what the class can run: a test builds every indicator with each setting
  at its lowest and at its highest, and fails if one throws or if a lowest value never gives a
  value. A `time` parameter is a date and time to the minute, written `2026-01-31 09:30` and
  read on the clock of the chart's exchange; its `default` is one, and it has no other field.
  The class is handed the instant it stands for, in UTC seconds, which is what the time of a bar
  is. Where the clocks go back and a time comes twice, it is the first of the two. A time the
  clocks go forward over is refused, as a date that does not exist is. The anchored VWAP has
  one, the moment it is anchored to.
- `rules`: optional, the orders two numeric parameters must keep, which their ranges cannot
  say. `{"less": ["short", "long"]}` is a short period below a long one;
  `{"atMost": ["oversold", "overbought"]}` is an oversold level no higher than an overbought
  one. The defaults must keep every rule. Settings that break one are refused before the class
  is built, in a sentence that names both: "Awesome Oscillator's short (40) must be below its
  long (34)".
- `construct`: the constructor's arguments. `"$period"` is a parameter's value, `{"$class": "$smoothing"}`
  the class a choice names, `{"$new": "EMA", "args": ["$fast"]}` a new instance (as
  `macd.json` builds its three averages); anything else is passed as written. Every option of
  a choice that names a class must be an indicator class, as must the name after `$new`.
- `outputs`: what it writes. `from` is the result's field when the result is an object; `style`
  can be `histogram`; `kind` is `number` (the default), `bool` for true or false, or `signal`
  for a position (1 long, -1 short, 0 flat); `"lookAhead": 1` marks the one output allowed to
  read the next bar. The `reading` output is added by itself when the class gives one. `when` is
  for a true or false output the class does not give, worked from one it does: `{"above":
  ["value", "$choppy"]}` is true where the output `value` is above the numeric parameter
  `choppy` and false at it and under it, `{"below": ["value", "$trending"]}` is true where it is
  below, and `{"falls": "isSqueezed"}` is true on the first bar a true or false output is false
  after it was true. Such an output says `"kind": "bool"` and has no `from`. The output it names
  is one read from the class, and it has no value where that one has none; a fall has none on
  the first bar its output has a value either, since what came before is not known. `"pane":
  "separate"` is for a line of an indicator over the price that is not itself a price, such as
  the slope in `linreg.json` or the breakout distance in `opening-range.json`: the chart draws
  it in a pane of its own below, and the price scale is left to the prices. `"pane": "price"` is
  the other way, for a line of an indicator with a pane of its own that is a price, such as the
  average in `elder-ray.json`: the chart draws it over the bars, and the rest stays in the pane.
  Neither is ever the first output, which is the one read when an expression names no field. A
  test runs every indicator and fails on a line over the price that leaves the price scale.
  `"ahead": 26` is for a line drawn that many bars ahead of the bar that holds each value, and
  `"behind"` for one drawn behind it: a whole number of bars from 1 to 1000, or `"$key"` for the
  value of a whole-number parameter, so that the line follows the setting. An output says one or
  the other, and only a line can. Only where the line is drawn changes: each value stays at its
  own bar in what the indicator gives, so nothing reads a later bar and an expression reads each
  value where it was worked. The chart keeps as many empty places after its last bar as its
  furthest line ahead, with no bar and no time there, and its legend reads what is drawn under
  the pointer. The distance is counted in bars of the chart, also where the indicator was picked
  to read a longer timeframe. As with levels and shading, this is for an indicator picked from
  the list: a typed expression has its lines at their own bars. The Ichimoku Cloud draws its two
  spans ahead and its lagging span behind, each by its Displacement. `"hidden": true` keeps an
  output off the chart: it is worked as the others are, and is in the frame and in expressions,
  for a column the chart already shows another way, as the cloud under a bar is the two spans
  drawn ahead of theirs. A hidden output is not drawn ahead or behind, and no fill lies along
  it. A typed expression draws every line it gives, a hidden one too.
- `levels`: optional, the lines drawn across the indicator's pane to read its values against,
  only for an indicator with a pane of its own. Each has a `value` and may have a `label`, which
  is written beside the line: `{"value": "$overbought", "label": "Overbought"}` is at the value
  of that numeric parameter, so the line follows the setting, and `{"value": 70, "label":
  "Overbought"}` is at a number. No threshold is made up: a level is one the class itself reads
  against as the file builds it, so that its reading changes there, or a setting that an output
  of the file is worked against with `when`. A test fails on any other but one, which it names.
  Today 28 indicators have levels: 24 at their overbought and oversold settings, which the class
  is built with, three at settings that outputs of the file are worked against, and one at a
  number. The three are the Choppiness Index at Choppy and Trending (61.8 and 38.2), the
  volatility-normalised MACD at Overbought and Oversold (150 and -150), and the ATR percentile
  at High and Low (80 and 20). The one at a number is the Hurst exponent at 0.5, which is what
  that measure is for a series with no memory. It is not a threshold: nothing is read against
  it, and the class gives no reading.
- `fills`: optional, the shading between two lines of the indicator: `{"between": ["upper",
  "lower"]}` names the keys of two outputs. Both are numbers and both are drawn in the same
  pane, over the price or below it. The shading runs from the first down to the second, in the
  colour of the first and faint, so the higher line comes first: where the first is under the
  second nothing is shaded, and a test fails on a file whose first line is ever the lower one,
  unless the fill has tones. `"tones": ["up", "down"]` is for two lines that cross: the shading
  is then drawn both ways round, in the chart's colour for up where the first line is over the
  second and in its colour for down where it is under, and either line may be the higher.
  `["down", "up"]` is the other way. Today eight have a fill: `abands`, `bbands`, `donchian`,
  `keltner` and `linreg-channel` between their bands, `anchored-vwap` and `session-vwap` between
  the first of their two pairs, and `volume-profile` between the two ends of its value area.
  `ichimoku` has one in two tones, between its two spans as they are drawn.

## Keeping It Current

`scripts/vendor-trading-signals.sh <version> <commit>` refreshes the library, and takes the
release only when its tag is at the commit given. The descriptor test then
lists every indicator class the library exports that has no descriptor file and no entry in
`packages/ta/library-coverage.json`, and fails until each has one or the other. So a new release
cannot add an indicator that Latticine silently leaves out.

For every descriptor the tests check that the class exists, that every `$name` in `construct`
is a declared parameter and each default lies between its `min` and `max`, that no setting
changes nothing (each is moved through its range and must change an output or the reading),
that every declared output has values on a 600-bar series, that true or false outputs are 0 or
1 and readings are +1, -1 or 0, and that no numeric field of the result is left undeclared.

## Adding Your Own Class

1. Extend one of the library's base classes in `packages/ta/src/own/`, and export it from
   `own/index.ts`. Use `TrendIndicatorSeries` (one number per bar) or `TrendIndicator` (several
   outputs) when the indicator has a reading, and `IndicatorSeries` when it has none. Keep mutable
   values in `this.state` and call `this.trackState(replace)` first in `update`, so `replace()`
   works.
2. Run the library's contract test on it (`testIndicatorContract`, as
   `packages/ta/test/streak.test.ts` does). It checks the warm-up and that `replace()` restores
   state exactly.
3. Add its descriptor file.
4. Add it to the look-ahead check in `packages/research/test/lookahead.test.ts`.

A class that reads whole bars is given each bar with its open, high, low, close and volume, the
trading day it belongs to (`day`, as yyyymmdd, from the chart's calendar) and the instant it
opened (`time`, in UTC seconds). `SessionVWAP` reads the day, to start again with each one. A
class with a `time` parameter is handed an instant of the same kind, to set beside each bar's.

Many indicators need no class at all: an expression is enough. `HH(20) - LL(20)` is a range,
`(close - LL(14)) / (HH(14) - LL(14))` a raw stochastic.

## Signals

Signal sources are expressions (`packages/research/src/signal/signal.ts`); the position rules
are types only so far.

1. A source is an expression that gives a signal, such as
   `signal(long = crossesAbove(close, SMA(50)), short = crossesBelow(close, SMA(50)))`, or a
   reading, such as `RSI(14).reading`.
2. Each source's value is a vote for the position after the bar closes: `long`, `short`, `flat`
   or `hold`. For a reading, bullish votes long, bearish short and sideways flat unless the
   source maps them differently.
3. Position rules count the votes: "at least 75% vote long", "all agree", "flat if these two
   vote short". Every counted source is in the total, including those voting hold. Rules are
   checked in order and the first that holds sets the position.
4. Exit rules are optional. When given they are checked first while a position is open, so a
   position can be left on different terms from the ones it was entered on.

A vote that must have lasted several bars is written into the source with bars back
(`x and x[1] and x[2]`), so the rules need no setting for it.

Still to build: the evaluator for the rules, and their place in the simulator.

## Still Missing

### Bar Transforms

Heikin-Ashi candles in place of the bars (they are built as outputs beside them), Renko, range bars, kagi, three-line break, and point and figure replace the
bars themselves. They need a step in the data pipeline ahead of the indicators, and the
simulator must still fill on real prices.

### Indicators No Library Here Has Yet

**Session and calendar** (Latticine's calendars make these straightforward):

- Today's range as a share of the average daily range.
- Time of day and day of week profiles as lines on a chart: average return, range and volume
  by slot. The Seasonality window gives them as a grid.
- The VWAP of the previous day.
- Volume profile over a range that is not a session, its high and low volume nodes, and the
  profile drawn as a histogram at the side of the chart. The point of control and the value area
  of each session are built.
- Market profile (time price opportunity) letters and the profile's value area.
- Overnight and day session ranges, and the gap between one session's close and the next open.

**Rolling statistics:**

- Quantiles (the median and percentile rank are built).
- The spread's z-score as one indicator; cointegration test statistics. (Pearson, concordance,
  Spearman, Kendall, quadrant, xi, distance, partial, auto and trend correlation, partial
  autocorrelation, R², covariance, exponentially weighted correlation and covariance, and the
  least squares line of one series on another with its slope, intercept, residual and standard
  error, are built, as expression functions.)
- Rolling Sharpe, Sortino, Calmar and Omega ratios; rolling maximum drawdown and time under water.
- Volatility of volatility.
- Fractal dimension, variance ratio and sample entropy; and a Hurst exponent corrected for short
  windows. The plain one, by the rescaled range, is built.
- Linear regression R² and standard error as outputs of their own. The forecast, slope and
  intercept are there, and so is the channel of standard errors about the line.

**Cycles and filters:**

- Hilbert transform dominant cycle period and phase, sine and lead sine, in-phase and
  quadrature, and trend-or-cycle mode (the library has the transform's trendline only).
- High-pass, band-pass, decycler and roofing filters; the autocorrelation periodogram;
  the even better sinewave; the cyber cycle.
- Fourier and wavelet dominant period.

**Price patterns:**

- Candlestick patterns, each as a true or false output: dragonfly, gravestone and
  long-legged doji, hanging man, inverted hammer, marubozu, spinning top, harami and harami cross, piercing line, dark cloud cover, tweezer top and bottom,
  morning and evening star (and doji star), three white soldiers, three black crows, three
  inside and outside up and down, abandoned baby, kicker, rising and falling three methods,
  tasuki gap, three-line strike, belt hold, counterattack, separating lines, stick sandwich,
  ladder bottom, unique three river, and the rest of the usual sixty or so.
- Bar patterns: widest range, pin bars, key reversal, two-bar reversal and gap fills.
- Swing structure: higher highs and higher lows counted, break of structure, the last swing
  high and low as levels, fair value gaps, equal highs and lows.
- Fractals (five-bar highs and lows) as levels.
- Support and resistance levels from swing clusters, and round numbers.

**Trend and momentum additions, each a few lines on what is there:**

- Midpoint of a series over a period (the mid-price of the highs and lows is the middle line
  of `DONCHIAN`); moving average envelope and its percentage bands.
- MACD with a choice of moving average type; the price oscillator's signal line as an output.
- Aroon oscillator (up minus down); the plus and minus directional indicators and directional
  movement as outputs of ADX.
- The trend intensity index; the inertia indicator.
- Moving average ribbon and the spread across it; the guppy multiple moving average.
- Elder impulse; the triple screen pieces.

**Volume and order flow, where the data has it:**

- Volume-weighted RSI and MACD, the volume oscillator by type, the volume zone oscillator.
- Tick or volume imbalance per bar, cumulative delta, and the up and down volume split (needs
  tick or bid and ask data, which the sample files do not have).
- Market facilitation in its four colour states as a reading.

**Relative and cross-instrument:**

- Relative strength against another instrument (ratio and its moving average), and its
  ranking across a set.
- The lag at which two instruments line up best, found over a range of lags (one lag is
  `correl(a, b[k], n)` today).
- Currency strength from a set of pairs.

**Risk and position sizing helpers** (measurements for research, not advice):

- ATR-based stop distance, and the chandelier and volatility stops in units of risk.
- Kelly fraction and optimal f from a trade list.

### Still to Wire

- **Multi-output readings.** An indicator with several outputs gives one reading; a reading per
  output (for example the upper band's) would need its own descriptor field.
- **Readings for the 63 without one.** For example ADX above a level, or ATR rising. An
  expression covers them today: `ADX(14) > 25`, `ATR(14) > ATR(14)[1]`.
- **Known values.** The registry tests check shapes and ranges, not values. The library's own
  known-value tests are not run here; our own classes have known-value tests.

## Names and Credits

Two names used in this project belong to others. Each is used only to say which method an
indicator follows. Latticine is not affiliated with, sponsored by or endorsed by their owners.

- **TTM Squeeze.** The Squeeze indicator follows the squeeze John Carter introduced in his book
  *Mastering the Trade* under the name TTM Squeeze. The class that computes it comes from the
  vendored library and keeps the name the library gives it, `TTMSqueeze`, which is the name in
  `packages/ta/indicators/squeeze.json`. The name TTM Squeeze belongs to its owner.
- **Market Profile.** The market profile planned on this page and in the roadmap (time price
  opportunity letters and the value area) is the method J. Peter Steidlmayer devised at the
  Chicago Board of Trade. Market Profile is a trademark of the Board of Trade of the City of
  Chicago, Inc. (CBOT), part of CME Group.
