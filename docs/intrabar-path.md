# The Path Inside a Bar

A bar gives its open, high, low and close, but not whether the high or the low came first. For
an analysis that only reads closes this does not matter. For a stop and a target in the same
bar, it decides the trade. Latticine reads the order from shorter bars of the same instrument
wherever it has them, and uses a stated rule only where it has not.

## Levels

Every data file of the same symbol with shorter bars is a **level**: an H1 chart of gold can be
read through its M5, M1 and S1 files, and through its own base bars when it was built from them
(an M5 chart of an M1 file). One second is the shortest bar a file can hold.

A level **covers** a bar when its bars opening inside the bar's period reach the bar's own high
and low, each within half a tick of the instrument (exactly, when the instrument is not set
up). Data from two sources rarely agree to the last digit, so half a tick is as close as two
prices that round to the same tick can be. A gap in the shorter bars is allowed as long as the
extremes are there; the path crosses it straight to the next bar's open, and the simulator
fills an order lying in the gap at its own price (see [simulator.md](simulator.md)). When M1
does not cover a bar but S1 does, S1 is used.

## Settling a Bar

1. The coarsest level that covers the bar stands for it, bar for bar.
2. Each of those shorter bars is read the same way, through the coarsest level below it that
   covers it.
3. Only the shortest bars reached leave the order of their own high and low to a rule. A bar
   that opens at one of its extremes needs no rule: the other extreme comes after.

So an H1 bar with M1 and S1 files is read as its sixty minutes, and each minute as its sixty
seconds where the S1 file covers that minute.

The simulator does the same with its orders, but stops going down as soon as the walks of a
bar give the same fills, since the way it ran can then make no difference to the trade. Its
walks are high first and low first and, where a resting entry fills inside the bar, the same
walk turned at the entry, which the view of a bar with no orders does not need. It walks a bar
that opens at one of its extremes both ways too: the price can come back to its open after the
other extreme, and an order resting between the two then fills differently. See
[simulator.md](simulator.md).

## How a Path Was Built

Each bar is in one of three classes:

| Class | Means |
|---|---|
| `data` | Shorter bars cover it, and every shorter bar inside is covered in turn wherever a level below has bars inside the bar. The path is known down to the shortest bars there are for that bar |
| `mixed` | Shorter bars cover it, but some shorter bar inside had nothing below to cover it, so the rule ordered it at a coarser level than the rest (a minute with no seconds in an hour where the other minutes have them) |
| `rule` | No shorter bars cover it. Its path is the rule's alone |

A level with no bars anywhere inside the bar does not count against it. With minutes for years
and seconds for the last month, an hour from last year read through its sixty minutes is
`data`: the path is as accurate as the data allows there. An hour from last month with a
minute missing from the seconds is `mixed`.

The simulator's counts use the same words for its ambiguous bars: settled by shorter bars with
no rule anywhere inside, mixed, or decided by the rule alone.

## The Rules

Five rules for the simulator, set in the execution profile:

| Rule | High first when |
|---|---|
| `pessimistic` | The high-first walk leaves the account lower at the bar's close (the default) |
| `optimistic` | The high-first walk leaves the account higher |
| `shortest` | The bar closes below its open (the shorter way round); on an equal close, the high is nearer the open |
| `nearest` | The high is nearer the open than the low; when both are as far, the bar closes below its open |
| `random` | A draw from the run's seed and the bar's place, so a run repeats exactly |

Where a bar has a turned walk too (see [simulator.md](simulator.md)), `pessimistic`,
`optimistic` and `random` choose among all its walks, and `shortest` and `nearest` between the
two plain ones.

`pessimistic` and `optimistic` need orders to compare, so a view of a bar with no orders offers
`shortest`, `nearest`, high first and low first.

## Times

A shorter bar's open and close are known to the second. Inside the shortest bars the times of
the high and low are not known; they are placed a third and two thirds of the way through the
bar and marked as estimated.

## The View

With **Path** on in a chart's toolbar, click a bar (a click, not a drag) to open its path
beside the chart. From the keyboard, with the chart in focus, Enter picks the bar in the middle
of the view:

- the bar's span in the exchange's own time, its open, high, low and close, its range in ticks
  when the instrument is set up, and its class;
- a small chart of the path: one level's bars as candles, picked under **Bars Drawn** when
  there are several, and the path through them, solid where the data set the order and dashed
  where the rule did, with O, H, L and C marked. Pointing at it reads out each step: its time
  (marked estimated inside a shortest bar), what it is, its price, and what set its order;
- the rule for the shortest bars: Shortest, Nearest, High First or Low First;
- **Previous** and **Next**, also on the left and right arrow keys; Escape closes it. The
  keys work with the focus on the chart or in the panel, and closing the panel puts the focus
  back on the chart;
- how the path was built, in sentences: the files and levels it came from, how many bars of
  each level the next level down read, any period with the market open and no bar, which
  extreme came first and whether the data or the rule says so, and how many shortest bars the
  rule ordered.

**Path** in a chart's toolbar shades every bar by its class, with the counts and the levels
read through above the chart. It is kept with the tab, and turning it off closes the path
beside the chart. On the sample files, gold's H1 file
comes out 2,001 `data` and 3,888 `rule`: the minute files start later than the hourly one, and
the hours before them have nothing shorter. AUDUSD M5 read from its own M1 file is `data`
throughout.

## API

| Route | Takes | Gives |
|---|---|---|
| `POST /api/bar-path` | `dataset`, `timeframe`, `t` (the bar's open, UTC seconds), and optionally `calendar` and `rule` | The bar, the instrument's tick and digits, the shorter bars of each level inside the bar, and the path: its class, waypoints, the levels used, the shortest timeframe reached, how many shortest bars the rule ordered, and which extreme came first |
| `POST /api/path-coverage` | `dataset`, `timeframe`, and optionally `calendar`; `from` and `to` are read for a large file only, and any other file ignores them | The class of every bar on the chart, one letter a bar (`d`, `m` or `r`), the counts, the levels there were to read (each marked `cut` when it holds more bars across the chart than one read gives, so that only its latest were read), and what the chart's own read covers (`read`, see [the data store](data-store.md#the-limit-on-one-read)) |

Both read the bars the chart reads, and both refuse a timeframe shorter than the file's own.

## Ticks Later

A tick is a bar whose open, high, low and close are equal. It covers a bar exactly and never
needs a rule, so tick data would fit as one more level under the shortest bars, with nothing
else changed.

## Checks

`packages/research/test/path.test.ts` builds bars by hand:

- an ambiguous minute read through its seconds; the same minute with no seconds left to the
  rule, making the hour mixed; seconds that miss the minute's high, or its low, not covering it;
- a gap with the extremes still there; the extremes inside the gap, so the minutes do not cover
  the hour and the seconds do; and the rule when no level reaches them;
- half a tick: a minute 0.005 below the hour's high covers it with a tick of 0.01, and 0.006
  below does not; with no tick, only an exact match covers;
- the `nearest` rule, on its own and in a run;
- the path of one hour for the view: alone, through minutes and seconds (with the bars each
  level used, those it covered and those missing), and mixed;
- the simulator and the view giving the same path through an hour under `shortest`;
- a level with bars on another day only, which leaves the hour `data`, and the edges of the
  span a level must have bars in (from the open up to, not including, the close).

`packages/server/test/path.test.ts` builds the levels from data files:

- every file of the symbol with shorter bars that has bars in the span, and the chart's own
  file when its bars are shorter than the chart's;
- two files of one timeframe merged by time, the chart's own bars kept where both have one;
- a large file of seconds read by range: M5 bars all `data` except the one with a minute
  missing from the seconds, and minutes read through their seconds;
- the instrument's tick: a minute 0.4 of a tick off its seconds' high is covered, 0.6 is not;
- the routes, and the reasons they give for a request they cannot answer.

On the sample data, gold's 1,493 H1 bars from 3 August to 30 October 2026 read through its M5
and M1 files are all `data`, in about 5 ms, since all three files come from the same minutes;
AUDUSD's 18,430 M5 bars read through its M1 file are all `data` too.

**Planted faults.** `npm run faults -- path within server-path` makes each wrong change in those
three sets in `scripts/planted-faults/` in turn, runs the tests above against it, requires at
least one to fail and names it, then puts the file back. In the reading of a bar: levels
ignored, no going down a level, the tolerance ignored, the nearest rule reversed, the view not
going below the first level, a level counted as covering when it misses the low, and levels
kept that have no bars inside the bar. In building the levels from files: the other file's bar
kept on a tie, the chart's own file not put first, a large file read past the bar's close,
files of the chart's own timeframe taken, another symbol's files taken, and the instrument's
tick ignored. CI runs them on every push to `main` and every pull request.
