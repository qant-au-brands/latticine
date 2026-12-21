import {type FormEvent, useState} from 'react';
import {atLeast, type CalendarSpec, type Timeframe} from '@latticine/core';
import {api, type DatasetInfo, type MeasureKey, type SeasonalityResult, type SeasonFigure, type SeasonMeasure} from './api.ts';
import {type Correction, figureKey, figureName, formatDifference, formatValue, Heatmap, passes} from './Heatmap.tsx';
import {fromInput, toInput} from './dates.ts';
import {ReadLines} from './ReadLines.tsx';
import {SEASON_TIMEFRAMES, type SeasonDoc} from './model.ts';
import {Select} from './Select.tsx';

interface Props {
  doc: SeasonDoc;
  datasets: DatasetInfo[];
  calendars: CalendarSpec[];
  onChange(doc: SeasonDoc): void;
}

/** The last result of each tab, kept while the page is open. Results are not saved. */
const lastRuns = new Map<string, {result: SeasonalityResult; seconds: number}>();

const whole = (n: number) => n.toLocaleString();
const pValue = (v: number | null) => (v === null ? '' : v < 0.001 ? v.toPrecision(1) : v.toFixed(3));
const longDate = (ymd: number) => new Date(Date.UTC(Math.floor(ymd / 10_000), (Math.floor(ymd / 100) % 100) - 1, ymd % 100)).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});

const TESTS: Record<SeasonMeasure['test'], string> = {
  'sign flips': 'each bar keeps its return, less the all-bar mean, in its own place with a random sign, so busy hours are judged against their own wider spread',
  'day blocks': "each trading day's bars rotate within the day and whole days swap weekdays, so a busy day stays busy in every hour",
};

export function SeasonWindow({doc, datasets, calendars, onChange}: Props) {
  const [run, setRun] = useState(() => lastRuns.get(doc.uid) ?? null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [measureKey, setMeasureKey] = useState<MeasureKey>('return');
  const [correction, setCorrection] = useState<Correction>('fwer');
  const [picked, setPicked] = useState<string | null>(null);

  const file = datasets.find(d => d.id === doc.dataset);
  const allowed = SEASON_TIMEFRAMES.filter(tf => !file || atLeast(tf, file.baseTimeframe));
  const set = (patch: Partial<SeasonDoc>) => onChange({...doc, ...patch});

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    const started = performance.now();
    try {
      const result = await api.seasonality({dataset: doc.dataset, calendar: doc.calendar, timeframe: doc.timeframe, from: doc.from, to: doc.to, simulations: doc.simulations, seed: doc.seed});
      const next = {result, seconds: (performance.now() - started) / 1000};
      lastRuns.set(doc.uid, next);
      setRun(next);
      setPicked(null);
    } catch (err) {
      setError(String((err as Error).message ?? err));
    } finally {
      setRunning(false);
    }
  };

  const result = run?.result ?? null;
  const measure = result?.measures.find(m => m.key === measureKey) ?? result?.measures[0] ?? null;

  return (
    <section className="chart-window season-window">
      <div className="toolbar">
        <strong className="symbol">Seasonality</strong>
        <span className="muted">{file?.symbol ?? doc.dataset}</span>
        <div className="segmented" role="group" aria-label="Timeframe">
          {SEASON_TIMEFRAMES.map(tf => (
            <button
              key={tf}
              className={tf === doc.timeframe ? 'on' : ''}
              onClick={() => set({timeframe: tf as Timeframe})}
              disabled={!allowed.includes(tf)}
              title={allowed.includes(tf) ? undefined : 'The file does not hold bars this short'}
            >
              {tf}
            </button>
          ))}
        </div>
        <Select
          label="Exchange"
          value={doc.calendar}
          onChange={calendar => set({calendar})}
          options={calendars.map(c => ({value: c.id, label: c.name, hint: file?.defaultCalendar === c.id ? 'default for this file' : undefined, title: c.description}))}
        />
      </div>

      <form className="event-form" onSubmit={submit}>
        <label
          title={
            file?.large
              ? 'The first trading day to include. This is a large file, read by date range: when both dates are empty, its last 42 days. The result states what was read.'
              : 'The first trading day to include; the start of the file when empty'
          }
        >
          From
          <input type="date" value={toInput(doc.from)} onChange={e => set({from: fromInput(e.target.value)})} />
        </label>
        <label
          title={
            file?.large
              ? 'The last trading day to include; the last day of the file when empty. Of dates that hold more bars than one read gives, the latest are read.'
              : 'The last trading day to include; the end of the file when empty'
          }
        >
          To
          <input type="date" value={toInput(doc.to)} onChange={e => set({to: fromInput(e.target.value)})} />
        </label>
        <label title="Simulated draws behind each p-value, 999 to 99,999">
          Simulations
          <input type="number" min={999} max={99999} step={1} value={doc.simulations} onChange={e => set({simulations: Number(e.target.value)})} />
        </label>
        <label title="The same seed gives the same result">
          Seed
          <input type="number" step={1} value={doc.seed} onChange={e => set({seed: Number(e.target.value)})} />
        </label>
        <button type="submit" className="primary" disabled={running || !allowed.includes(doc.timeframe)}>
          {running ? 'Running…' : 'Run'}
        </button>
        {run && !running && <span className="muted">Ran in {run.seconds.toFixed(1)} s</span>}
      </form>

      {error && (
        <div className="event-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      <div className="event-body">
        {!result || !measure ? (
          <div className="event-intro muted">
            <p>
              Press Run to lay the bars out by local time of day and weekday, with each cell&rsquo;s mean return, range and volume. In a big grid some cells look unusual by chance, so
              every figure is judged by simulation and corrected for the number of figures in the grid.
            </p>
            <p>Pick UTC as the exchange to see what the same bars look like without daylight saving.</p>
          </div>
        ) : (
          <>
            <p className="test-note">
              <strong>{result.symbol}</strong> at {result.timeframe} on {result.calendar.name}, {longDate(result.from)} to {longDate(result.to)}, {whole(result.bars)} bars, seed{' '}
              {result.seed}.{' '}
              {result.calendar.timezone === 'UTC' ? 'Rows are UTC times' : `Rows are local time in ${result.calendar.timezone}, following daylight saving`}, from the trading
              day&rsquo;s start at {result.calendar.dayStart}; columns are the weekday of the trading day
              {result.calendar.dayStart === '00:00' ? '.' : ', so bars before midnight that start the next day’s session sit in the next day’s column.'}
              {result.notes.map(n => ` ${n}`)}
            </p>
            <ReadLines reads={result.reads} />

            <div className="season-controls">
              <div className="segmented" role="group" aria-label="Measure">
                {result.measures.map(m => (
                  <button key={m.key} className={m.key === measure.key ? 'on' : ''} onClick={() => setMeasureKey(m.key)}>
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="segmented" role="group" aria-label="Correction">
                <button className={correction === 'fwer' ? 'on' : ''} onClick={() => setCorrection('fwer')} title="Max-T: the chance of any false finding in the grid is about 5%">
                  Family-Wise 5%
                </button>
                <button className={correction === 'bh' ? 'on' : ''} onClick={() => setCorrection('bh')} title="Benjamini-Hochberg: about 5% of the figures that pass are expected to be false">
                  False Discovery 5%
                </button>
              </div>
            </div>

            <Summary result={result} measure={measure} correction={correction} />
            <Heatmap result={result} measure={measure} correction={correction} picked={picked} onPick={f => setPicked(figureKey(f))} />
            <Detail result={result} measure={measure} figure={measure.figures.find(f => figureKey(f) === picked) ?? null} />
          </>
        )}
      </div>
    </section>
  );
}

function Summary({result, measure, correction}: {result: SeasonalityResult; measure: SeasonMeasure; correction: Correction}) {
  const tested = measure.figures.filter(f => f.p !== null);
  const pass = tested.filter(f => passes(f, correction)).length;
  const raw = tested.filter(f => f.p! <= 0.05).length;
  return (
    <p className="season-summary">
      <strong>
        {whole(pass)} of {whole(measure.tested)} figures pass {correction === 'fwer' ? 'the family-wise correction' : 'the false-discovery correction'} at 5%.
      </strong>{' '}
      {whole(raw)} have a raw p at or below 0.05, where about {whole(Math.round(measure.tested * 0.05))} would by chance alone. Figures that do not pass are drawn pale. All bars:{' '}
      {formatValue(measure, measure.overall)}. {measure.label} is judged by {measure.test}: {TESTS[measure.test]}; {whole(result.simulations)} simulations. Figures from fewer than{' '}
      {result.minimumBars} bars are not tested.
    </p>
  );
}

function Detail({result, measure, figure}: {result: SeasonalityResult; measure: SeasonMeasure; figure: SeasonFigure | null}) {
  if (!figure) return <p className="hint">Pick a cell or a margin for its detail.</p>;
  const name = figureName(result, figure);
  if (figure.n === 0) return <p className="season-detail">{name}: no bars.</p>;
  return (
    <div className="season-detail">
      <strong>{name}</strong>
      <dl>
        <dt>Bars</dt>
        <dd>{whole(figure.n)}</dd>
        <dt>{measure.label}</dt>
        <dd>{formatValue(measure, figure.value)}</dd>
        <dt>All Bars</dt>
        <dd>{formatValue(measure, measure.overall)}</dd>
        <dt>Difference</dt>
        <dd>{formatDifference(measure, figure.difference)}</dd>
        {figure.p === null ? (
          <>
            <dt>Test</dt>
            <dd>not tested: fewer than {result.minimumBars} bars</dd>
          </>
        ) : (
          <>
            <dt>Simulated 95%</dt>
            <dd>
              {formatDifference(measure, figure.band![0])} to {formatDifference(measure, figure.band![1])}
            </dd>
            <dt>p</dt>
            <dd>{pValue(figure.p)}</dd>
            <dt>BH</dt>
            <dd>{pValue(figure.bh)}</dd>
            <dt>Family-Wise</dt>
            <dd>{pValue(figure.fwer)}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
