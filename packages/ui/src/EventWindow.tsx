import {type FormEvent, useEffect, useMemo, useRef, useState} from 'react';
import {atLeast, type CalendarSpec, type Timeframe, TIMEFRAME_SECONDS, TIMEFRAMES} from '@latticine/core';
import {api, ApiError, type BarsResponse, type DatasetInfo, type EventRow, type EventStudyResult} from './api.ts';
import {Chart, type PlottedIndicator} from './Chart.tsx';
import {DateField} from './DateField.tsx';
import {Distribution} from './Distribution.tsx';
import type {EventDoc} from './model.ts';
import {NumberField} from './NumberField.tsx';
import {startRun, useRun} from './runs.ts';
import {ReadLines} from './ReadLines.tsx';
import {eventRequest} from './study.ts';

interface Props {
  doc: EventDoc;
  datasets: DatasetInfo[];
  calendars: CalendarSpec[];
  onChange(doc: EventDoc): void;
}

/** Why a study was not run, or what the server said of it. `at` is a place in `condition`, the condition as it was run. */
interface Refusal {
  message: string;
  at?: number;
  condition: string;
}

/** Basis points to two places, without a minus sign on a value that rounds to zero. */
const bp = (v: number) => (Number.isFinite(v) ? (Math.abs(v) < 0.005 ? 0 : v).toFixed(2) : '-');
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const pValue = (v: number | undefined) => (v === undefined ? '' : v.toFixed(3));
const whole = (n: number) => n.toLocaleString();

/** Bars ahead, as typed: "1, 5, 20". Null when any part is not a whole number. */
function parseHorizons(text: string): number[] | null {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  const values = parts.map(Number);
  return parts.length > 0 && values.every(v => Number.isInteger(v) && v > 0) ? values : null;
}

export function EventWindow({doc, datasets, calendars, onChange}: Props) {
  // The run of this tab is kept outside the window, which is not there while another tab is shown. Results are not saved.
  const {running, done: run, error: refused} = useRun<EventStudyResult, Refusal>(doc.uid);
  // What the form itself refuses, before anything is asked of the server.
  const [invalid, setInvalid] = useState<Refusal | null>(null);
  const error = invalid ?? refused;
  const [horizonsText, setHorizonsText] = useState(doc.horizons.join(', '));
  const [picked, setPicked] = useState(0);
  const conditionInput = useRef<HTMLInputElement>(null);

  const files = doc.datasets.map(id => datasets.find(d => d.id === id));
  const symbols = files.map((f, k) => f?.symbol ?? doc.datasets[k]!);
  const allowed = TIMEFRAMES.filter(tf => files.every(f => !f || atLeast(tf, f.baseTimeframe)));
  const large = files.some(f => f?.large);
  const set = (patch: Partial<EventDoc>) => onChange({...doc, ...patch});

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const horizons = parseHorizons(horizonsText);
    if (!horizons) {
      setInvalid({message: 'bars ahead must be whole numbers, such as 1, 5, 20', condition: doc.condition});
      return;
    }
    setInvalid(null);
    set({horizons});
    const request = eventRequest(doc, horizons);
    startRun(
      doc.uid,
      signal => api.eventStudy(request, signal),
      (err): Refusal => ({message: String((err as Error).message ?? err), at: err instanceof ApiError ? err.at : undefined, condition: request.condition}),
    );
  };

  // A refusal that names a place in the condition puts the caret there, when it arrives in a
  // window that is shown: not again on a return to the tab.
  const placed = useRef(refused);
  useEffect(() => {
    if (refused === placed.current) return;
    placed.current = refused;
    if (refused?.at !== undefined && conditionInput.current) {
      conditionInput.current.focus();
      conditionInput.current.setSelectionRange(refused.at, refused.at);
    }
  }, [refused]);

  const result = run?.result ?? null;
  // Held to the instruments of the result shown: the next result can have fewer.
  const shown = result ? Math.min(picked, result.instruments.length - 1) : 0;
  const instrument = result?.instruments[shown] ?? null;

  return (
    <section className="chart-window event-window">
      <div className="toolbar">
        <strong className="symbol">Event Study</strong>
        <span className="muted">{symbols.join(', ')}</span>
        <div className="segmented" role="group" aria-label="Timeframe">
          {TIMEFRAMES.filter(tf => TIMEFRAME_SECONDS[tf] >= 60 || allowed.includes(tf)).map(tf => (
            <button
              key={tf}
              className={tf === doc.timeframe ? 'on' : ''}
              aria-pressed={tf === doc.timeframe}
              onClick={() => set({timeframe: tf as Timeframe})}
              disabled={!allowed.includes(tf)}
              title={allowed.includes(tf) ? undefined : 'Not every file in the study holds bars this short'}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>

      <form className="event-form" onSubmit={submit}>
        <label className="condition">
          Condition
          <input
            ref={conditionInput}
            type="text"
            spellCheck={false}
            placeholder="RSI(14) < 30, or C > C[1] and C[1] > C[2] and C[2] > C[3]"
            value={doc.condition}
            onChange={e => set({condition: e.target.value})}
            aria-invalid={error?.at !== undefined}
          />
        </label>
        {large && (
          <>
            <label title="A large file is read by date range: its last 42 days when both dates are empty. Any other file is read whole. The result states what was read.">
              From
              <DateField value={doc.from} onChange={from => set({from})} />
            </label>
            <label title="The last day to read of a large file; its last bar when empty.">
              To
              <DateField value={doc.to} onChange={to => set({to})} />
            </label>
          </>
        )}
        <label title="One to six horizons, each from 1 to 500 bars">
          Bars Ahead
          <input type="text" className="horizons" value={horizonsText} onChange={e => setHorizonsText(e.target.value)} />
        </label>
        <label title="Simulated draws behind each p-value, 19 to 20,000">
          Simulations
          <NumberField min={19} max={20000} step={1} value={doc.simulations} onChange={simulations => set({simulations})} />
        </label>
        <label title="The same seed gives the same result">
          Seed
          <NumberField step={1} value={doc.seed} onChange={seed => set({seed})} />
        </label>
        <button type="submit" className="primary" disabled={running || !doc.condition.trim()}>
          {running ? 'Running…' : 'Run'}
        </button>
        {run && !running && <span className="muted">Ran in {run.seconds.toFixed(1)} s</span>}
      </form>

      {error && (
        <div className="event-error" role="alert">
          <span>{error.message}</span>
          {error.at !== undefined && error.condition && (
            <code className="caret-line">
              {error.condition.slice(0, error.at)}
              <mark>{error.condition.slice(error.at, error.at + 1) || ' '}</mark>
              {error.condition.slice(error.at + 1)}
            </code>
          )}
        </div>
      )}

      <div className="event-body">
        {!result ? (
          <div className="event-intro muted">
            <p>
              Write a true-or-false condition and press Run. Each bar where it is true is an event. The study compares the returns over the next bars with those of every bar, which is
              what a random filter on for the same share of bars gives, and judges the difference by simulation.
            </p>
            <p>A condition that reads the instruments&rsquo; own prices is run again on rebuilt series, which takes a few seconds.</p>
          </div>
        ) : (
          <>
            <TestNote result={result} />
            <ReadLines reads={result.reads} />
            <ResultsTable result={result} />

            {result.instruments.length > 1 && (
              <div className="segmented instrument-picker" role="group" aria-label="Instrument">
                {result.instruments.map((inst, k) => (
                  <button key={inst.symbol} className={k === shown ? 'on' : ''} aria-pressed={k === shown} onClick={() => setPicked(k)}>
                    {inst.symbol}
                  </button>
                ))}
              </div>
            )}
            {instrument && (
              <>
                <p className="instrument-line">
                  <strong>{instrument.symbol}</strong>: {whole(instrument.events)} events in {whole(instrument.sample)} sample bars ({pct(instrument.share)}) of {whole(instrument.bars)}; the condition reads back{' '}
                  {whole(instrument.warmup)} bar{instrument.warmup === 1 ? '' : 's'}, so simulated events move at least {whole(instrument.minimumOffset)} bars
                  {instrument.ar && `; autoregression order ${instrument.ar.order}`}.
                </p>
                <div className="distributions">
                  {instrument.histograms.map(h => (
                    <Distribution key={`${instrument.symbol}-${h.horizon}`} histogram={h} />
                  ))}
                </div>
                <p className="hint distribution-key">
                  <span className="swatch events" /> after events <span className="swatch all" /> all bars (the random filter), as a share of each
                </p>
                <EventChart dataset={files[symbols.indexOf(instrument.symbol)]} calendars={calendars} result={result} instrument={instrument} />
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function TestNote({result}: {result: EventStudyResult}) {
  const n = result.simulations;
  const smallest = Math.min(1, 2 / (n + 1));
  return (
    <p className="test-note">
      Results for <code>{result.condition}</code> at {result.timeframe}, seed {result.seed}.{' '}
      {result.test === 'rebuilt' ? (
        <>
          <strong>Rebuilt series:</strong> the condition reads the instruments&rsquo; own prices, so each p-value comes from running it again on {whole(n)} series rebuilt from each
          instrument&rsquo;s own autocorrelation. It asks whether the condition says more than that autocorrelation does. The shift p beside it moves the events in time instead.
        </>
      ) : (
        <>
          <strong>Shift:</strong> each p-value comes from moving the events round the sample {whole(n)} times, keeping their share and how they bunch together.
        </>
      )}{' '}
      Two-sided; the smallest p-value {whole(n)} simulations can give is {smallest.toFixed(3)}. Bonferroni and Benjamini-Hochberg (BH) correct over all {result.rows.length} rows.
    </p>
  );
}

function ResultsTable({result}: {result: EventStudyResult}) {
  const rebuilt = result.test === 'rebuilt';
  const cell = (row: EventRow) => (
    <tr key={`${row.instrument}-${row.horizon}`} className={row.instrument === 'pooled' ? 'pooled' : undefined}>
      <th scope="row">{row.instrument === 'pooled' ? 'Pooled' : row.instrument}</th>
      <td>{row.horizon}</td>
      <td>{whole(row.events.count)}</td>
      <td>{bp(row.events.mean)}</td>
      <td>{bp(row.all.mean)}</td>
      <td className="strong">{bp(row.difference)}</td>
      <td className="muted">
        {bp(row.band[0])} to {bp(row.band[1])}
      </td>
      <td>
        {bp(row.events.median)} / {bp(row.all.median)}
      </td>
      <td>
        {pct(row.events.up)} / {pct(row.all.up)}
      </td>
      <td className="strong">{pValue(row.p)}</td>
      {rebuilt && <td className="muted">{pValue(row.pShift)}</td>}
      <td>{pValue(row.bonferroni)}</td>
      <td className={row.bh <= 0.05 ? 'small-p' : undefined} title={row.bh <= 0.05 ? 'At or below 0.05 after the BH correction' : undefined}>
        {pValue(row.bh)}
      </td>
    </tr>
  );
  return (
    <div className="table-wrap">
      <table className="results">
        <thead>
          <tr>
            <th scope="col">Instrument</th>
            <th scope="col" title="Bars ahead">
              Ahead
            </th>
            <th scope="col">Events</th>
            <th scope="col" title="Mean forward return after events, basis points">
              Mean, Events
            </th>
            <th scope="col" title="Mean forward return over every bar in the sample: the random filter">
              Mean, All Bars
            </th>
            <th scope="col" title="Events less all bars, basis points">
              Difference
            </th>
            <th scope="col" title="The middle 95% of the simulated differences">
              Simulated 95%
            </th>
            <th scope="col" title="Median forward return, events / all bars">
              Median
            </th>
            <th scope="col" title="Share of forward returns above zero, events / all bars">
              Up
            </th>
            <th scope="col" title={rebuilt ? 'From the rebuilt series' : 'From shifting the events'}>
              p
            </th>
            {rebuilt && (
              <th scope="col" title="From shifting the events">
                Shift p
              </th>
            )}
            <th scope="col">Bonferroni</th>
            <th scope="col">BH</th>
          </tr>
        </thead>
        <tbody>{result.rows.map(cell)}</tbody>
      </table>
    </div>
  );
}

/** The instrument's bars with a dot under every event bar. */
function EventChart({dataset, calendars, result, instrument}: {dataset: DatasetInfo | undefined; calendars: CalendarSpec[]; result: EventStudyResult; instrument: EventStudyResult['instruments'][number]}) {
  const [data, setData] = useState<BarsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dataset) return;
    let live = true;
    setData(null);
    setError(null);
    api
      .bars(dataset.id, dataset.defaultCalendar, result.timeframe)
      .then(r => live && setData(r))
      .catch(e => live && setError(String(e.message ?? e)));
    return () => {
      live = false;
    };
  }, [dataset, result.timeframe]);

  const lined = data !== null && data.bars.t.length === instrument.bars;
  const indicators = useMemo<PlottedIndicator[]>(() => {
    if (!data || !lined) return [];
    const values: (number | null)[] = new Array(data.bars.t.length).fill(0);
    for (const i of instrument.eventBars) values[i] = 1;
    return [{uid: 'events', title: 'Events', pane: 'price', outputs: [{key: 'events', label: 'Event', kind: 'event', values}]}];
  }, [data, lined, instrument]);

  if (!dataset) return null;
  return (
    <div className="event-chart">
      {error ? (
        <p className="error">{error}</p>
      ) : !data ? (
        <p className="muted">Loading the chart…</p>
      ) : (
        <>
          {!lined && <p className="error">The chart&rsquo;s bars do not line up with the study&rsquo;s, so the events are not marked.</p>}
          <Chart data={data} calendar={calendars.find(c => c.id === dataset.defaultCalendar)} indicators={indicators} />
        </>
      )}
    </div>
  );
}
