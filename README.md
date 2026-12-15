# Latticine

Latticine (a working title) is an open-source research tool for systematic traders. You
bring your own market data from the platform you trade on, run your own hypothesis over
it, and take the result back to that platform as strategy source code.

It reports what the data says about the hypothesis you state. It does not connect to a
broker, supply market data or recommend what to trade.

## What works today

The first slice is a chart workbench that runs on your own machine:

- Pick a bar file, a trading calendar and a timeframe, and open it as a chart. Each chart has
  its own tab, closed on its own, and the open charts come back when you reload.
- Calendars are data (`calendars/*.json`): a time zone, the time the trading day starts,
  trading weekdays, daily pauses, holidays and early closes. A file gets the calendar that
  matches its symbol unless you pick another.
- Bars are rebuilt from one-minute data into M5 to D1, counted from the start of each
  trading day in the calendar's own time zone, so an H4 bar or a daily bar means the same
  thing in summer and winter.
- Candles, with technical indicators drawn over the price or in panes beneath it. Scroll
  to zoom, drag to pan, double-click to return to the latest bars.
- The importer reports what it found in the file: rows dropped, rows that look wrong, and
  bars that fall where the calendar says the market is shut.

## Running it

Node 22 or later.

```sh
npm install
npm start          # builds the interface, then serves it on http://127.0.0.1:4810/
npm run dev        # the same server with the interface reloading as you edit
npm test
npm run typecheck
```

It reads bar files from `fixtures/bars/` unless `LATTICINE_DATA` names other folders
(separated by `:` on macOS and Linux, `;` on Windows). `LATTICINE_PORT` changes the port. The
server only listens on 127.0.0.1.

Bar files are comma separated with a header row, one bar per row, times in UTC and each bar
labelled by the minute it opens:

```
<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>
AUDUSD,20260301,220000,0.70389,0.7039,0.70341,0.70344,13740000
```

## Layout

| Path | What it holds |
|---|---|
| `packages/core` | Bars, time zones, calendars, the CSV importer and resampling |
| `packages/ta` | The indicator registry, and our own indicators (`src/own/`) |
| `packages/server` | The local HTTP server: data files, calendars and bars |
| `packages/ui` | The React interface, charts drawn with uPlot |
| `calendars` | Trading calendars as JSON |
| `fixtures/bars` | Sample bars, used by the tests: one raw month of one-minute bars, and daily, hourly and three months of 30 to 1 minute bars built from the full histories (see its README) |
| `scripts` | The vendoring scripts, and `build-sample-bars.ts`, which builds the derived sample bars |
| `vendor` | Third-party libraries kept in the repo unchanged (see below) |

## Vendored libraries

Two MIT-licensed libraries are kept in `vendor/`, unchanged, so the source tree is complete
on its own:

- [trading-signals](https://github.com/bennycode/trading-signals) for the technical
  indicators. Latticine's own indicators extend its base classes from `packages/ta/src/own/`
  rather than editing it.
- [uPlot](https://github.com/leeoniya/uPlot) for the charts.

Each is refreshed from an upstream release tag by a script:
`scripts/vendor-trading-signals.sh <version>` and `scripts/vendor-uplot.sh <version>`.

## Licence

MIT. See [LICENSE](./LICENSE).
