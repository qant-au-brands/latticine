# Latticine

Latticine (a working title) is an open-source collection of analysis tools for people who
study financial markets. You bring your own market data and state a hypothesis, and it
reports what the data says about it, with the statistics to tell a finding from chance.

It is an analysis tool, not a trading tool. It does not connect to a broker, place orders or
supply market data. It gives no advice and sells no signals, and it is not meant to replace
any commercial product. What it is for, and the work still ahead, is in the
[roadmap](ROADMAP.md).

## What Works Today

It runs on your own machine. Today it has a chart workbench, two analyses (the event study and
the seasonality grid) and the trade simulator that later analyses will run rules through:

- Pick a bar file, an exchange and a timeframe, and open it as a chart. Each chart and
  study has its own tab, closed on its own, and the open tabs come back when you reload.
- Exchanges and instruments are data (`exchanges/*.json`, `instruments/*.json`): an
  exchange's time zone, the time its trading day starts, trading weekdays, daily pauses,
  holidays (dates, or rules such as Easter offsets) and early closes; an instrument's
  exchange, tick size and tick value. A file gets its instrument's exchange unless you pick
  another. **Settings**, beside **New**, edits them (with the open hours of the next seven
  days) and sets the theme: System, Light or Dark. Your own copies are kept apart from the
  shipped ones. See [docs/markets.md](docs/markets.md).
- Bars are rebuilt from shorter bars (down to one second) into anything from S5 to D1,
  counted from the start of each trading day in the exchange's own time zone, so an H4 bar or
  a daily bar means the same thing in summer and winter.
- Candles, with technical indicators drawn over the price or in panes beneath it. Scroll to
  zoom, drag to pan, double-click to return to the latest bars. An oscillator draws its levels
  across its pane, and a band is shaded between its lines. The Ichimoku Cloud runs past the last
  bar, in room the chart keeps there for a line drawn ahead of its bar.
- 167 indicators in the picker, each declared in a JSON file, so adding one needs no code. Any
  indicator can read another's output, a price, another instrument or a longer timeframe:
  `SMA(14, HH(12))`, `ATR(24, XAUUSD)` on an AUDUSD chart, `RSI(14, H4)`.
- Expressions for conditions, price action and signals: `H[1] > H[2] and L[1] < L[2]`,
  `HH(12)[1] > LL(5)[2]`, `signal(long = crossesAbove(close, SMA(50)))`, with maths (`round`, `abs`,
  `if` ...), rolling sums and counts, fifteen measures of how series move together (Pearson,
  Spearman, Kendall, distance and partial correlation, among others), the least squares line of
  one series on another with its residual and standard error, and a perfect equity curve to
  correlate against. True or false is marked with ticks and crosses on the bars, and
  signals with arrows. See
  [docs/expressions.md](docs/expressions.md).
- Our own indicators sit beside the vendored library's, on its base classes. See
  [docs/indicators.md](docs/indicators.md) for what is there, how to declare one, the planned
  signals and what is still missing.
- An event study: when a true-or-false condition holds, what happens over the next bars? Open
  one from **New** on one or more files. For each instrument, then pooled, it compares the
  forward returns after the events with those of every bar (a random filter on for the same
  share of bars) at a few horizons, with p-values from simulation, Bonferroni and
  Benjamini-Hochberg corrections, the distributions, and the events marked on the chart. A
  condition on the instrument's own prices, such as three up bars, is tested against series
  rebuilt from the instrument's own autocorrelation. See [docs/event-study.md](docs/event-study.md).
- A seasonality grid: local time of day against weekday, in the exchange's own time zone so a
  clock change does not move the rows, with each cell's mean return, range and volume as a
  heatmap, plus a margin for every time and every weekday. Open one from **New**. In a big grid
  some cells look unusual by chance, so every figure is judged by simulation and corrected for
  the number of figures (family-wise by max-T, or the false discovery rate), and a figure that
  does not pass is drawn pale. See [docs/seasonality.md](docs/seasonality.md).
- A trade simulator, one position at a time (in the research engine; it has no tab yet). Fills
  follow a path through each bar rather than a fixed open, high, low, close: each bar is walked
  high first and low first, and turned at an entry that fills inside it, and where the walks
  give different fills the bar is settled from shorter bars of the same instrument when given,
  or else by a declared rule (against the account by default), and counted. Each trade keeps
  the path it took. Costs, forced exits at session edges and the rule come from a profile
  written as data (`profiles/`); the plain default has no costs. See
  [docs/simulator.md](docs/simulator.md), which sets out every hand-built case.
- The path inside a bar: **Path** in the toolbar shades every bar by how its path was built,
  and a click on a bar then shows the order its high and low came in, read through every
  shorter file of the same instrument (an H1 bar through its M5, M1 and S1 files) down to the
  shortest there is, with a stated rule only below that, and why. See
  [docs/intrabar-path.md](docs/intrabar-path.md).
- From the keyboard: in the tab strip, Left and Right move along the tabs, Home and End go to
  its ends, Enter or Space opens the tab in focus and Delete closes it. A chart takes the
  focus as one stop: Left and Right pan, + and - zoom, Home and End go to the first and the
  latest bars, and with **Path** on Enter picks the bar in the middle, Left and Right then
  move the picked bar and Escape lets it go.
- The importer reports what it found in the file: rows dropped, rows that look wrong, and
  bars that fall where the exchange is shut.
  A row is dropped and counted (the report keeps the line numbers of the first ten) when its
  date or time does not exist
  (30 February, minute 61), when a price is empty, not a plain number or not above zero, or
  when its date is written day first or month first: only year-first dates are read
  (`20261221` or `2026-12-21`), because the other two cannot be told apart.

## Research Columns

The research engine (`packages/research`) works on a frame: one instrument's bars at one
timeframe with every input as a named column. A value in a row is known when that bar closes,
and not before.

- Prices: `open`, `high`, `low`, `close`, `volume`.
- Indicators, named by their parameters, every one in order: `sma_20`, `rsi_14_70_30`,
  `bbands_20_2.upper`.
- Readings, where an indicator gives one: +1 bullish, -1 bearish, 0 sideways, empty while it
  warms up, as in `streak_14.reading`. A reading describes the series, not a trade.
- Session and seasonal features from the calendar: `session.minute`, `session.weekday`,
  `session.month`, `session.dayOfMonth`, `session.tradingDayOfMonth`, `session.barOfDay`
  and `session.minutesToEnd` (to the next pause, early close or end of the trading day).
- A longer timeframe of the same instrument, prefixed by it: `H1.close`, `D1.sma_20`. A value
  reaches a shorter bar only once its own bar has closed, so the 10:00 hour shows on the
  five-minute bars from the one that closes at 11:00.
- Another instrument, prefixed by its symbol: `XAUUSD.close`, built on its own calendar.

**Bars one instrument has and the other does not.** The traded instrument's bars are the axis,
and none are added or dropped. Each one takes the other instrument's newest bar that had closed
by the time it closed. That value may be at most one of the other instrument's bars old
(`maxAgeMinutes` changes this); an older value is missing, not carried. So while gold is in its
17:00 to 18:00 New York pause, or before it reopens on Sunday, a currency bar has no gold value
once gold's last bar is more than one bar old: at M5 that is every bar of the pause after the
first, and at H1 the one bar of the pause still carries gold's last close.
A bar of the other instrument that falls between axis bars is not lost: the next axis bar sees
it. Each frame reports how many axis bars had a fresh value, a carried one, or none.

## Statistics

`packages/research/src/stats` holds what the analyses use. Each is tested against a published
worked example or reference output, named in its test:

- A seeded random number generator (xoshiro256** seeded by SplitMix64) that gives the same
  stream on every machine, checked against the published algorithm compiled from C
  (`packages/research/test/reference/`).
- Stationary and circular block bootstraps for series whose neighbouring values depend on each
  other, with the automatic block length of Politis and White.
- Permutation p-values of (b + 1) / (m + 1), never zero, and the exact value of Phipson and Smyth;
  two-sided by equal tails, for simulated values that need not centre on zero.
- Bonferroni and Benjamini-Hochberg corrections. Single-step max-T (Westfall and Young) for a
  family-wise rate over figures that share data has no published worked example to test
  against; its tests check its properties instead (one figure gets its own permutation p, more
  figures never give less).
- Exact (Clopper-Pearson) confidence intervals for a proportion.
- An autoregression fit (Yule-Walker by the Levinson-Durbin recursion, the order by AIC), checked
  against the directly solved equations, which the event study rebuilds series from.

`checkLookAhead` rebuilds a frame from the data as it stood at chosen moments and reports any
value of an already closed bar that changes. The tests run it on both sample instruments from
five minutes to a day.

## Running It

Node 22 or later.

```sh
npm install
npm start          # builds the interface, then serves it on http://127.0.0.1:4810/
npm run dev        # the same server with the interface reloading as you edit
npm run import     # imports new or changed bar files into the store ahead of time
npm test
npm run typecheck
npm run lint       # the rules of React hooks, unused names, and comments that switch off nothing
npm run faults     # plants each known fault in turn and checks that a test catches it
```

It reads bar files from `fixtures/bars/` unless `LATTICINE_DATA` names other folders
(separated by `:` on macOS and Linux, `;` on Windows). `LATTICINE_PORT` changes the port, and
`LATTICINE_HOME` the folder for your own exchanges, instruments and settings (`~/.latticine`),
and `LATTICINE_STORE` the folder for imported bars (`store` inside the settings folder).
A port already in use, or a data folder that is not there, is answered in one line. A damaged
file in the settings folder is left out and named, and the app starts without it. A damaged
indicator file stops it, with a line that names the file.
The server only listens on 127.0.0.1, and refuses requests addressed to any name but
`127.0.0.1` or `localhost`.

Import and analysis are apart. A bar file is read through the importer once, a block at a time,
into a binary store, and charts and analyses read the store, so a file of any size can be used.
The data folders are looked at again on every request that reads bars, so a file that is new,
has changed or has been taken away shows without a restart. A file under 64 MB is imported at
once; a larger one in the background, with its progress shown, or ahead of time with
`npm run import`. The store can be deleted at any time and is built again from the bar files.
See [docs/data-store.md](docs/data-store.md).

A file of more than a million bars (under twelve days of one-second bars in a market that
trades around the clock) is read by date range, and its chart shows From and To dates (the last
42 days, about 30 trading days, until you pick others). One read gives at most 2,000,000 bars:
of dates that hold more, the latest are read, and the chart says so. `LATTICINE_READ_BARS`
changes the figure; [docs/data-store.md](docs/data-store.md#reading) has what it costs in memory.

Bar files are comma separated with a header row, one bar per row, times in UTC and each bar
labelled by the minute (or second) it opens:

```
<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>
AUDUSD,20260301,220000,0.70389,0.7039,0.70341,0.70344,13740000
```

## Layout

| Path | What it holds |
|---|---|
| `packages/core` | Bars, time zones, exchange hours and holiday rules, instruments, the CSV importer and resampling |
| `packages/ta` | The indicator registry built from the descriptor files in `indicators/`, and our own indicators (`src/own/`) |
| `packages/research` | The research engine: frames of named columns, the look-ahead check, the statistics, the expression language (`src/expr/`), the event study (`src/event/`), the seasonality grid (`src/season/`), the trade simulator (`src/sim/`), and the signal types (rules not yet evaluated) |
| `packages/server` | The local HTTP server: data files and the binary store they are imported into, exchanges, instruments, settings, bars, the indicator list, expression series, event studies, seasonality grids, and bar paths and their coverage |
| `packages/ui` | The React interface, charts drawn with uPlot |
| `exchanges` | Exchange hours as JSON |
| `instruments` | Instruments as JSON: exchange, tick size and value, contract size |
| `profiles` | Execution profiles for the simulator as JSON: price basis, the rule for ambiguous bars, forced exits and costs |
| `docs` | The expression language, the indicators and the planned signals, the event study, the seasonality grid, the simulator, the path inside a bar, and exchanges, instruments and Settings |
| `schemas` | JSON Schema for the indicator descriptor files, the execution profiles, the exchanges and the instruments |
| `fixtures/bars` | Sample bars, used by the tests: one raw month of one-minute bars, and daily, hourly and three months of 30 to 1 minute bars built from the full histories (see its README) |
| `scripts` | The vendoring scripts, `build-sample-bars.ts`, which builds the derived sample bars, and `generate-bars.ts`, which writes a file of generated bars of any length |
| `vendor` | Third-party libraries kept in the repo unchanged (see below) |

## Vendored Libraries

Two MIT-licensed libraries are kept in `vendor/`, unchanged, so the source tree is complete
on its own:

- [trading-signals](https://github.com/bennycode/trading-signals) for the technical
  indicators. Latticine's own indicators extend its base classes from `packages/ta/src/own/`
  rather than editing it.
- [uPlot](https://github.com/leeoniya/uPlot) for the charts.

Each is refreshed from an upstream release tag by a script:
`scripts/vendor-trading-signals.sh <version> <commit>` and
`scripts/vendor-uplot.sh <version> <commit>`. A script takes a tag only when it is at the
commit given, compares the new copy with the package as published, and replaces the old copy
only when both hold; whatever stops it leaves `vendor/` as it was. `VENDOR_SKIP_REGISTRY=1`
leaves the comparison out, for a machine that cannot reach the registry, and the script says so.

## Licence

MIT. See [LICENSE](./LICENSE). Names that belong to others are credited in
[docs/indicators.md](docs/indicators.md#names-and-credits).
