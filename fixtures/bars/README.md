# Sample bars

One-minute bars for March 2026, kept exactly as exported (bytes unchanged) so the importer is
tested on real-world input, defects included.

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
- Prices carry trailing zeros trimmed (`0.7039` is `0.70390`): five decimals for AUDUSD, three
  for XAUUSD.
- Volume is the source's own measure, not exchange volume: a large notional figure for AUDUSD,
  a tick count for XAUUSD. Treat it as relative activity only.
- A minute with no price change can be missing; there is no row for it.

## Sessions seen in the data

Both follow the New York 17:00 day, so their UTC times move with US daylight saving
(8 March 2026 in this sample):

- **AUDUSD** trades continuously from Sunday 17:00 to Friday 17:00 New York time.
- **XAUUSD** opens Sunday 18:00 New York time, pauses daily from 17:00 to 18:00, and closes
  Friday 17:00.

Across the full history (not included here) the year-end holidays show as well: AUDUSD stops
for 25 December and 1 January; XAUUSD closes early on 24 and 31 December and reopens late on 25
December and 1 January.

## Known defects (deliberately left in)

- `AUDUSD-2026-03.csv` lines 14355 to 14357: placeholder rows `AUDUSD,20260314,00,0,0,0,0,0`
  (a two-digit time, zero prices and volume, dated a Saturday).

The full histories have more: nine placeholder rows in all for AUDUSD (six more on
29 April 2025), nine negative AUDUSD volumes (an integer overflow in the source), and one XAUUSD
line where two rows are joined with no line break between them. Apart from the placeholders,
neither history has a duplicate or out-of-order timestamp or a bar whose high and low do not
contain its open and close.
