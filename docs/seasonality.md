# Seasonality

Seasonality lays a file's bars out as a grid of local time of day against weekday and shows,
for each cell, the mean return, range and volume of the bars that fall in it. A grid has many
cells, and in a grid of noise about one cell in twenty looks unusual at the 5% level by chance.
So every figure is judged by simulation and corrected for the number of figures in its grid.

It reports what the data shows. It is not advice to trade.

## The Grid

- **Bars.** The file is resampled to M15, M30, H1 or H4 bars on the chosen exchange, so the
  buckets sit on local clock times whatever the season. A trading-day range (from and to) can
  limit the sample. With no range, a file of more than a million bars is read for its last 42
  days, and any other file whole.
- **Rows** are local times of day in the exchange's time zone, following daylight saving. They
  start at the exchange's day start, so on a New York 17:00 day they read 17:00, 18:00 and
  on to 16:00, and a trading day reads top to bottom. A row in which the exchange is shut
  throughout, such as gold's 17:00 to 18:00 New York pause, is marked as a pause.
- **Columns** are the weekday of the trading day, which is the weekday of the date the trading
  day ends on (as `session.weekday` gives it). On a 17:00 day, Sunday 18:00 is the first
  bar of Monday's trading day, so it is in Monday's column.
- **Margins.** Beside the cells, each row has a margin (that time of day on every weekday: the
  session profile) and each column has one (that weekday at every time).

With UTC as the exchange the same gold file shows why local time matters. The New York pause is
22:00 UTC in winter and 21:00 UTC in summer, so a UTC grid has two half-empty rows where the
local grid has one empty row.

## The Measures

Each bar gets a value for each measure. A figure is the mean over its bars, and its difference
is that mean less the mean over every bar.

| Measure | Each bar's value | Shown as |
|---|---|---|
| Return | ln(close / previous close) | basis points |
| Range | ln(high / low) | basis points |
| Volume | the bar's volume over the mean bar volume of its trading day and the two trading days either side | times the average |

- **Return** is close to close, so the first bar after a pause or a weekend carries the gap.
- **Volume** is relative because a file's volume can change level for reasons that have nothing
  to do with the time of day. The sample gold file's volume jumps about a hundredfold in May 2026
  when its source changed units; plain means would be almost all from the months after. The
  five-day window holds every weekday, so the shape within the day and the week survives. A file
  with no volume gets no volume grid.

A figure from fewer than 10 bars is shown but not tested, and is not counted in the corrections.

## Significance by Simulation

Each tested figure gets a two-sided p-value by equal tails: twice the smaller of the shares of
simulated differences at or above, and at or below, the measured one, each counted as
(b + 1) / (m + 1). The detail for a figure also gives the middle 95% of its simulated
differences.

### Returns: Sign Flips

Each simulation keeps every bar's return, less the all-bar mean, in its own place and gives it
a random sign. A busy hour keeps its large returns and a quiet hour its small ones, so each
cell is judged against the spread it really has. This assumes a return is as likely to be up as
down, for a given size.

Moving returns between hours instead would judge a busy hour against the whole day's spread,
which is too narrow for it: busy cells would look significant on pure noise, and quiet cells
could never pass.

### Range and Volume: Day Blocks

Range and volume rise and fall with the hour and with the day (a volatile day is volatile in
every hour), so their simulations move whole days. Each simulation:

1. rotates each trading day's bars by a random number of places within that day, so neighbouring
   bars stay neighbours and the day's level stays with the day; and
2. shuffles whole days among the weekday labels, so the weekday margins can move too.

## Corrections

Each measure is one family: every tested cell plus the row and column margins, 149 figures for
an H1 grid of five weekdays. Two corrections are given for every figure.

- **Family-wise (max-T)**, the default in the tab. Each figure's difference is standardised by
  the mean and spread of its own simulated differences. A figure's adjusted p-value is the share
  of simulations in which the largest standardised difference anywhere in the family is at
  least as large as the figure's own (single-step max-T, Westfall and Young, 1993). This allows
  for cells that share days and so move together. Standardising lets a quiet hour pass beside
  busy ones. At 5%, the chance that any figure in a grid of noise passes is about 5%.
- **False discovery rate (Benjamini-Hochberg)** on the raw p-values. At 5%, about 5% of the
  figures that pass are expected to be false.

The tab draws figures that do not pass the chosen correction pale, with their value still
readable, and states how many figures have a raw p at or below 0.05 against how many that
would be by chance.

**Simulations.** The default is 9,999 (from 999 to 99,999). The false-discovery correction
needs the room: in a family of 149, a figure that passes alone needs a raw p of at most
0.05 / 149, about 0.00034, and 999 simulations cannot give a p below 0.002. Max-T can pass a
figure at any number of simulations, since its smallest value is 1 / (m + 1). Figures times
simulations may not pass 15,000,000 (about 120 MB held at once), so an M15 grid stops near
25,800 simulations and an M30 grid near 51,200; a request over that is refused, with the most
the grid can take.

An H1 grid of a year takes about two seconds. A grid is worked out in turns, with other
requests answered between its simulations, and it stops when the page that asked for it is
closed or reloaded.

## Determinism

Every simulation draws from the seed and its own number, so the same request gives the same
result, byte for byte apart from the elapsed time each answer carries (`ms`).

## Limits

- The sign flips assume symmetric returns. Day blocks assume that, without a time-of-day effect,
  a day's bars could have come in any rotation.
- The volume window uses days on both sides of a bar. That is fine for a description of the
  past; it is not something known at the time.
- Figures for a narrow date range have few bars per cell; more of them fall under the 10-bar
  minimum, and the corrections make the remaining ones harder to pass.
- Seasonality runs on the server's request thread; very long runs will move to background jobs.
  A run goes on while another tab is looked at, and its tab shows it as running until the result
  arrives. Closing the tab stops it. A result is kept while the page is open and is not saved.
- One read gives at most 2,000,000 bars, the latest in the dates (see
  [the data store](data-store.md#the-limit-on-one-read)). Every result states the bars read and
  the first and last of them, and says when the dates hold more bars than were read.

## Checks

The tests (`packages/research/test/season.test.ts`):

- **Daylight saving.** On the sample gold file, the 17:00 New York row is empty both before and
  after the clocks changed on 8 March 2026, while on a UTC grid the empty hour moves from 22:00
  to 21:00.
- **Planted effects are found.** A return planted in a quiet hour, beside busy hours with three
  times the spread, passes both corrections and has the smallest family-wise p of any cell. On a
  UTC grid the same effect is split between two hours and is weaker in each. A planted range
  cell, a planted volume cell and a busier Friday are found too.
- **Noise shows nothing once corrected.** Over 100 seeds of noise, about 5% of figures have a raw
  p at or below 0.05, while the share of grids with any figure passing either correction stays
  within the 99.9% binomial range of 5%. With busy hours added, returns still pass at that rate,
  and the range pattern, which is real, is found.
