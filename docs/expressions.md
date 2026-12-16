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
from the list.

- **Parameters** come first, in order, and may be left off from the end: `MACD(12, 26, 9)`,
  `MACD(12)`, `MACD()`. They can be named in any order: `MACD(slow = 30)`. A parameter is a
  constant; a choice parameter takes the choice's name, `ABANDS(smoothing = EMA)`.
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

## Operators and functions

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

Brackets group as usual. True is 1 and false is 0, so a condition can be summed or multiplied.
An unknown value (an indicator still warming up, a missing bar of another instrument) makes a
comparison unknown, except that `unknown and false` is false and `unknown or true` is true.
Dividing by zero, or a remainder of zero, is unknown.

Inside a call, `name = value` names an argument when the call has one of that name
(`MACD(slow = 30)`, `signal(long = ...)`), and is otherwise a comparison: `SMA(14, close = open)`
averages the bars where the close equals the open.

### Functions

Names are in any case. Each takes series unless it says a whole number, which is written out.

| Function | Gives |
|---|---|
| `crossesAbove(a, b)` | true on the bar where `a` goes from at or below `b` to above it |
| `crossesBelow(a, b)` | true on the bar where `a` goes from at or above `b` to below it |
| `signal(long = c1, short = c2, flat = c3)` | a signal: the first condition that is true sets the vote, and when none is, the vote is hold. Any of the three may be left out. |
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
| `correl(a, b, period)` | the Pearson correlation of `a` and `b` over the period: `correl(pctChange(close), pctChange(XAUUSD.close), 50)` |
| `beta(a, b, period)` | the covariance of `a` and `b` over the variance of `b`, over the period |

A rolling function is unknown while it warms up, and whenever its window holds an unknown value.
A result in the same units as its inputs (`round`, `min`, `if` ...) shares the price's scale
when its inputs do.

A condition that must have held for several bars says so with bars back:
`close > SMA(50) and close[1] > SMA(50)[1] and close[2] > SMA(50)[2]`.

## What the chart draws

| Kind | Drawn as |
|---|---|
| number | a line, over the price when it is on the price's scale, otherwise in a pane below |
| true or false | ✓ where it turns true, ✗ where it turns false |
| reading | ↑ bullish, ↓ bearish, ↔ sideways, where it changes |
| signal | ↑ long, ↓ short, ○ flat, ↔ hold, where it changes |

Marks are drawn on the bar where the value changes, not on every bar. An indicator picked from
the list draws its numbers; its reading is there for an expression to use.

Signals and readings describe the series under test, for research. They are not advice.
