# The Data Store

Import writes, analysis reads. A bar file is read through the importer once and its bars are
kept in a binary store; charts and analyses read the store and never the source file. A file
of any size can then be used, because the importer takes it a block at a time, and a file that
is new or has changed is taken in when it is seen, with no restart.

The store holds nothing the source files do not. It can be deleted at any time and is built
again from them, while the app runs too: what is missing is imported again at the next request
that reads bars.

## When a File Is Imported

- The data folders are looked at when the server starts and again on every request that reads
  bars: one `stat` for each file. A file is imported the first time it is seen, and again when
  its size or the time it was changed is different from what the store recorded.
- A file under 64 MB is imported at once, which takes about a second at most. A larger one is
  imported in the background, one at a time, in blocks of about 2 MB, so the server goes on
  answering. Until it is in, the file is listed apart from the others with how far its import
  has got, and a chart of it waits and then opens by itself.
- A file that cannot be imported (no header row, or no date, open, high, low or close column)
  is listed with the reason, and the other files are served as usual. It is tried again when
  the file changes.
- A file taken out of the data folder stops being listed. What the store holds for it stays
  on disk until you delete it.
- A file whose rows are not in time order is sorted in a second pass, and of several bars for
  one time the first in the file is kept. The import report counts both.
- A file with rows but no row that can be read (every date written day first, for example) is
  imported as a data set with no bars. Its report counts the rows refused, and how many of
  them had a date that was not year first.

A file is taken as unchanged when its path, its size and the time it was changed are all what
the store recorded. If you put a different file of exactly the same size and time in its
place, delete its folder in the store, or the whole store.

## Importing Ahead of Time

```sh
npm run import                  # every bar file in the data folders that is new or changed
npm run import -- <file> ...    # only these: a path, a file name or an id
```

The command reads the same folders as the app and runs the same import, so it can be run while
the app is open. It prints how far each import has got, then the bars kept, the dates they
cover, and what the importer dropped or counted. It ends with a failure if a file could not be
imported.

## Where It Is

In `store` inside the settings folder (`~/.latticine/store`), or in the folder
`LATTICINE_STORE` names. Settings, General shows the folder in use. The store takes 48 bytes
for each bar, so fifty million one-second bars are 2.4 GB: about four fifths of the size of
the CSV they came from.

```
store/
  AUDUSD-M1-2026-08-to-2026-10-4f0c9a1e/
    t.f64  o.f64  h.f64  l.f64  c.f64  v.f64
    manifest.json
```

- Each data set has a folder named by its id (the file name without its ending) and a few
  characters of a hash, which keep apart two ids that differ only by case.
- The six column files hold one 8-byte float for each bar, in time order: the time the bar
  opens in UTC seconds, the open, high, low and close, and the volume. Every value is held
  exactly as the importer read it. The byte order is the machine's own.
- `manifest.json` is written last. It records the layout version, the byte order, the source
  file (its path, size, the time it was changed and the SHA-256 of the bytes that were
  imported), the symbol, the timeframe, the bar count, the first and last bar, the whole
  import report, and when the import finished.
- An import writes to a working folder whose name starts `.importing-` and moves it into place
  whole, so a data set is never seen half written. A working folder left by an import that
  was interrupted is cleared at the next start.
- A data set written in another layout version, or on a machine of the other byte order, is
  imported again.

## Reading

A range of bars is found by a binary search on the time column and read with one read for each
column. A file of more than a million bars is read by date range: the range asked for, or the
last 42 days when none is given. Any other file is read whole, up to the limit on one read
below.

| Route | Gives |
|---|---|
| `GET /api/datasets` | The data files whose bars can be read: id, symbol, file name, size, default exchange, timeframe, first and last bar, bar count, and whether it is read by range |
| `GET /api/imports` | The data files that cannot be read yet: each one being imported, with the part done (0 to 1), and each that failed, with the reason |
| `GET /api/bars` | The bars of one data file for a chart, with the import report and what the read covers |

### The Limit on One Read

One read gives at most 2,000,000 bars. Of a range that holds more, the latest are read, the
ones up to its To end, and the answer says so. An answer built on the bars of a range carries
what its read covers:

| Field | Meaning |
|---|---|
| `first`, `last` | The first and last bar read, UTC seconds |
| `bars` | The bars read |
| `inRange` | The bars the range holds |
| `cut` | True when the range holds more bars than were read |
| `limit` | The most bars one read gives |

`/api/bars`, `/api/series` and `/api/path-coverage` carry it as `read`. An event study and a
seasonality grid carry one for each file they read, as `reads`. The path of one bar
(`/api/bar-path`) reads only the bars around that bar and carries none. A chart whose read was cut
says how many bars its dates hold and where the bars it shows begin. When a level of shorter
bars was cut, the legend of the shading says so: the earlier bars of the chart are classed
without that level.

The last reads are kept, by data set, the hash of what was imported, and range, so a chart,
its indicators and its shading share one read. Together the reads kept hold no more bars than
one read gives, which is about 100 MB at the limit.

`LATTICINE_READ_BARS` changes the limit, and Settings, General shows the figure in use. What a
figure costs was measured on ten million one-second bars, asking for the widest range there
is. The figures are the most memory the server held:

| One read gives | Chart at H1, two indicators, shading | Chart at S1, the same |
|---|---|---|
| 1,000,000 bars | 0.25 GB | 1.1 GB |
| 2,000,000 bars | 0.4 GB, about half a second an answer | 2.1 GB, one to three seconds an answer |
| 5,000,000 bars | 0.85 GB | 4.6 GB |

A chart at the timeframe of the file sends every bar to the page, with a value for each bar
from each indicator, and that is what costs: about 1 GB for each million bars, against 0.1 GB
when the bars are built into longer ones. Node allows itself about 4 GB by default, so the
limit is set where the heaviest case stays at half of that.

## Why Column Files

Three stores were measured on fifty million generated one-second bars, a 2.94 GB CSV, each
filled through the same importer and each read back into arrays of 8-byte floats. All three
gave identical bars for every range.

| | Column files | An embedded SQL database | An embedded columnar engine |
|---|---|---|---|
| Import | 39 s | 72 s | 52 s |
| Size on disk | 2,400 MB | 2,475 MB | 543 MB |
| Read one day | 1 to 3 ms | 45 to 54 ms | 16 to 22 ms |
| Read one month (1.9 million bars) | 15 ms | 1.2 s | 0.12 s |
| Read one year (22.6 million bars) | 0.15 s | 12 to 14 s | 1.2 to 1.3 s |
| To install | nothing | nothing | a native package for each platform |

The importer alone takes 38 of those 39 seconds, so the import cannot be made much faster by
the store. The column files read fastest by a wide margin and add nothing to install; what
they cost is disk space. The store sits behind one small interface (`BarStore` in
`packages/server/src/store.ts`), so another engine can take its place.

The app itself still hands bars to analysis as plain lists, and turning the floats into lists
costs more than reading them: on ten million one-second bars a day reads in 8 ms, a month in
70 ms and all ten million in 0.46 s. The import of that file takes 8 s, with no pause longer
than 54 ms and 350 MB in use.
