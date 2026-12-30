# Roadmap

Latticine (a working title) is an open-source collection of analysis tools for people who
study financial markets. This page says what it is for, where it stands, and what is still to
be built: sixteen major tasks, each broken into steps.

## What Latticine Is, and Is Not

- **It is an analysis tool.** You bring your own market data and state a hypothesis. It
  reports what the data says about that hypothesis, with the statistics to tell a finding
  from chance.
- **It is not a trading tool.** It does not connect to a broker or an exchange, place or
  manage orders, or supply market data. Its simulator replays rules over past bars to measure
  them. Nothing in it can trade.
- **It gives no advice and sells no signals.** Later tasks let it sweep and search a space of
  indicators and rules that you define, and put forward the candidates that survive its
  checks. Those are findings for an analyst to examine, each with the evidence for and
  against it. They are never a recommendation to buy or sell anything. Where these docs say
  "signal", they mean a column of values or a true-or-false condition worked out from your own
  data, for study.
- **It does not replace any commercial product**, and it is not modelled on one. It is a set
  of tools that can be used one at a time or together. Each method is written from its
  published definition or from first principles, and tested against hand-built cases or
  published worked examples.
- **Your data stays yours.** It runs on your own machine, listens only on 127.0.0.1, and sends
  your data nowhere.

## Rules Every Task Keeps

- **No look-ahead.** A value is known when its bar closes and not before. Every new column
  goes through the look-ahead check.
- **Judged against chance.** A figure comes with a p-value from simulation, corrected for the
  number of figures looked at. A result that does not pass is shown as such.
- **Reproducible.** Random draws are seeded. A rerun on the same data gives the same result,
  byte for byte once the elapsed time each answer carries is set aside.
- **Limits are stated.** Where the data cannot settle something, such as the order of the high
  and low inside a bar, the tool says so and counts it.
- **Tests and docs with every step.** Each step lands with tests on hand-built cases or
  published examples, and with its page in `docs/`.
- **MIT licensed.** A dependency is added only when a task cannot be done well without it, and
  only under a licence that fits.

## Where It Stands

Built so far, at version 0.0.0 (the [README](README.md) has the detail):

- A chart workbench on your own bar files, from one-second bars to daily, with exchanges and
  instruments held as data and edited in Settings.
- 168 indicators declared as data, an expression language over them, and research columns
  that never look ahead. The one exception is marked as such: the position of the perfect
  equity curve, a yardstick for measuring only, which reads the next bar.
- Two analyses: the event study and the seasonality grid.
- A binary store for bar data: each file is imported once, a block at a time, and charts and
  analyses read the store, so a file of any size can be used and a new or changed file is
  taken in when it is seen.
- A trade simulator that follows a path through each bar, reads shorter bars to settle the
  order of the high and low, and counts what it could not settle. The path inside any bar
  can be seen on the chart.

## The Major Tasks

Tasks 1 to 5 finish version 0.1, the analysis baseline. Tasks 6 to 16 follow it. The work
starts with the analysis features, and each later task builds on the ones before it.

| | Major task | Steps | What it adds |
|---|---|---|---|
| 1 | Indicator Depth | 9 | Thin indicators finished, and the most useful missing ones |
| 2 | Signal Families | 7 | Calendar filters, price patterns and your own series as columns |
| 3 | New Analyses | 6 | Signal evaluation, market structure and a data quality report |
| 4 | The Helper Interface | 7 | Questions answered and analyses run through an AI assistant on your machine |
| 5 | The 0.1 Baseline | 9 | Provenance, golden outputs and full tests, fixed as version 0.1 |
| 6 | Indicator and Condition Sweeps | 8 | Brute-force runs over indicators, parameters and conditions, corrected for how many were tried |
| 7 | Rule Sets in Simulation | 7 | Entry and exit rules as data, replayed by two programs that must agree |
| 8 | Performance Reporting | 8 | One full report on any simulated run |
| 9 | Parameter Optimisation | 8 | Grid, pruned and genetic optimisation, walk-forward, and parameter surfaces |
| 10 | Rule Search | 7 | Combination search and genetic programming over the rules themselves |
| 11 | Robustness Checks | 11 | The checks that discard rules which fit the past by luck |
| 12 | Review and Comparison | 5 | What passed, laid out to compare and judge |
| 13 | Portfolio Analysis and Reporting | 8 | Several instruments and rule sets measured together |
| 14 | Data Library | 5 | A binary store apart from the source files, versioned data sets and more ways in |
| 15 | Bar Transforms and More Indicators | 7 | Other ways to build bars, and the rest of the indicator gap list |
| 16 | Packaging and Guides | 5 | Easier to start and to contribute to |

### 1. Indicator Depth

All nine steps are in place: the indicators that were thin are finished, and the most useful
missing ones are added. What is still missing is listed in
[docs/indicators.md](docs/indicators.md#still-missing), and task 15 takes up the rest of that
list.

| Step | What it delivers |
|---|---|
| 1.1 | In place: a copyable expression in each indicator's settings box, updated as the fields change |
| 1.2 | In place: descriptor additions. A time parameter, which is a date and time on the clock of the chart's exchange, with a field of its own in the settings box; the bar's time as an input; horizontal reference levels, drawn across an oscillator's pane; and shading between two outputs, drawn between the lines of a band |
| 1.3 | In place: Ichimoku Cloud in full, with its displacement as a setting, the lagging span, the cloud shaded in two tones, the spans drawn ahead of the last bar, columns for the cloud under each bar that never look ahead, and a reading of the close against that cloud. A line of any indicator can be drawn ahead of its bar or behind it, in room the chart keeps after its last bar, and the shading between two lines that cross can be in two tones |
| 1.4 | In place: Choppiness Index levels, as settings, with trending and choppy outputs; Squeeze Momentum with an output for the bar the squeeze releases; Elder-Ray with its average shown, drawn over the price |
| 1.5 | In place: Anchored VWAP, anchored to a date and time, to the start of each session, week or month, or to the highest high or lowest low of N bars, with deviation bands at two widths |
| 1.6 | In place: the volatility-normalised MACD, which is MACD measured in average true ranges, with its overbought and oversold levels as settings and an output for each; deviation bands at two widths about the session VWAP, each switched on by its width; and the ATR percentile, which is where the ATR stands among its own last values, from 0 to 100, with high and low levels as settings and an output for each |
| 1.7 | In place: the session volume profile, which is where the volume of each trading day lies by price, with the point of control and the two ends of the value area, for the day so far or for the day before |
| 1.8 | In place: the linear regression channel, which is the least squares line through the last bars with a channel of its standard errors about it; a rolling Hurst exponent, by the rescaled range, which reads whether moves have tended to carry on or to turn back; and a Kalman filter's level and slope, which follow the price by a setting for how far each may move in a bar |
| 1.9 | In place: the open, high, low and close of the previous trading week and month, and pivot points from either by a setting; and the opening range by minutes, with the distance of the close outside it in a pane of its own |

### 2. Signal Families

Every kind of input an analysis can use becomes a named column: calendar filters, price
patterns, and series you computed yourself.

| Step | What it delivers |
|---|---|
| 2.1 | Holiday rule files and calendar filters as expression functions (Australian public holidays, the end of the financial year, the Christmas and Easter blocks), drawn as shaded bands, and bars left out of the seasonality grid by an expression |
| 2.2 | Candlestick patterns, about sixty, each written from its published description, with one documented table of thresholds and a near miss tested for each |
| 2.3 | Bar patterns: narrow and wide range bars, pin bar, key reversal, two-bar reversal, gap and gap fill |
| 2.4 | Swing structure: swing highs and lows given only once confirmed, counts of higher highs and higher lows, break of structure, the last swing levels, fair value gaps, equal highs and lows |
| 2.5 | Levels: fractals, support and resistance from clusters of swings, and round numbers |
| 2.6 | Column files: your own series as a CSV with a manifest of types, precision, when each value becomes known and how long it stays fresh, joined as of each bar's close |
| 2.7 | The column import report: rejected rows named, nulls, precision seen against precision declared, and a leakage flag judged by simulation |

### 3. New Analyses

Three more ways to question the data, and a fuller report on the data itself.

| Step | What it delivers |
|---|---|
| 3.1 | The Signal Evaluation tab: rank correlation of a column with forward returns at several horizons, with simulation p-values and corrections, mean forward return by quintile, and decay with horizon; for each instrument, then pooled |
| 3.2 | Change points in the mean and variance of returns |
| 3.3 | Regimes from a seeded hidden Markov model, with a state column fitted on a chosen training range so that it never looks ahead |
| 3.4 | Recurring shapes: repeated and unusual windows found by a matrix profile, and a column for the match to a stored shape |
| 3.5 | The Market Structure tab: all three drawn as bands on the chart and marked as hindsight, beside the columns that do not look ahead |
| 3.6 | Data quality in the importer report: gaps against the exchange's hours, duplicates, prices off the tick grid, bars with no range, and suspected spikes |

### 4. The Helper Interface

A small helper that speaks the Model Context Protocol (MCP), so an AI assistant running on
your own machine can answer questions about Latticine and run its analyses for you. It is a
helper, not a full service. It runs locally, reads the same folders as the app, and returns
the tool's own facts and results. It adds no opinion and gives no advice.

| Step | What it delivers |
|---|---|
| 4.1 | The helper process: started from the command line, local only, reading the same data folders and settings as the app |
| 4.2 | Reference material: the bar file and column file formats, the exchange, instrument and profile schemas, the expression language, and the pages in `docs/` |
| 4.3 | The indicator catalogue: search by name, group or description, and an indicator's parameters, outputs and expression |
| 4.4 | Data details: the data files, each with its instrument, timeframe, date range, bar count and import report, and an exchange's hours over given dates |
| 4.5 | Expression checking: an expression parsed, the columns it reads named, and any fault reported with its position |
| 4.6 | Running an analysis: an event study, a seasonality grid or a signal evaluation started from a stated request, with the same result the app shows |
| 4.7 | Guard rails and tests: read-only apart from starting analyses, every answer with its sample size and limits, and each tool tested against a fixed output |

### 5. The 0.1 Baseline

The analysis side is fixed as a tested baseline that later work can be compared against.

| Step | What it delivers |
|---|---|
| 5.1 | Provenance on every result: the version, a hash of each file read, a hash of the request, and the seed; a rerun is byte-identical, with a test for each analysis |
| 5.2 | Golden outputs for each analysis on the sample files, compared exactly |
| 5.3 | Tests of every server route and every helper tool |
| 5.4 | Browser tests of each tab, the pickers, the bar path, Settings, and both themes |
| 5.5 | Tests of the vendored libraries, and each library indicator through the registry against the same class run directly |
| 5.6 | The browser tests in continuous integration, beside the audit, typecheck, lint, tests, build and planted faults that run there today |
| 5.7 | In place: the first full code review, with all 37 of its findings corrected |
| 5.8 | A second full code review and a full test pass at the baseline |
| 5.9 | Docs brought up to date, a changelog, and version 0.1.0 |

### 6. Indicator and Condition Sweeps

Brute force, kept honest. The analyst names a set of indicators, parameter ranges or
conditions. Every one is put through an analysis, and the results are corrected for how many
were tried. No trades are simulated here: a sweep asks what each input says about the bars
that follow.

| Step | What it delivers |
|---|---|
| 6.1 | A sweep as data: the files, the indicators and parameter ranges or the conditions, the horizons, and the analysis that scores them |
| 6.2 | A job queue that persists and resumes, with each result kept beside the exact data and request that produced it |
| 6.3 | Work run in batches on worker threads, and a command-line runner for unattended jobs |
| 6.4 | The indicator sweep: every indicator in a chosen set across its parameter ranges, each scored by signal evaluation against forward returns |
| 6.5 | The condition sweep: exhaustive and sampled combinations of true-or-false conditions, each scored by the event study |
| 6.6 | Corrections for the number tried, across the whole sweep, with results that do not pass drawn pale |
| 6.7 | The sweep results view: a sortable table, heatmaps over two parameters, and how steady a result is across neighbouring values |
| 6.8 | Jobs started, followed and summarised through the helper interface |

### 7. Rule Sets in Simulation

A hypothesis about entries and exits is written down as data and replayed over past bars. Two
separate programs must agree on every simulated trade, so a result can be trusted.

| Step | What it delivers |
|---|---|
| 7.1 | The rule set file, with a versioned schema: instrument, timeframe, execution profile, the moment rules are evaluated, other inputs, parameters, and entry and exit rules as expression trees with a declared precision for comparisons |
| 7.2 | Confirmation by other conditions at the same instant: all must hold, or at least k of n |
| 7.3 | Order mechanics: entry types, stop and target, trailing exits and time exits, one position at a time |
| 7.4 | Position size (fixed, by risk, by volatility) and the cost models of an execution profile: spread, commission, financing and slippage |
| 7.5 | The reference runner: a second, plainly written program that runs a rule set bar by bar, and must agree with the simulator trade for trade |
| 7.6 | A trade list format, and a comparison of two trade lists that classifies every difference: bar boundary, fill rule, session edge, cost, missing or extra trade, ambiguous bar |
| 7.7 | The Simulation tab: the trade list, equity and drawdown, trades marked on the chart, and each trade opened to the path through its bars |

### 8. Performance Reporting

One full report on any simulated run, with the same figures wherever they appear.

| Step | What it delivers |
|---|---|
| 8.1 | The measures library: net result, profit factor, expectancy, win rate, the Sharpe, Sortino and Calmar ratios, value at risk and expected shortfall, each tested against a worked example |
| 8.2 | Drawdowns: the series, a table of the deepest with depth, length and recovery, and time under water |
| 8.3 | Trade statistics: wins and losses, streaks set against what chance gives, holding times, and how far each trade went for and against it, read from its path |
| 8.4 | Returns over time: by month and year, rolling measures, and the distribution of returns |
| 8.5 | Benchmarks: against holding the instrument net of costs, and against random rules in the market for the same share of bars |
| 8.6 | Breakdowns: by time of day, weekday, direction, the conditions in force and the regime |
| 8.7 | Uncertainty: a bootstrap interval on each headline figure, the sample size beside it, and a warning when there are too few trades to say anything |
| 8.8 | The report page and a report file with full provenance, checked so that nothing is phrased as advice |

### 9. Parameter Optimisation

The parameter values of a fixed rule shape that score best on a stated measure, and how much
of that score is the data and how much is luck.

| Step | What it delivers |
|---|---|
| 9.1 | An optimisation study as data: the rule set shape, parameter ranges and steps, the measure or measures, and how the data is split |
| 9.2 | Grid search and random search |
| 9.3 | Pruned search: a sampler that learns from earlier trials, and rules that stop poor trials early |
| 9.4 | A genetic algorithm over parameters: selection, crossover and mutation, seeded |
| 9.5 | Several objectives at once, such as return and drawdown, giving a front of results that none of the others beats on every objective |
| 9.6 | Walk-forward optimisation: optimise on each training window, test on the next, and join the test windows into one out-of-sample run |
| 9.7 | Parameter surfaces: heatmaps over pairs of parameters, showing whether a result sits on a plateau or a lone peak |
| 9.8 | Measures as plug-ins behind one interface, including a weighted composite |

### 10. Rule Search

A search over the rules themselves, inside a space the analyst defines.

| Step | What it delivers |
|---|---|
| 10.1 | A search space as data: the columns and functions allowed, the shape of entries and exits, confirmation, costs, sessions, the measure and the checks |
| 10.2 | Exhaustive and sampled combinations of conditions in a fixed entry and exit shape |
| 10.3 | Genetic programming over expression trees: typed trees, the function set, and seeded runs |
| 10.4 | Its operators: tournament selection, crossover, subtree, hoist and point mutation, and a penalty on size |
| 10.5 | Fast evaluation: trees evaluated in batches over whole columns, with shared sub-expressions worked out once |
| 10.6 | Chained rounds: a sequence of rounds, each with its own rules, that can be stopped and resumed |
| 10.7 | Every rule found written out as an ordinary rule set file that the reference runner can replay |

### 11. Robustness Checks

A search finds many rules that fit the past by luck. Each check is a way to discard them, and
a candidate is shown only if it passes them all.

| Step | What it delivers |
|---|---|
| 11.1 | The check interface: pass or fail with a statistic, shared with the measures |
| 11.2 | Walk-forward testing with chosen training and test windows |
| 11.3 | Randomised out-of-sample testing |
| 11.4 | Monte Carlo on the order of trades, for the spread of drawdowns |
| 11.5 | A noise test on series rebuilt by block bootstrap |
| 11.6 | Versus random: a rule must beat random rules that are in the market for the same share of bars |
| 11.7 | Sensitivity: delayed entries and exits, and neighbouring parameter values |
| 11.8 | Parsimony: trades per parameter, and the correlation between training and out-of-sample results |
| 11.9 | The ambiguity ratio: the share of trades whose fills rest on a bar order the data could not settle |
| 11.10 | Corrections for the number of candidates tried in a job |
| 11.11 | A variance test: forward simulation at different win rates |

### 12. Review and Comparison

What passed is laid out for the analyst to compare and judge.

| Step | What it delivers |
|---|---|
| 12.1 | The review queue: candidates that passed every check, each with its performance report and check results |
| 12.2 | Side-by-side comparison across candidates, jobs and data files |
| 12.3 | Charts for distributions, sensitivity heatmaps, and training against out-of-sample scatter |
| 12.4 | Each candidate's trades opened to the path through their bars |
| 12.5 | A wording check on every screen: each figure with its sample size and limits, and nothing phrased as advice |

### 13. Portfolio Analysis and Reporting

Several instruments and rule sets measured together. This task is the least settled, and its
steps are an outline.

| Step | What it delivers |
|---|---|
| 13.1 | A portfolio as data: its instruments, rule sets and weights, with results converted to one currency |
| 13.2 | Combined equity and drawdown from the member runs, on one clock across exchanges |
| 13.3 | Correlation between members: of returns and of drawdowns, over the whole run and rolling |
| 13.4 | Contribution: each member's share of the return and of the risk, and the portfolio without it |
| 13.5 | Weighting rules measured side by side: equal, by volatility, equal risk contribution and minimum variance, with rebalancing dates |
| 13.6 | Ensembles: several rule sets voting on one instrument |
| 13.7 | Regime switching: members switched on and off by a regime column |
| 13.8 | The portfolio report: the performance report at portfolio level with the views above, and full provenance |

### 14. Data Library

Import and analysis are apart: a source file is read once into a binary store, and charts and
analyses read the store, so a file of any size can be used and a new or changed file is taken
in when it is seen ([docs/data-store.md](docs/data-store.md)). Still to come: versions a result
can name, and more ways in.

| Step | What it delivers |
|---|---|
| 14.1 | Versions for each data set, so a result always names the version it used. In place: a manifest for each data set (the source file with its size and SHA-256, the timeframe, the bar count and the import report). Still to come: versions kept side by side, with their columns and types |
| 14.2 | In place: the binary store that import writes and analysis reads, as column files of our own, chosen by measuring three kinds of store on large one-second files |
| 14.3 | A documented upload route on 127.0.0.1, and a watched import folder |
| 14.4 | A plug-in point for importers, with the CSV and columnar importers built on it |
| 14.5 | Tick files as the finest level of the path inside a bar, used for the path only |

### 15. Bar Transforms and More Indicators

Other ways to build bars, and the rest of the indicator gap list in
[docs/indicators.md](docs/indicators.md).

| Step | What it delivers |
|---|---|
| 15.1 | A bar transform step ahead of the indicators, with the simulator still filling on real prices |
| 15.2 | Heikin-Ashi as bars, Renko and range bars |
| 15.3 | Kagi, three-line break, and point and figure |
| 15.4 | Cycle measures and filters: dominant cycle period and phase, high-pass and band-pass filters, and the autocorrelation periodogram |
| 15.5 | Rolling statistics: quantiles, the z-score of a spread, cointegration statistics, variance ratio, sample entropy and rolling drawdown |
| 15.6 | Market profile and its value area; overnight and day session ranges, and the gaps between them |
| 15.7 | Relative strength across a set of instruments, and the lag at which two instruments line up best |

### 16. Packaging and Guides

Easier to start, and easier to contribute to.

| Step | What it delivers |
|---|---|
| 16.1 | Start with one command, without cloning the repository |
| 16.2 | A container image that publishes the port on 127.0.0.1 only |
| 16.3 | A desktop window around the same server |
| 16.4 | A contributor guide and an overview of the architecture |
| 16.5 | A user guide with worked examples on the sample files |

## Further Out

Recorded, and not yet designed:

- **Native code for a few selected platforms.** A rule set written out as source code that a
  platform can run itself. This is a secondary goal. No analysis or planning has been done
  for it, and the analysis features come first.
- Adding to an open position, and long and short positions held together.
- Measures and checks written by the user, through the same interface as the built-in ones.

## Not Planned

- Any connection to a broker or an exchange, order routing, or live trading.
- Supplying market data.
- Reading a vendor's proprietary file format, or speaking a vendor's data protocol.
- Advice, or signals as a service.
- High-frequency work. Bars run from one second upward; ticks, once they can be read
  (step 14.5), serve only the path inside a bar.
- A hosted service.
