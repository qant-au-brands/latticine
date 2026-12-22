# Event Study

An event study asks: when a condition holds, what happens over the next bars? It measures the
forward returns after the condition against those of a random filter that is on for the same
share of bars, and judges the difference by simulation.

It reports what the data shows. It is not advice to trade.

## What It Measures

- **The condition** is any true-or-false expression (see [expressions.md](expressions.md)):
  `RSI(14) < 30`, `C > C[1] and C[1] > C[2] and C[2] > C[3]`, `session.minute == 600`,
  `XAUUSD.close > XAUUSD.close[1]`. Numbers, readings and signals are refused. So is a
  condition worked out from a value that reads the next bar, the position of the perfect equity
  curve: the study measures what follows a bar, and such a condition would find its own input.
  The refusal names the value and points at it in the text.
- **An event** is a bar where the condition is true. A run of true bars gives an event on each
  of them. To count only the first bar of a run, write it into the condition:
  `x and not x[1]`.
- **The sample** runs from the first bar where the condition is known to the last bar that still
  has a full window at the longest horizon. Bars where the condition is unknown (still warming
  up, or no value from another instrument) are left out, neither events nor not.
- **The forward return** at horizon h is ln(close[i + h] / close[i]), in basis points (hundredths
  of a percent). It starts at the close of the event bar, the first moment the condition is
  known, so none of the bars that made the event are in its own window.
- **The difference** is the events' mean forward return less the mean over every bar in the
  sample. A filter on for the same share of bars at random times has the all-bar mean on
  average, so the all-bar figures are the random filter's. Medians and the share of returns
  above zero are shown for both.
- **The distributions** are histograms of the forward returns at each horizon, events against
  all bars, over the 0.5% to 99.5% range of all bars; the end bins take the rest.

Horizons are 1, 5 and 20 bars unless you give others (one to six, each up to 500).

## Significance by Simulation

Events that overlap are not independent: an event on each bar of a five-bar run shares most of
its 20-bar window with its neighbours. So the p-values come from simulation, which keeps that
overlap, rather than from a formula that assumes independent events.

Each p-value is two-sided, by equal tails: twice the smaller of the shares of simulated
differences at or above, and at or below, the measured one, each counted as (b + 1) / (m + 1).
The smallest is 2 / (m + 1), 0.002 with the default 999 simulations. The table also gives the
middle 95% of the simulated differences.

### The Shift: A Random Filter With the Same Clustering

Each simulation moves every event the same distance round the sample, wrapping at the ends.
The share of bars and the way events bunch into runs stay exactly as they are; only their timing
against the returns changes. Averaged over every possible distance, the moved events give
exactly the all-bar mean.

The distance is at least the longest horizon plus the condition's warm-up, plus one. Without
that, an event moved back a few bars would have the bars that made it, the run of up bars,
inside its forward window, and that alone would look like an effect. The warm-up is the most
bars any part of the condition reads back: three for "three up bars", fourteen or so for
`RSI(14)`.

### Rebuilt Series: When the Condition Reads the Instrument's Own Prices

A rule built from recent bars of the same series, "after three up bars", has a particular
problem: the run itself already says something about the next bar if the series has any
autocorrelation, and every rule built from recent returns picks that up. The shift counts it as
an effect of the condition. For these conditions the p-value asks a sharper question: does the
condition say more than the series' own autocorrelation already does?

Each simulation builds a series with the same autocorrelation but nothing else that links one
bar to the next, and runs the condition on it again (the null-model method of Brock, Lakonishok
and LeBaron, 1992):

1. An autoregression is fitted to the bar log returns (Yule-Walker, the order from 0 to 10 by
   AIC).
2. The returns are rebuilt from it. Each bar keeps its own fitted shock, in its own place, with a
   random sign (the wild bootstrap). Keeping the size and place keeps the quiet and busy hours and
   the spells of high volatility.
3. The bars are rebuilt around the new closes. Each keeps its own opening gap, its wicks above
   and below the body, its volume and its time.
4. The condition and the forward returns are worked out again on the rebuilt bars. Other
   instruments and the calendar stay as they are.

The condition reads its own prices when it uses a price, one of the instrument's own timeframes,
an indicator on its own bars, or one of its price, indicator, longer-timeframe or custom columns.
Then the rebuilt-series p is the one the corrections use, and the shift p is shown beside it: a
small shift p with a large rebuilt p says the effect is there, and is what the autocorrelation
alone would give. A condition on the calendar or another instrument uses the shift alone.

Rebuilding is slower: each simulation evaluates the condition again on every bar. The work is
capped at 20 million bar evaluations, summed over the instruments, with a message saying how
many simulations would fit.

The condition has a cap of its own, because it is worked out again for every simulation and
what one expression may ask for once
([expressions.md](expressions.md#how-much-work-one-expression-may-ask-for)) is far too much to
ask for a thousand times. Its correlation functions are counted: their steps each time, times
the simulations, may come to 10,000 million, about ten seconds. Its indicators are timed on the
prices as they are, and that time, times the simulations, may come to a minute. Past either the
study is refused before the first simulation, with the most simulations that would fit. A
condition on the calendar or another instrument is worked out once, and neither cap applies.

A study is worked out in turns, with other requests answered between its simulations, and it
stops when the page that asked for it is closed or reloaded.

## Several Instruments

Each instrument is reported on its own first. The pooled row then weights each instrument's
difference by its number of events, each measured against that instrument's own all-bar mean so
that one instrument's drift does not leak into another's.

The pooled simulations use the same draw for every instrument: the same share of the way round
its sample for the shift, and the same sign for bars at the same time in the rebuilt series.
Instruments that move together, and events that happen together, stay together in the
simulations, so the pooled p-value is not made too small by treating them as independent.

## Corrections

Every row of the table, each instrument at each horizon and the pooled rows, is one test. The
table gives each p-value with the Bonferroni correction (which controls the chance of any false
finding) and Benjamini-Hochberg (which controls the share of findings that are false), over all
of them.

## Determinism

Every simulation draws from the seed and its own number, so the same request gives the same
result, byte for byte apart from the elapsed time each answer carries (`ms`). Change the seed
to see how much the p-values move.

## Limits

- The autoregression is fitted on the whole sample. That is a fair null model, not a forecast,
  but it means the rebuilt series know the sample's autocorrelation as a whole.
- The sign flip assumes shocks are as likely to be up as down, for a given size.
- The shift for several instruments moves each by the same share of its own sample. When samples
  cover different dates or have different gaps, that is only approximately the same time.
- The study runs on the server's request thread; very long runs will move to background jobs.
  A run goes on while another tab is looked at, and its tab shows it as running until the result
  arrives. Closing the tab stops it. A result is kept while the page is open and is not saved.
- A file of more than a million bars is read by date range: the From and To dates of the tab,
  or its last 42 days when both are empty. Any other file is read whole. One read gives at most
  2,000,000 bars, the latest in the dates (see [the data store](data-store.md#the-limit-on-one-read)).
  Every result states, for each file, the bars read and the first and last of them, and says
  when its dates hold more bars than were read.

## Checks

The tests (`packages/research/test/event.test.ts`) plant an effect and require it to be found:
the bar after an outside flag drifting up, and the bar after three up bars drifting up. They run
pure noise over hundreds of seeds and require the share of p-values at or below 0.05 to fall
within the 99.9% binomial range of 5%. And they run "three up bars" on autocorrelated noise with
no pattern: the shift finds the autocorrelation in most seeds, while the rebuilt series come
back significant at about 5%.
