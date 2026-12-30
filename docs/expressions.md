# Expressions

An expression gives one or more series on the chart's bars: a number, a condition, or a signal.
Type one into the chart with **Add indicator → Expression…**. Signal sources use the same language,
and the strategy rules will too.

Every value is known when its bar closes, and not before. A value from a later bar cannot be
written.

## Series

| Write | Means |
|---|---|
| `open` `high` `low` `close` `volume` | The bar's prices and volume. `O` `H` `L` `C` `V` are short forms. |
| `hl2` `hlc3` (or `typical`) `ohlc4` | (high + low) / 2, (high + low + close) / 3, (open + high + low + close) / 4 |
| `x[n]` | `x` as it was `n` bars back. `x[0]` and `x` are the same bar. Works on anything: `H[1]`, `SMA(20)[3]`, `(close - open)[1]`. |
| `XAUUSD.close`, `XAUUSD.high` ... | Another instrument's bar, lined up as of each bar's close. A value older than one of its bars is left empty rather than carried. |
| `H4.close`, `D1.high` ... | A longer timeframe of the same instrument. A value reaches a shorter bar only once its own bar has closed. |
| `session.minute`, `session.weekday` ... | Session and calendar features (see the README's research columns). |
| `'name'` | A column by its full name, in quotes, for a name the other forms cannot write. |
| `12`, `0.5` | A constant. |

## Indicators

`NAME(parameters, input)`. The name is the indicator's id, in any case, with `_` for `-`:
`RSI`, `sma`, `PERCENT_B`. The chip on the chart shows the expression for any indicator picked
from the list. Its settings box shows the expression for the settings as they are being changed,
with a Copy button, to take the indicator as set up into an analysis or another expression.

- **Parameters** come first, in order, and may be left off from the end: `MACD(12, 26, 9)`,
  `MACD(12)`, `MACD()`. They can be named in any order: `MACD(slow = 30)`. A parameter is a
  constant; a choice parameter takes the choice's name, `ABANDS(smoothing = EMA)`. A parameter
  that is a date and time is written in quotes, to the minute, as in `ANCHORED_VWAP(time,
  '2026-10-01 09:30')`, and is read on the clock of the chart's exchange.
- **The input** comes after the parameters, or is named `input =`. With no parameters given, the
  input can come first: `ATR(XAUUSD)`.
  - An indicator that reads one series (most of the moving averages and oscillators) takes any
    series: `SMA(14, high)`, `SMA(14, HH(12))`, `RSI(14, XAUUSD.close - close)`. With no input
    it reads the close, or the volume for a volume indicator.
  - An indicator that reads the whole bar (ATR, stochastic, ADX ...) takes bars: this chart by
    default, another instrument `ATR(24, XAUUSD)`, or a longer timeframe `ATR(14, H4)`. It is
    computed on that instrument's or timeframe's own bars, then lined up.
- **Outputs.** An indicator with several outputs gives them all; pick one with a dot:
  `BBANDS(20, 2).upper`, `MACD().histogram`, `STOCH().stochK`. An indicator with a reading
  also has `.reading`.

**Price action.** `HH(n)` is the highest high over the last `n` bars, this one included, and
`LL(n)` the lowest low. `HH(12, H4)` reads the four-hour bars. Do not confuse these with `H[n]`,
the high of one bar `n` bars back. So `HH(12)[1] > LL(5)[2]` compares the highest high of the 12
bars before this one with the lowest low of the 5 bars ending two bars back.

## Operators and Functions

From loosest to tightest:

| Operators | Gives |
|---|---|
| `or` `\|\|` | true if either is |
| `and` `&&` | true if both are |
| `not` `!` | the opposite |
| `=` (or `==`) `<>` (or `!=`) `>` `>=` `<` `<=` | true or false |
| `+` `-` | a number |
| `*` `/` `%` | a number; `%` is the remainder, `H % 4` |
| `-x` | a number |
| `^` | a power, grouping to the right: `2 ^ 3 ^ 2` is 512, and `-2 ^ 2` is -4 |

Brackets group as usual. The name an expression is shown under on a chart keeps the brackets it
needs and no others, so it can be typed back in as it is: `(H - L) / 2` is shown as that, and
`(H - L) - 1` as `H - L - 1`. True is 1 and false is 0, so a condition can be summed or
multiplied. An unknown value (an indicator still warming up, a missing bar of another
instrument) makes a comparison unknown, except that `unknown and false` is false and `unknown or
true` is true. Dividing by zero, or taking a remainder by zero, is unknown.

Inside a call, `name = value` names an argument when the call has one of that name
(`MACD(slow = 30)`, `signal(long = ...)`), and is otherwise a comparison: `SMA(14, close = open)`
averages the bars where the close equals the open.

### Functions

Names are in any case. Each takes series unless it says a whole number, which is written out.

| Function | Gives |
|---|---|
| `crossesAbove(a, b)` | true on the bar where `a` goes from at or below `b` to above it |
| `crossesBelow(a, b)` | true on the bar where `a` goes from at or above `b` to below it |
| `signal(long = c1, short = c2, flat = c3)` | a signal. The conditions are read in the order long, short, flat, however they are written: the first that is true sets the vote, and when none is, the vote is hold. A condition that is unknown before any is true leaves the vote unknown. Any of the three may be left out. |
| `if(condition, then, else)` | `then` where the condition is true, `else` where it is false, unknown where it is unknown |
| `nz(x)`, `nz(x, value)` | `x`, or the value (0 by default) where `x` is unknown |
| `round(x)`, `round(x, decimals)` | rounded half away from zero, on the value as written: `round(1.005, 2)` is 1.01. Negative decimals round to tens, hundreds ... |
| `floor(x)` `ceil(x)` | down and up to a whole number |
| `abs(x)` `sign(x)` | the size of `x`, and 1, 0 or -1 |
| `sqrt(x)` `exp(x)` `log(x)` `log10(x)` | the square root, e to the power, the natural and the base-10 logarithm; unknown where not defined |
| `pow(x, y)` `mod(x, y)` | the same as `x ^ y` and `x % y` |
| `min(a, b, ...)` `max(a, b, ...)` `avg(a, b, ...)` | the least, greatest and mean of its inputs on each bar |
| `clamp(x, low, high)` | `x`, kept between the two |
| `sum(x, period)` | the sum of the last `period` values (a whole number) |
| `count(condition, period)` | on how many of the last `period` bars the condition was true |
| `barsSince(condition)` | bars since the condition was last true: 0 on a bar where it is, unknown before it first is |
| `change(x)`, `change(x, bars)` | `x` minus `x` that many bars back (1 by default) |
| `pctChange(x)`, `pctChange(x, bars)` | the change as a percentage of the earlier value |

A rolling function is unknown while it warms up, and whenever its window holds an unknown value.
The correlation measures below are the exception.
A result in the same units as its inputs (`round`, `min`, `if` ...) shares the price's scale
when its inputs do.

### Correlation

Each takes its series and a period, a whole number written out, and reads the last `period` bars
on which every series has a value. A bar where one is unknown gets no value of its own, and the
window reaches back past it: gold has no bar in its daily pause, and on an AUDUSD chart
`correl(close, XAUUSD.close, 200)` still has a value on every other bar. A flat window, with
nothing to measure, is unknown. Two measures are exceptions: the covariance is 0 when either
series is flat, and so is the concordance, which is unknown only when both are flat at one value.

| Function | Measures | Range |
|---|---|---|
| `correl(a, b, period)` | Pearson's correlation: how close the pairs lie to a straight line | -1 to 1 |
| `concord(a, b, period)` | the concordance correlation coefficient: how close the pairs lie to the line on which the two are equal, where Pearson's asks only for some straight line. It is Pearson's made smaller by any difference in level or in spread, so it is 1 only when the two series are the same. Its moments divide by `period`, as its definition has them. | -1 to 1 |
| `spearman(a, b, period)` | Spearman's rank correlation: Pearson's on the ranks, so any steady rise or fall together scores 1, straight or curved, and one outlier counts for less. Equal values share their average rank. | -1 to 1 |
| `quadrant(a, b, period)` | quadrant correlation: the share of bars on the same side of both medians, less the share on opposite sides. Only the side counts, so one wild value moves it no further than any other, and bending a series leaves it as it is. A bar at a median is on neither side, so with an odd period the most it can reach is `(period - 1) / period`. | -1 to 1 |
| `xiCorrel(a, b, period)` | the xi coefficient of 2021: how far `b` is some function of `a`, of any shape. The bars of the window are put in the order of `a`, and it measures how little the rank of `b` then moves from each to the next: near 0 when `b` has nothing to do with `a`, and towards 1 as `b` comes to depend on `a` alone, along a line, a curve or a wave. It is not symmetric: `xiCorrel(a, b, period)` asks whether `b` follows from `a`. | -1 to 1 |
| `kendall(a, b, period)` | Kendall's tau-b: of every pair of bars in the window, the share that move the same way in both, less the share that move opposite ways, with ties taken out | -1 to 1 |
| `distCorrel(a, b, period)` | distance correlation: 0 only when the two are independent, so it sees a link that is not a straight line, such as one series moving with the size of the other's moves, which Pearson's can score as 0. Its cost grows with the square of the period, which can be at most 1000. | 0 to 1 |
| `partialCorrel(a, b, c, period)` | the correlation of `a` and `b` with `c` held fixed: what is left of their link once each one's straight-line link to `c` is taken out | -1 to 1 |
| `autoCorrel(x, period)`, `autoCorrel(x, period, lag)` | `x` against itself `lag` bars back (1 by default), about the window's one mean, as time-series texts define it. The lag must be shorter than the period. | -1 to 1 |
| `partialAutoCorrel(x, period)`, `partialAutoCorrel(x, period, lag)` | the partial autocorrelation: `x` against itself `lag` bars back (1 by default) once what the shorter lags explain is taken out, so that a series which only follows its last value shows at lag 1 and nowhere else. It is worked from the same autocorrelations as `autoCorrel`, and at lag 1 it is `autoCorrel`. The lag must be shorter than the period. | -1 to 1 |
| `trendCorrel(x, period)` | Pearson's correlation of `x` with a straight rising line: 1 for a steady rise, -1 for a steady fall (the correlation trend indicator) | -1 to 1 |
| `rsquared(a, b, period)` | Pearson's correlation squared: the share of the variance of `a` that a straight line on `b` explains | 0 to 1 |
| `covar(a, b, period)` | the sample covariance, which divides by `period - 1` | any |
| `ewCorrel(a, b, halfLife)` | the correlation on weights that fade: each bar back counts for less, half as much every `halfLife` bars, and every bar so far counts for something | -1 to 1 |
| `ewCovar(a, b, halfLife)` | the covariance on the same weights, which divides by their sum | any |

Prices that both trend will correlate whether or not they are linked, so compare their changes:
`correl(pctChange(close), pctChange(XAUUSD.close), 50)`. A lag is the bar indexer on one side:
`correl(pctChange(close), pctChange(XAUUSD.close)[3], 50)` asks whether gold's move three bars
earlier lines up with this one.

`xiCorrel` reads differently from the others. It can fall below 0 by chance, the more so on a
short period, and it cannot reach 1: over `n` different values a `b` that only rises or only
falls with `a` scores `(n - 2) / (n + 1)`, which is 0.94 at a period of 50, so read it against
that. Equal values of `a` keep the order of their bars, so that a chart draws the same line
twice; where `a` has many equal values, as a series that moves in steps has, a `b` that moves
steadily from bar to bar scores higher for it. It suits prices and their changes better than
stepped series.

`ewCorrel` and `ewCovar` take a half-life where the others take a period, a whole number of
bars written out. They have no window: a bar never drops out, it only fades, so an odd bar does
not move the line once on its way in and again on its way out, as it moves a window's. The
weights are as old on average as those of a window of about three times the half-life. Neither
has a value before `halfLife` bars on which both series have one, and two at least, while the
first bars still carry most of the weight; a bar where one is unknown is passed over and counts
for nothing. The correlation is unknown while either series has yet to move.

**The perfect equity curve** (`PERFECT_EQUITY()`, in the indicator list) is a yardstick to
correlate against. Its `equity` is one unit held long over every bar that closes higher and
short over every bar that closes lower, with no costs or slippage, booked on the bar each move
happens. Its `position` is 1 on a bar the next bar closes above, -1 below, 0 level, and empty on
the last bar: it reads the next bar's close, the only value in Latticine that looks ahead, by one
bar. `correl(RSI(14), PERFECT_EQUITY().position, 200)` measures how well an indicator lines up
with the next bar's direction. It is for measuring only; a rule must never read it.

Latticine keeps track of it. Whatever is worked out from the position carries a mark: a
comparison, a function or an indicator on it, the value a bar back (`PERFECT_EQUITY().position[1]`),
and a frame column built from it at any timeframe. On a chart the legend says "looks ahead"
beside every such line, and an [event study](event-study.md) refuses such a condition, naming the
value and its place in the text. The equity of the curve carries no mark: it is booked on the bar
each move happens.

### Least Squares

The straight line that gives `a` best from `b`, `a = alpha + beta * b`: the one that leaves the
smallest sum of squared distances, measured in `a`. It is fitted again on every bar, over the
same windows as the correlations, gaps and all.

| Function | Gives |
|---|---|
| `beta(a, b, period)` | the slope: how far `a` moves for each unit `b` moves, their covariance over the variance of `b` |
| `alpha(a, b, period)` | the intercept: where the line puts `a` when `b` is 0, the mean of `a` less `beta` times the mean of `b` |
| `resid(a, b, period)` | the residual of the last bar: how far `a` is above the line there, in the units of `a` |
| `stdErr(a, b, period)` | the standard error of the line: the root of the sum of the squared residuals over `period - 2`. The period is 3 at least. |
| `orthoBeta(a, b, period)` | the slope of the orthogonal line, also called total least squares: the one that leaves the smallest sum of squared distances at right angles to itself, so that neither series is the one explained |

With `b` flat there is no line, and the first four are unknown. With `a` flat the line is level:
`beta`, `resid` and `stdErr` are 0 and `alpha` is the value `a` holds. On every bar `alpha +
beta * b + resid` is `a` again, and `resid(a, b, 100) / stdErr(a, b, 100)` is the last bar's
distance from the line in standard errors. The line is not the same turned round: `beta(a, b,
period)` times `beta(b, a, period)` is the correlation squared, and 1 only where the points lie
on one line. The line of a series on the number of its bar, which is the line through time, is
the indicator `LINREG`, and `LINREG_CHANNEL(100, 2)` is that line with a channel of 2 of its
standard errors about it.

The orthogonal line is the same turned round: `orthoBeta(b, a, period)` is one over
`orthoBeta(a, b, period)`, and it lies between the two least squares slopes, steeper than that
of `a` on `b`. A distance at right angles mixes the units of the two series, so the slope
changes with them: use it on like units, such as two logs or two percentage changes. It is
unknown where the line stands upright, which is where `b` is flat, or the two are unrelated
and `a` is the wider; and where both are flat.

A condition that must have held for several bars says so with bars back:
`close > SMA(50) and close[1] > SMA(50)[1] and close[2] > SMA(50)[2]`.

An expression may nest 100 levels deep (a bracket, a call, a sign, `not` or a power inside
another) and may chain 500 operations, one inside the next, as `a + b + c` does for each `+`.
Past either it is refused with a message that names the limit and the place. Both are far
beyond anything typed by hand; they are there so that a generated expression fails with a
reason.

### How Much Work One Expression May Ask For

Everything is worked out by the one program that also serves the page, so a line that took
minutes would hold every open tab for as long. Two limits keep one expression to a few seconds.

**The correlation and least squares functions are counted before they start.** Each reads its
whole window again on every bar, so its work is the bars times the period, and times the period
again for `distCorrel`. The count is weighted so that a thousand million steps is about a second
on a recent desktop machine, and the functions of one expression may take 5,000 million between
them. An expression that asks for more is refused at once, at the function that goes past, with
a message that gives the count and the longest period that would fit. On three months of minute
bars (about 90,000) `distCorrel(close, volume, 1000)` is refused and a period of 136 fits. The
longest periods there are about 18,600 for `correl`, `concord`, `rsquared`, `covar`,
`autoCorrel` and the five under Least Squares, 8,000 for `partialCorrel` and `trendCorrel`,
4,650 for `kendall`, 730 for `quadrant`, and 236 for `xiCorrel` and `spearman`, the last three
sorting every window. `partialAutoCorrel` reads its window once for every lag up to its own: its
longest period is about 18,600 at lag 1 and 3,700 at a lag of 5. Fewer bars leave room for
longer periods: a longer timeframe, or fewer dates. `sum`, `count`, `ewCorrel` and `ewCovar`
carry their sums from bar to bar and take none of it, whatever the period or half-life.

**The indicators are timed.** They have no count of steps, so the indicators of one expression
may run for 5 seconds between them, and the one running then is stopped with a message. Nearly
all finish in a small part of that. A few whose work grows with their period do not at their
longest periods on minute bars, and the Range Expansion Index slows with the square of the bars
at any period: half a second on 18,000 bars, and past its 5 seconds on 90,000. A longer
timeframe or fewer dates brings them back.

**Long work is done in turns.** A chart of several lines, an event study and a seasonality grid
let other requests be answered about every 25 milliseconds: between the lines of the chart, and
between the simulations of the other two. The rest of the app stays in use while they run. When
the page that asked is closed or reloaded before its answer, the work stops there and the server
prints one line to say so. One line of a chart is still worked out in one go, which is why the
two limits above are set where they are.

## What the Chart Draws

| Kind | Drawn as |
|---|---|
| number | a line, over the price when it is on the price's scale, otherwise in a pane below |
| true or false | ✓ where it turns true, ✗ where it turns false |
| reading | ↑ bullish, ↓ bearish, ↔ sideways, where it changes |
| signal | ↑ long, ↓ short, ○ flat, ↔ hold, where it changes |

Marks are drawn on the bar where the value changes, not on every bar. An indicator picked from
the list draws its numbers; its reading is there for an expression to use.

One line of an indicator over the price may have a pane of its own. The slope of `LINREG` is not
a price, so it is drawn below, while the forecast and the intercept stay over the bars.
`LINREG(14).slope` by itself is a line of a pane below as well. The other way, one line of an
indicator with a pane of its own may be a price: the average that `ELDER_RAY` measures its two
powers from is drawn over the bars, and so is `ELDER_RAY(13).average` by itself. Worked on
another instrument, as in `ELDER_RAY(13, XAUUSD)`, it is not a price of this chart, and stays in
the pane.

An indicator picked from the list also draws its levels: dashed lines across its pane, each
named at its right end, such as the overbought and oversold levels of `MFI` at 80 and 20. A
level that is a setting follows its field, and the scale of the pane always holds the levels.
A band picked from the list is shaded between its upper and lower lines, faintly and in its
own colour: `BBANDS`, `KELTNER`, `DONCHIAN` and `ABANDS`. An expression typed by hand draws
its lines only.

Signals and readings describe the series under test, for research. They are not advice.
