import {useEffect, useRef, useState} from 'react';
import {atLeast, type CalendarSpec, type Timeframe, TIMEFRAMES} from '@latticine/core';
import type {DatasetInfo} from './api.ts';
import type {NewDoc} from './model.ts';

interface Props {
  datasets: DatasetInfo[];
  calendars: CalendarSpec[];
  onOpen(doc: NewDoc): void;
  onCancel(): void;
}

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

/** The longest of the files' own timeframes: the shortest every one of them can show. */
const baseOf = (infos: (DatasetInfo | undefined)[]): Timeframe =>
  infos.reduce<Timeframe>((base, d) => (d && atLeast(d.baseTimeframe, base) ? d.baseTimeframe : base), 'M1');

/** H1, or the files' own timeframe when that is longer. */
const defaultTimeframe = (infos: (DatasetInfo | undefined)[]): Timeframe => {
  const base = baseOf(infos);
  return atLeast('H1', base) ? 'H1' : base;
};

/** A new tab: a chart of one file, or an event study over one or more. */
export function NewChartDialog({datasets, calendars, onOpen, onCancel}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<'chart' | 'event'>('chart');
  const [dataset, setDataset] = useState(datasets[0]?.id ?? '');
  const [calendar, setCalendar] = useState(datasets[0]?.defaultCalendar ?? calendars[0]?.id ?? '');
  const [chosen, setChosen] = useState<string[]>(datasets[0] ? [datasets[0].id] : []);
  const [timeframe, setTimeframe] = useState<Timeframe>(defaultTimeframe([datasets[0]]));

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const info = (id: string) => datasets.find(d => d.id === id);

  const pickDataset = (id: string) => {
    setDataset(id);
    // Each file brings its own default calendar and timeframe; the user can still pick another.
    const picked = info(id);
    if (picked) {
      setCalendar(picked.defaultCalendar);
      setTimeframe(defaultTimeframe([picked]));
    }
  };

  // One file per instrument: choosing a file drops any other file of the same symbol.
  const toggle = (id: string, on: boolean) => {
    const symbol = info(id)?.symbol;
    const next = on ? [...chosen.filter(c => info(c)?.symbol !== symbol), id] : chosen.filter(c => c !== id);
    setChosen(next);
    const infos = next.map(info);
    if (!atLeast(timeframe, baseOf(infos))) setTimeframe(defaultTimeframe(infos));
  };

  const base = kind === 'chart' ? (info(dataset)?.baseTimeframe ?? 'M1') : baseOf(chosen.map(info));
  const chosenCalendar = calendars.find(c => c.id === calendar);
  const ready = kind === 'chart' ? Boolean(dataset && calendar) : chosen.length > 0;

  const switchKind = (next: 'chart' | 'event') => {
    setKind(next);
    setTimeframe(defaultTimeframe(next === 'chart' ? [info(dataset)] : chosen.map(info)));
  };

  return (
    <dialog ref={ref} className="dialog" onCancel={onCancel} onClose={onCancel}>
      <form
        method="dialog"
        onSubmit={e => {
          e.preventDefault();
          if (kind === 'chart') onOpen({kind, dataset, calendar, timeframe, indicators: []});
          // In the order the files are listed, so the tab reads the same however they were picked.
          else onOpen({kind, datasets: datasets.map(d => d.id).filter(id => chosen.includes(id)), timeframe, condition: '', horizons: [1, 5, 20], simulations: 999, seed: 1});
        }}
      >
        <h2>New</h2>

        <div className="segmented kind-choice" role="radiogroup" aria-label="What to open">
          <button type="button" role="radio" aria-checked={kind === 'chart'} className={kind === 'chart' ? 'on' : ''} onClick={() => switchKind('chart')}>
            Chart
          </button>
          <button type="button" role="radio" aria-checked={kind === 'event'} className={kind === 'event' ? 'on' : ''} onClick={() => switchKind('event')}>
            Event study
          </button>
        </div>

        {kind === 'chart' ? (
          <>
            <label>
              Data file
              <select value={dataset} onChange={e => pickDataset(e.target.value)} autoFocus>
                {datasets.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.symbol} ({d.file}, {megabytes(d.bytes)})
                  </option>
                ))}
              </select>
            </label>

            <label>
              Calendar
              <select value={calendar} onChange={e => setCalendar(e.target.value)}>
                {calendars.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {info(dataset)?.defaultCalendar === c.id ? ' (default for this file)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {chosenCalendar?.description && <p className="hint">{chosenCalendar.description}</p>}
          </>
        ) : (
          <fieldset className="file-list">
            <legend>Data files, one per instrument</legend>
            {datasets.map(d => (
              <label key={d.id} className="check">
                <input type="checkbox" checked={chosen.includes(d.id)} onChange={e => toggle(d.id, e.target.checked)} />
                {d.symbol} <span className="muted">({d.file}, {d.baseTimeframe})</span>
              </label>
            ))}
            <p className="hint">Each instrument is studied on its own file&rsquo;s default calendar, then pooled.</p>
          </fieldset>
        )}

        <label>
          Timeframe
          <select value={timeframe} onChange={e => setTimeframe(e.target.value as Timeframe)}>
            {TIMEFRAMES.filter(tf => atLeast(tf, base)).map(tf => (
              <option key={tf}>{tf}</option>
            ))}
          </select>
        </label>

        <div className="dialog-actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!ready}>
            Open
          </button>
        </div>
      </form>
    </dialog>
  );
}
