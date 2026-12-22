# Exchanges and Instruments

Latticine reads bar files with an exchange's trading hours, and an instrument says what the
prices in a file are worth. Both are JSON files, checked against a schema when the server
starts and whenever one is saved.

The check the app runs is written by hand, and a test puts the same documents through it and
through the schema: whatever the schema refuses, the app refuses. A few rules only the app can
check (the time zone is one the system knows, a date is a day that exists, a symbol pattern is a
regular expression, the exchange an instrument names is there), and each schema lists its own.
Times are on a 24-hour clock, from `00:00` to `23:59`.

## Exchanges

An exchange (`exchanges/<id>.json`, schema `schemas/exchange.schema.json`) is a market's hours,
and nothing about live trading: only when it is open.

| Field | What it holds |
|---|---|
| `id`, `name`, `description` | The id is lower case words joined by hyphens, and the file is named after it |
| `timezone` | An IANA time zone name, such as `America/New_York`; daylight saving follows it |
| `dayStart` | The local time each trading day starts. A day that starts in the evening is named by the date it ends on |
| `weekdays` | The days that trade, by that name |
| `breaks` | Daily pauses in local time, `{from, to}`; a pause may run past midnight |
| `holidays` | Trading days that do not trade (below) |
| `earlyCloses` | `{date, time}`: closed from that local time until the next trading day starts |
| `symbols` | Regular expressions for files whose instrument is not set up |

Bars are built from the start of each trading day in the exchange's own time zone, so an H4
bar or a daily bar means the same thing in summer and winter. Sessions are set to the minute;
a bar shorter than a minute is inside the session when the minute it opens in is.

### Holidays

Each holiday is a date or a rule:

| Entry | Means |
|---|---|
| `"12-25"` | 25 December every year, wherever it falls |
| `"2026-11-26"` | That day only |
| `{"name": "Christmas Day", "date": "12-25", "weekend": "next"}` | 25 December; on a Saturday or Sunday it is kept on the next weekday that is not already a holiday in the list |
| `{"name": "Good Friday", "easter": -2}` | Days from Easter Sunday (Gregorian computus): -2 is Good Friday, 1 is Easter Monday |
| `{"name": "King's Birthday", "month": 6, "weekday": "mon", "nth": 2}` | The second Monday of June; `nth: -1` is the last |

Weekday dates are placed first, then the moved ones in list order. So with Christmas Day and
Boxing Day both marked `"next"`, a Saturday and Sunday pair is kept on Monday and Tuesday, and
a Sunday Christmas goes to Tuesday because Boxing Day keeps its Monday. A date moved past 31
December counts in the new year.

## Instruments

An instrument (`instruments/<symbol>.json`, schema `schemas/instrument.schema.json`). Saving one
whose exchange is not there is refused, with the exchanges there are named:

| Field | What it holds |
|---|---|
| `symbol`, `name`, `description` | The symbol as the data files name it, in capital letters (a data file that writes it in another case still matches); the file is named after it |
| `exchange` | The id of the exchange whose hours it trades in |
| `kind` | `fx`, `metal`, `index`, `future`, `stock`, `crypto` or `other` |
| `priceBasis` | What the prices in its files are: `bid`, `mid` or `last` |
| `tickSize` | The smallest step the price moves in |
| `tickValue` | What one tick is worth for one contract, in `currency` |
| `currency` | A three-letter code |
| `contractSize` | Units in one contract, such as 100,000 for a currency pair |
| `digits` | Decimal places a price is shown with |

Two ship with the app: AUDUSD (tick 0.00001, 100,000 a contract, 1 USD a tick) and XAUUSD
(tick 0.01, 100 troy ounces, 1 USD a tick).

A data file's exchange, unless you pick another, is its instrument's exchange; failing that,
the first exchange whose `symbols` patterns match its symbol; failing that, `utc`.

## Settings

**Settings**, beside **New** at the top right, opens a dialog with three sections:

- **General:** the theme (System, Light or Dark), and the data folders and settings folder in
  full.
- **Exchanges:** a list, each marked Shipped, Changed (your copy of a shipped one) or Yours,
  beside an editor for every field above. Holidays are entered as a date every year, one date,
  days from Easter, or a weekday of a month. Each but a single date can be named, and a date
  every year can be moved off a weekend.
  **Next 7 Days** shows the open hours over the coming week in exchange time and UTC, and the
  holidays this year and next.
- **Instruments:** every field above, with the data files that carry each symbol.

**New** and **Duplicate** start an entry; **Save** checks it first and lists any faults above
the fields, each naming its field; **Reset to Shipped** (on a changed one) and **Delete** (on
one of yours) remove your copy. Closing or switching with unsaved changes asks first. Saving
reloads the data files and exchanges, since a file's default exchange can change. Times are
typed on a 24-hour clock whatever the browser's own clock style.

## Your Own Copies

Saving an exchange or an instrument writes your copy to `~/.latticine/exchanges/` or
`~/.latticine/instruments/` (`LATTICINE_HOME` moves the folder). A copy with the id of a
shipped file replaces it until you reset it, which deletes the copy; a new id is yours alone.
The shipped files are never written to. Settings live in `~/.latticine/settings.json`.

A file in those folders that cannot be used (damaged JSON, a failed check, a name that does not
match its id) does not stop the app. It is left out, the start-up output names it with the
reason, and Settings lists it under Files Left Out. Saving an entry under the same name writes
a sound file over it. A damaged `settings.json` is treated the same way, with the defaults
standing in until a setting is saved. A save is refused when a file is already there whose name
differs from the new one only by case, because on a file system that ignores case one would
overwrite the other.

## API

| Route | Does |
|---|---|
| `GET /api/exchanges`, `GET /api/instruments` | Lists them, each as `{spec, source}`, where `source` is `shipped`, `changed` (your copy of a shipped one) or `user` |
| `PUT /api/exchanges/<id>`, `PUT /api/instruments/<symbol>` | Saves your copy; a fault comes back as 400 with every fault named by its path |
| `DELETE` on the same addresses | Deletes your copy |
| `GET /api/settings`, `PUT /api/settings` | The settings, with the data and settings folders and any files left out |

The server listens on 127.0.0.1 only and answers only requests addressed to
`127.0.0.1:<port>` or `localhost:<port>`, so a web page that points a name of its own at your
machine (DNS rebinding) is refused. Any request that changes something must be JSON, and one
that carries an `Origin` must come from the app's own address, so another site can neither
post a form to it nor script it. A request to `/api/` that a browser marks as coming from
another site, or from another port of this machine, is refused with 403, reads included, so a
page elsewhere cannot set the server to work. A program that is not a browser sends no such
mark and is answered.

Every answer carries a content policy (`default-src 'self'`, with `frame-ancestors 'none'`),
`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
`Cross-Origin-Resource-Policy: same-origin` and `Referrer-Policy: no-referrer`: the app loads
nothing from anywhere else, and no other page can put it in a frame. Under `npm run dev` the
policy also lets in what the development server adds to the page: scripts and styles written
into it, and that server's socket on this machine.

A request the server cannot read is answered as the mistake it is, with the reason in `error`:
400 for a body that is not JSON or not UTF-8, a field left out or of the wrong kind, or an
address that cannot be read, and 413 for a body over 1,000,000 bytes. A 500 means a fault in
the server itself, and it is printed where the server runs. The other things printed there
while it runs are a line for each file imported, or that could not be, and a line for work
that was stopped because its request was closed before the answer.
