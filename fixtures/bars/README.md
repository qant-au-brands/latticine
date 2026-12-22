# Sample Bars

Two kinds of file, for AUDUSD and XAUUSD:

- **Raw:** one-minute bars for March 2026, kept exactly as exported (bytes unchanged) so the
  importer is tested on real-world input, defects included.
- **Derived:** built from each instrument's full one-minute history by
  `scripts/build-sample-bars.ts`, with the app's own bar builder and the exchange whose symbol
  patterns match the file (the script does not read the instrument files; for these two
  symbols they name the same exchange):

| Timeframe | Trading days | AUDUSD bars | XAUUSD bars |
|---|---|---|---|
| D1 | whole history (from 5 August 2003 and 6 May 2003) to 30 October 2026 | 6,049 | 6,088 |
| H1 | 3 November 2025 to 30 October 2026 | 6,176 | 5,889 |
| M30 | 3 August to 30 October 2026 | 3,072 | 2,985 |
| M15 | 3 August to 30 October 2026 | 6,144 | 5,970 |
| M5 | 3 August to 30 October 2026 | 18,430 | 17,910 |
| M1 | 3 August to 30 October 2026 | 91,526 | 89,548 |

Derived files use the same format, with each bar labelled by the instant its period opens on
the calendar (a D1 bar opens at 17:00 New York, 21:00 or 22:00 UTC the evening before its
trading day, even for gold, whose first trade of the day is at 18:00). The script drops the
rows the importer drops (nine AUDUSD placeholder rows, one malformed XAUUSD line) and sums
the nine negative AUDUSD volumes as zero. Over the whole history, 9,684 AUDUSD and 68,145
XAUUSD minutes fall where today's calendars say the market is shut (older years kept other
hours); they are kept in the bars they fall in. `packages/core/test/derived.test.ts` checks,
over the days two files share, that each longer file is exactly what the app builds from a
shorter one (so the D1 file is checked against the H1 file for its last 12 months only), and
that the H1 file matches the raw March file.

To rebuild them from a full history file (header and columns as below):

```
npx tsx scripts/build-sample-bars.ts AUDUSD.txt XAUUSD.txt
```

## Raw Files

| File | Instrument | Rows | Line endings |
|---|---|---|---|
| `AUDUSD-2026-03.csv` | Australian dollar against US dollar | 31,793 | CRLF |
| `XAUUSD-2026-03.csv` | Spot gold in US dollars | 30,476 | LF (header line CRLF) |

## Format

```
<TICKER>,<DTYYYYMMDD>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>
AUDUSD,20260301,220000,0.70389,0.7039,0.70341,0.70344,13740000
```

- Date `YYYYMMDD` and time `HHMMSS`, in **UTC**, labelling the minute the bar **opens**.
  The importer also reads a date written year first with `-`, `/` or `.` between its parts, and
  a time as `HH:MM` or `HH:MM:SS`. A date written day first or month first is refused, not
  guessed at, and so is a day or a time that does not exist.
- Prices carry trailing zeros trimmed (`0.7039` is `0.70390`): five decimals for AUDUSD, three
  for XAUUSD.
- Volume is the source's own measure, not exchange volume: a large notional figure for AUDUSD,
  and for XAUUSD a count whose scale changes in May 2026 (about 15 thousand an hour before,
  between one and two million from June). Treat it as relative activity only, and for gold only
  within one side of that change.
- A minute with no price change can be missing; there is no row for it.

## Sessions Seen in the Data

Both follow the New York 17:00 day, so their UTC times move with US daylight saving
(8 March 2026 in this sample):

- **AUDUSD** trades continuously from Sunday 17:00 to Friday 17:00 New York time.
- **XAUUSD** opens Sunday 18:00 New York time, pauses daily from 17:00 to 18:00, and closes
  Friday 17:00.

Across the full history (not included here) the year-end holidays show as well: AUDUSD stops
for 25 December and 1 January; XAUUSD closes early on 24 and 31 December and reopens late on 25
December and 1 January.

## Known Defects (Deliberately Left In)

- `AUDUSD-2026-03.csv` lines 14355 to 14357: placeholder rows `AUDUSD,20260314,00,0,0,0,0,0`
  (a two-digit time, zero prices and volume, dated a Saturday).

The full histories have more: nine placeholder rows in all for AUDUSD (six more on
29 April 2025), nine negative AUDUSD volumes (an integer overflow in the source), and one XAUUSD
line where two rows are joined with no line break between them. Apart from the placeholders,
neither history has a duplicate or out-of-order timestamp or a bar whose high and low do not
contain its open and close.

## Generated Bars

When a test or a trial needs more bars than these files hold, `scripts/generate-bars.ts` writes a
file of any length in the same format:

```sh
npx tsx scripts/generate-bars.ts --out <file> --bars 5000000 --timeframe S1 --seed 1
```

The prices are a seeded random walk under the symbol `GENBAR`: they are not market data, and
nothing in them can be predicted. The same options give the same file. With `--faults`, one row
of each kind the importer must refuse is planted and listed with its line number. Generated
files are written where you point them and are never kept in this folder. A file put in a data
folder is imported when it is next looked for; `npm run import` imports a large one ahead of
time (see [docs/data-store.md](../../docs/data-store.md)).
