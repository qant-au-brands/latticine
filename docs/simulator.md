# Trade Simulator

The simulator runs a set of instructions over bars and returns the trades they make, one
position at a time: flat, long or short. It is the engine later analyses run rules through.
Its results measure rules under test; they are not advice to trade.

Code: `packages/research/src/sim/`. Profile schema: `schemas/profile.schema.json`. Default
profile: `profiles/default.json`. Cases: `packages/research/test/sim.test.ts`.

## Instructions

At each bar's close a `decide` callback returns one instruction, or nothing. It takes effect
from the next bar in which the market is open.

| Instruction | While flat | While a position is open |
|---|---|---|
| `enter` with one market order | Fills at the next open | On the other side: reverses at the next open. On the same side: ignored |
| `enter` with stop or limit orders | Rest at their prices for `validBars` open bars (1 when left out); one filling cancels the rest | Ignored |
| `exit` | Ignored | Closes at the next open |
| `cancel` | Drops the resting entries, and a market entry still waiting for the next open bar | Drops the entry of a reverse still waiting for the next open bar: the position closes there and no new one opens. Otherwise nothing to drop |

An entry can carry a stop and a target, each as a price or as a distance from the entry's fill
price, and a size (1 when left out). They are fixed once set.

## The Path Through a Bar

A bar gives its open, high, low and close, but not which extreme came first. The price is taken
to run from the open to one extreme, then to the other, then to the close, and the bar is walked
both ways, high first and low first.

- **At the open**, market orders fill at the open. Any order the open is already past, a gap,
  fills at the open too: a stop fills at the open, which is worse than its level; a limit or a
  target fills at the open, which is better than its level.
- **Along the path**, an order fills at its own price when the path reaches it. An entry's stop
  and target come alive as soon as it fills, so they can fill later in the same bar.
- **After a resting entry fills**, the rest of the bar can run either way from the entry's
  price. A buy stop above the open fills on the way up in both walks, and both then carry on
  up, to its target. The price could as well have turned down from the entry, through its stop,
  before making the high. So a walk that fills a resting entry at its level on the way to its
  first extreme is taken a second time, **turned** at the entry: from the entry's price to the
  other extreme, then the first, then the close. A buy limit below the open is the mirror: the
  plain walks carry on down to its stop, and the turned walk goes up to its target first. An
  entry filled on the way to the second extreme is on the way to the first in the other walk,
  whose turned walk covers it. Market entries, entries filled at the open and positions already
  open are in place from the start of the bar, where high first and low first are every way
  there is.
- One position is held at a time, so a bar holds at most one entry and one exit. A market
  order that reverses is the exception: the exit and the entry are both at the open, and the
  new position's own stop or target can still fill later in the same bar.

When every walk gives the same fills, the way the bar ran did not matter and the bar is decided
by its path. When they differ, the bar is **ambiguous**. A bar that fills a resting entry at its
level and reaches both that entry's stop and its target is always ambiguous. An ambiguous bar is
decided, in order, by:

1. **Shorter bars.** When the profile allows it, the run can be given any number of levels of
   shorter bars of the same instrument (M5, M1 and S1 under H1, say). The coarsest level that
   covers the bar, its bars reaching the bar's own high and low within half a tick, replays the
   bar's period with the same live orders. A market order, and any order the bar's open is
   already past, still fills at the bar's own open. Each shorter bar is then walked from the
   close of the one before it. Where shorter bars are missing between them, an order lying
   between that close and the next open fills at its own price, timed at the bar after the gap,
   just as it does when the bar needs no replay. The rule for a gap is for the opens of the
   run's own bars, so a replay through minutes with gaps in them is not the same as a run on
   those minutes, where every one of their opens is the run's own. A
   shorter bar that is itself ambiguous is settled the same way one level down, and only at the
   shortest level, or where nothing covers, does the rule decide. How the levels are chosen and
   checked is in [intrabar-path.md](intrabar-path.md).
2. **The profile's rule:**
   - `pessimistic` (the default) takes the walk that leaves the account lower at the bar's
     close, counting the fills, their costs and any open position valued at the close;
   - `optimistic` takes the higher;
   - `shortest` takes the shorter walk, which is high first when the bar closes below its open
     and low first when above; when the close equals the open, the extreme nearer the open
     comes first;
   - `nearest` takes the extreme nearer the open first; when both are as far, it goes by the
     close as `shortest` does;
   - `random` draws from the run's seed and the bar's number, so a run repeats exactly.

   `pessimistic`, `optimistic` and `random` choose among all the walks of the bar, the turned
   ones included. `shortest` and `nearest` are rules about the order of the extremes, so they
   choose between the two plain walks; a bar where only a turned walk differs is still counted
   as ambiguous under them. When walks leave the account the same, `pessimistic` and
   `optimistic` take the shorter plain walk before the other, and a plain walk before a turned
   one.

Every run counts its ambiguous bars and how each was settled: by shorter bars with no rule
anywhere inside, **mixed** (shorter bars, but some shorter bar inside needed the rule), or by the
rule alone; the level that covered each; and its ambiguous trades, those with a bar or a shorter
bar decided by the rule anywhere from the entry's bar to the exit's.

**Limit.** A real path can visit an extreme more than once. The walks of a bar cannot see that;
shorter bars narrow it, down to the shortest level there is.

## Prices and Costs

- **Price basis.** The profile says whether the data's prices are the `bid` or the `mid`. On bid
  data a buy fills at the ask, the bid plus the spread, so a buy stop or buy limit (a long entry,
  or a short's stop and target) is reached when the ask reaches it, one spread before the bid
  does. On mid data half the spread goes on each side.
- **Costs** are listed per instrument; the first row whose pattern matches the symbol applies.
  Every figure is in the instrument's price units per unit of size, so results are in price
  units too; turning them into money needs contract sizes, which come later.
  - `spread`: the ask less the bid.
  - `slippage`: lost on each market, stop and forced fill, and on the close at the end of the
    data; not on limits or targets.
  - `commission`: charged on each fill.
  - `financing`: for each calendar day from one trading day to the next while a position is
    held over a trading day's end, long and short separately; a negative figure is paid to the
    position. An ordinary night is 1 day, a weekend 3, the 25 December holiday 2.

## Sessions and Forced Exits

- **Closed bars.** A bar the calendar says is shut for its whole period (a stray quote on a
  holiday, or in gold's daily pause) fills nothing. Orders wait for the next bar the market is
  open, and closed bars are counted. A bar that is open for part of its period fills on its
  whole range.
- **Forced exits.** `flat` is `never` (the default), `weekEnd` (before any day that does not
  trade), `dayEnd` (at the last moment each trading day trades, which is 13:45 New York on
  gold's 24 December) or `everyStop` (at every pause and early close as well).
  `flatMinutesBefore` moves the exit that many minutes earlier. The position is closed at the
  close of the last bar that opens before that point, as a market fill with costs. Resting
  entries are cancelled there, and no entry fills between that point and the stop.
- **End of data.** A position still open when the data ends is closed at the close of the last
  bar the exchange was open for. A stray quote after it fills nothing, here as anywhere.

## Profiles

A profile is a JSON file in `profiles/`, checked against `schemas/profile.schema.json` by a
hand-written check that names the path of each fault (`profile.costs[0].spread: must be a number
at least 0`). The default:

```json
{
  "id": "default",
  "name": "Plain, before costs",
  "prices": "bid",
  "ambiguity": "pessimistic",
  "finerBars": true,
  "flat": "never",
  "flatMinutesBefore": 0,
  "costs": [{"symbols": ".*", "spread": 0, "slippage": 0, "commission": 0, "financing": {"long": 0, "short": 0}}]
}
```

Every cost is 0, so results under it are before costs. A default spread would suit one
instrument and be wrong for the next; copy the file and set the costs of what you test.

## What a Run Returns

- **Trades.** Side, size, the entry and exit fills, the stop and target, the bars held, the
  gross result from the fill prices (after spread and slippage), the spread and slippage paid
  (already inside the gross), commission, financing, the net result, and whether it is
  ambiguous. Each fill gives its bar, its time, its price, why it happened (market, stop, limit,
  target, forced, reverse or end of data), how it filled (at the open, past its level at the
  open, at its level, or at the close), what decided it (the path, shorter bars or the rule) and
  the timeframe of the bar it filled in.
- **The path.** For every bar with a fill or a decided order, its waypoints in the order taken:
  the open, the extremes and fills along the walk used, then the close. A bar where the order
  did not matter follows the shorter walk; a bar settled by shorter bars gives their waypoints
  and times.
- **Counts.** Bars, closed bars, ambiguous bars (settled by shorter bars, mixed, and decided by
  the rule alone, with the level that covered each), trades and ambiguous trades.

## The Cases

Each case is a test in `packages/research/test/sim.test.ts`, on hand-built H1 bars written in
the calendar's own clock. Prices are open, high, low, close. Unless a case says otherwise the
profile is the default (no costs, pessimistic, never flat), and an entry decided at one bar's
close fills at the next bar's open.

### One Side Reachable (FX, Monday 2 March 2026)

| Bars | Orders | Expected |
|---|---|---|
| 11:00 100, 101, 99, 100.75; 12:00 100.75, 102.5, 100.5, 102.25 | Long at market, stop 98, target 102 | In at 100 at 11:00; out at the target, 102, at 12:00. Not ambiguous. Path: open, entry, low, high, close at 11:00, then open, low, exit, high, close at 12:00 (both close above their opens, so the low comes first) |
| 12:00 100.75, 101.25, 97.5, 97.75; slippage 0.25 | The same | In at 100.25; out at the stop less slippage, 97.75. Gross -2.5, slippage paid 0.5 |
| 11:00 100, 101, 99.75, 100.75 | Long stop at 100.5, stop 1 below the fill, target 2 above | In at 100.5 on the touch, stop 99.5 and target 102.5 untouched; closed at 100.75 when the data ends |

### Both Reachable (FX, Monday 2 March 2026)

| Bars | Orders | Expected |
|---|---|---|
| 11:00 100, 102.5, 97.5, 100.5 | Long at market, stop 98, target 102 | Pessimistic: out at the stop, 98, decided by the rule; 1 ambiguous bar, 1 ambiguous trade; the path kept goes low first. Optimistic: out at the target. Shortest: the stop (the bar closes above its open); with the close at 99.5, the target. Random: the same answer for the same seed, both answers across seeds |
| The same, with M1 bars 11:00 100, 102.5, 99.75, 102.25; 11:01 102.25, 102.25, 97.5, 99; 11:02 99, 100.75, 98.75, 100.5 | The same | In at 100 at the hour's open; out at the target, 102, at 11:00, decided by shorter bars (M1); 1 ambiguous bar, 0 decided by the rule, the trade not ambiguous. With shorter bars off in the profile, or with M1 bars that miss the bar's high, the rule decides |
| 11:00 100, 102, 98.5, 101.5 | Long stop at 101, stop 99 | Pessimistic: in at 101 and out at 99 in the same bar. Optimistic: in at 101 and still open at the close |
| 11:00 100, 102, 98, 100.5 | Long stop at 101 and short stop at 99 together | Pessimistic: short at 99 (1.5 down at the close, against 0.5 down for the long). Optimistic: long at 101 |

### A Resting Entry With Its Stop and Its Target in the Bar (FX, Monday 2 March 2026)

| Bars | Orders | Expected |
|---|---|---|
| 11:00 100, 102, 98.5, 101.5 | Long stop at 101, stop 99, target 101.75 | High first and low first both give the target; turned at the entry, the walk goes down through the stop, so the bar is ambiguous. Pessimistic: in at 101 and out at the stop, 99, gross -2, decided by the rule; the path kept is open, entry, exit, low, high, close. Optimistic: out at the target, 101.75. Shortest and nearest: the target, as the two plain walks agree, and the bar is still counted |
| The same, with M1 bars 11:00 100, 101.25, 99.75, 101; 11:01 101, 101.25, 98.5, 98.75; 11:02 98.75, 102, 98.75, 101.5 | The same | In at 101 at 11:00 and out at the stop, 99, at 11:01, both decided by shorter bars (M1); 0 decided by the rule. With M1 bars 11:00 100, 102, 99.75, 101.9; 11:01 101.9, 101.9, 98.5, 98.75; 11:02 98.75, 101.5, 98.75, 101.5, out at the target at 11:00 |
| The same, with M1 bars 11:00 100, 100.75, 99.75, 100.5; 11:01 100.5, 102, 98.5, 101.5; 11:02 101.5, 101.75, 101.25, 101.5 | The same | The 11:01 minute fills the entry and holds both exits, so it is ambiguous itself and the rule decides that minute: out at the stop, 99, under pessimistic and at the target under optimistic; the bar is counted as mixed |
| The same | Long stop at 101, stop 98, target 101.75 | Only the target is in the bar: out at 101.75, decided by the path, not ambiguous |
| The same | Short limit at 101, stop 101.75, target 99 | Pessimistic: out at the stop, 101.75. Optimistic: out at the target, 99 |
| 11:00 100, 101.5, 98, 98.5 | Long limit at 99, stop 98.25, target 101 | The mirror: both plain walks give the stop, and the turned walk the target. Pessimistic: out at 98.25. Optimistic: out at 101, gross 2 |
| The same | Short stop at 99, stop 101, target 98.25 | Pessimistic: out at the stop, 101. Optimistic: out at the target, 98.25 |

### A Gap Through a Stop (FX, Slippage 0.25)

| Bars | Orders | Expected |
|---|---|---|
| 12:00 opens at 97 | Long from 100.25, stop 98 | Out at the open less slippage, 96.75, worse than the stop |
| 12:00 opens at 103 | Long, target 102 | Out at the open, 103, better than the target, no slippage |
| 11:00 opens at 101.5 | Long stop at 101 | In at the open plus slippage, 101.75 |
| 12:00 100, 100.5, 99.75, 100.25; spread 0.5, no slippage | Short at market (sold at 100), stop 101 | Out at 101: the ask reaches 101 when the bid's high is 100.5. Gross -1, spread paid 0.5. On mid data only 0.25 of the spread is on the ask side, the stop is not reached, and the short is open at the end |

### A Gap in the Shorter Bars of a Replay (FX, Monday 2 March 2026)

The hour is 11:00 100, 102.5, 98.75, 102.25 unless a row gives another.

| Shorter Bars | Orders | Expected |
|---|---|---|
| M1 11:00 100, 100.5, 99.5, 100.25; 11:01 100.25, 101.5, 100.25, 101.5; no 11:02; 11:03 102.5, 102.5, 102, 102.25; 11:04 102.25, 102.25, 98.75, 99; 11:05 99, 102.25, 99, 102.25 | Long at market, stop 99, target 102 | The hour is ambiguous and is replayed. The target lies between the 11:01 close and the 11:03 open: out at 102, at its level, timed 11:03, decided by shorter bars. With the stop at 98 the hour is decided by its path and the fill is the same, 102 |
| M1 11:00 100, 100.5, 99.5, 99.5; no 11:01; 11:02 98.75, 99, 98.75, 99; 11:03 99, 102.5, 99, 102.25; slippage 0.25 | The same | Out at the stop less slippage, 98.75, at its level, timed 11:02; not at the 11:02 open less slippage |
| Hour 100, 102.5, 99.5, 102. M1 11:00 100, 100.75, 99.5, 100.75; no 11:01; 11:02 101.5, 102.5, 101.25, 102 | Long stop at 101, stop 0.75 below the fill, target 1.25 above | In at 101, timed 11:02, so the stop is 100.25 and the target 102.25; out at the target. An entry filled across a gap is filled before its bar starts, so nothing turns there |
| Hour 101.5, 103, 100, 102. M1 with no 11:00; 11:01 101.75, 103, 101.75, 102.75; 11:02 102.75, 102.75, 100, 100.25; 11:03 100.25, 102, 100.25, 102; slippage 0.25 | Long stop at 101, stop 100.5, target 102.5 | The hour's own open is past the entry: in at that open plus slippage, 101.75, timed 11:00 and decided by the path, whatever the first minute there is. Out at the target, 102.5, at 11:01 |
| The M1 bars of the first row to 11:03, as the bars of the run | Long at market, stop 99, target 102 | 11:03 is one of the run's own opens: out at that open, 102.5, past the target |

### An Exit at the End of the Session (FX, Monday 2 March 2026)

Bars at 13:00, 14:00, 15:00 and 16:00 on Monday, then 17:00 and 18:00, which start Tuesday's
trading day.

| Profile | Orders | Expected |
|---|---|---|
| `dayEnd`, slippage 0.25 | Long at 14:00 | Out at the 16:00 bar's close less slippage, 100.75, timed 17:00 |
| `dayEnd`, 60 minutes before | Long at 14:00 | Out at the 15:00 bar's close |
| `dayEnd`, 60 minutes before | Long stop at 105, resting five bars from 15:00 | No trade: the entry is cancelled at 16:00, though the 16:00 and 17:00 bars reach 105. Under the default it fills at 16:00 |
| `dayEnd` | Long decided at the 16:00 close | In at Tuesday's first open, 17:00 |
| `never`, financing 0.125 long, 0.0625 short | Long held Monday to Tuesday; long and short held Friday 6 March to Monday 9 March | Financing 0.125 for the night; 0.375 long and 0.1875 short for the weekend |

### A Holiday (Metals, 24 to 26 December 2025)

Gold stops at 13:45 New York on 24 December. 25 December does not trade. The 26 December
trading day opens at 18:00 on the 25th. Bars: 11:00, 12:00 and 13:00 on the 24th, a stray quote
at 15:00 on the 24th (low 97), a stray quote at 10:00 on the 25th (low 96), then 18:00 (opening
at 97.5) and 19:00 on the 25th.

| Profile | Orders | Expected |
|---|---|---|
| `dayEnd` | Long at 12:00, stop 98 | Out at the 13:00 bar's close, 99, timed 14:00, because of the 13:45 early close |
| `weekEnd` | The same | Out there too: the next day does not trade |
| `never`, financing 0.125 long | The same | The stray quotes fill nothing. The stop fills at the 18:00 open on the 25th, 97.5, past its level. Financing 0.25 (two days). 2 closed bars |
| `never` | Long decided at the 13:00 close on the 24th | In at the 18:00 open on the 25th, 97.5 |
| `never`, the data cut after the 15:00 quote | Long at 12:00, no stop | Closed where the data ends at the 13:00 bar's close, 99, timed 14:00: the last bar the exchange was open for, not the stray quote's 98 |

### The Gold Daily Break (Metals, Tuesday 3 March 2026)

Bars at 15:00 and 16:00, a stray quote at 17:00 inside the pause (low 97), then 18:00 (opening at
97.75) and 19:00.

| Profile | Orders | Expected |
|---|---|---|
| Default | Long decided at the 16:00 close | In at the 18:00 open, 97.75; 1 closed bar |
| Default | Long at 16:00, stop 98 | The stop fills at the 18:00 open, 97.75, past its level |
| `dayEnd` | Long at 16:00, stop 98 | Out at the 16:00 bar's close, 98.5, timed 17:00 |
| Default, on the FX calendar | The same bars | No pause: the long decided at 16:00 fills at the 17:00 open, 98.5, and the stop at 98 fills on the 17:00 bar |

### Limit Entries (FX, Monday 2 March 2026)

| Bars | Orders | Expected |
|---|---|---|
| 11:00 100, 100.25, 99.25, 99.75; slippage 0.25 | Long limit at 99.5 | In at 99.5 on the touch, with no slippage. With a low of 99.75 it does not fill |
| 11:00 100, 100.75, 99.75, 100.25; slippage 0.25 | Short limit at 100.5 | In at 100.5 on the touch. With a high of 100.25 it does not fill |
| 11:00 opens at 99; slippage 0.25 | Long limit at 99.5 | In at the open, 99, better than its level, with no slippage. A short limit at 100.5 with the open at 101 fills at 101 |
| 11:00 100, 100.25, 99.25, 99.75; spread 0.5 | Long limit at 99.5 | Not filled: the ask's low is 99.75. With a low of 99 it fills at 99.5. A short limit at 100.5 fills when the bid's high is 100.5 |
| 11:00 100, 100.25, 98.25, 99 | Long limit at 99.5, stop 98.5 | In at 99.5 and out at the stop, 98.5, in the same bar, decided by the path: the stop is reached after the entry whichever way the bar ran |

### Instructions (FX, Monday 2 March 2026)

Bars 11:00 100, 100.5, 99.75, 100.25; 12:00 100.5, 101.25, 100.25, 101; 13:00 101, 101.5, 100.75,
101.25.

| Profile | Instructions | Expected |
|---|---|---|
| Slippage 0.25 | Long at market at the 10:00 close, `exit` at the 11:00 close | In at 100.25 at 11:00; out at the 12:00 open less slippage, 100.25, as a market fill. Slippage paid 0.5 |
| Default | `exit` at the 10:00 close while flat, long at market at the 11:00 close | The exit does nothing; in at the 12:00 open and still open when the data ends |
| Default | Long stop at 101, good for five bars, at the 10:00 close | In at 101 at 12:00. With `cancel` at the 11:00 close, no trade |
| Default | Long at market at the 10:00 close, `cancel` at the 11:00 close | The position is left alone and is open when the data ends |

### A Commission (FX, Monday 2 March 2026)

| Bars | Orders | Expected |
|---|---|---|
| 11:00 100, 102.5, 99.75, 102.25; commission 0.125 | Long 2 at market, target 102 | Gross 4, commission 0.5 (two fills of two units), net 3.5 |

### Flat at Every Stop (an Exchange That Pauses From 12:00 to 13:00)

None of the shipped exchanges pauses in the middle of its day, so the test builds one. Bars at
09:00, 10:00 and 11:00, then 13:00, 14:00 and 15:00.

| Profile | Orders | Expected |
|---|---|---|
| `everyStop` | Long at market at the 09:00 close, and again at the 13:00 close | Out at the 11:00 bar's close, 100.75, timed 12:00, forced. The second entry is a new trade, in at 14:00 |
| `dayEnd` | The same | One trade, held through the pause; the second entry is ignored |
| `everyStop` | Long stop at 101.25, good for five bars, at the 10:00 close | Cancelled at the pause: no trade. With `dayEnd` it fills at 13:00 |

## Checks

- **The cases above**, each a test.
- **Planted faults.** `npm run faults -- simulator` makes each wrong change listed in
  `scripts/planted-faults/simulator.json` in turn, runs these tests against it, requires at
  least one to fail and names it, then puts the file back: always walking high first with no
  ambiguity check; no turn at a resting entry, in the run's bars and in shorter ones; a rule
  that leaves the turned walks out;
  filling a gap at the level instead of the open; letting closed bars fill;
  dropping the spread from a buy-side trigger, for an entry and for a short's exits; ignoring
  shorter bars; a forced exit at the next open instead of the bar's close; no commission;
  `everyStop` read as the day end; a cancel ignored; an exit ignored; a limit entry reached
  from the side a stop entry is; slippage on a limit entry; the last row used at the end of
  the data; the rule for a gap applied at the open of a shorter bar; and an order the bar's
  own open is past left for the first shorter bar. CI runs them on every push to `main` and
  every pull request, in a job of their own, so a set that no longer matches the code fails
  there.
- **The profile.** The default loads. A test ties the check's required fields and allowed
  values to the schema's. Each broken field gives a fault naming its path. The first matching
  cost row wins.
- **The sample data.** Gold's H1 bars from 3 August to 30 October 2026 (1,493 bars) are run with
  random entries on about one bar in seven while flat, with a stop and target 0.4 of a bar's
  range away, first alone and then with the M1 bars of the same period. Alone, 36 bars are
  ambiguous and the rule decides all 36. With the M1 bars, 31 are settled by them and 5 are
  mixed: in each, one minute bar reaches both the stop and the target, and the rule decides that
  minute (four of them at or just after the Sunday open). Up to the first ambiguous trade the
  two runs match trade for trade, and a second run gives an identical result. Each run takes a
  few milliseconds.

  A second run makes a third of its entries each market, stop and limit orders, a resting entry
  a quarter of the bar's range from its close and good for two bars: 192 trades alone, 112 of
  them from resting entries. In 31 of those the entry's bar reaches both its stop and its
  target, and none of the 31 is decided by its path. Alone, 77 bars are ambiguous and the rule
  decides all 77, in 76 trades. With the M1 bars, 78 bars are ambiguous, 77 are settled by them
  and 1 is mixed, leaving 1 ambiguous trade in 189.
- **Against a walk of the true path.** `packages/research/test/sim-reference.test.ts` draws a
  price that moves one unit a minute, builds minute bars and fifteen-minute bars from it, and
  places market, stop and limit entries with a stop and a target one to three units from the
  fill. A reference written in the test walks the minutes one at a time, so it never has to ask
  which extreme came first. Given the minute bars, the simulator's trades on the fifteen-minute
  bars are the reference's in 300 runs of 60 bars, with no rule used. Without them, in 2,000
  runs of 12 bars, every trade up to the first one a rule decided is the reference's: a bar
  the simulator calls decided by its path is never one the true path contradicts.
