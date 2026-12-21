import {useEffect, useRef, useState} from 'react';
import {atLeast, type CalendarSpec, type Timeframe, TIMEFRAMES} from '@latticine/core';
import type {DatasetInfo, ImportState} from './api.ts';
import {ImportList} from './ImportList.tsx';
import {type NewDoc, SEASON_TIMEFRAMES} from './model.ts';
import {Select} from './Select.tsx';

interface Props {
  datasets: DatasetInfo[];
  /** The files that cannot be opened yet, listed under the ones that can. */
  imports: ImportState[];
  calendars: CalendarSpec[];
  onOpen(doc: NewDoc): void;
  onCancel(): void;
}

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
/** A file's own timeframe, or that none of its rows could be read, in which case it has none. */
const barsOf = (d: DatasetInfo) => (d.bars === 0 ? 'no bars could be read' : d.baseTimeframe);

/** The longest of the files' own timeframes: the shortest every one of them can show. */
const baseOf = (infos: (DatasetInfo | undefined)[]): Timeframe =>
  infos.reduce<Timeframe>((base, d) => (d && atLeast(d.baseTimeframe, base) ? d.baseTimeframe : base), 'M1');

/** H1, or the files' own timeframe when that is longer. */
const defaultTimeframe = (infos: (DatasetInfo | undefined)[]): Timeframe => {
  const base = baseOf(infos);
  return atLeast('H1', base) ? 'H1' : base;
};

type Kind = 'chart' | 'event' | 'season';

/** A new tab: a chart of one file, an event study over one or more, or a seasonality grid of one. */
export function NewChartDialog({datasets, imports, calendars, onOpen, onCancel}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<Kind>('chart');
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

  const base = kind === 'event' ? baseOf(chosen.map(info)) : (info(dataset)?.baseTimeframe ?? 'M1');
  const offered = TIMEFRAMES.filter(tf => atLeast(tf, base) && (kind !== 'season' || SEASON_TIMEFRAMES.includes(tf)));
  const chosenCalendar = calendars.find(c => c.id === calendar);
  const ready = (kind === 'event' ? chosen.length > 0 : Boolean(dataset && calendar)) && offered.includes(timeframe);

  const switchKind = (next: Kind) => {
    setKind(next);
    setTimeframe(defaultTimeframe(next === 'event' ? chosen.map(info) : [info(dataset)]));
  };

  return (
    <dialog ref={ref} className="dialog" onCancel={onCancel} onClose={onCancel}>
      <form
        method="dialog"
        onSubmit={e => {
          e.preventDefault();
          if (kind === 'chart') onOpen({kind, dataset, calendar, timeframe, indicators: []});
          else if (kind === 'season') onOpen({kind, dataset, calendar, timeframe, simulations: 9999, seed: 1});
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
            Event Study
          </button>
          <button type="button" role="radio" aria-checked={kind === 'season'} className={kind === 'season' ? 'on' : ''} onClick={() => switchKind('season')}>
            Seasonality
          </button>
        </div>

        {kind !== 'event' ? (
          <>
            <div className="field">
              <span>Data File</span>
              <Select
                label="Data File"
                autoFocus
                value={dataset}
                onChange={pickDataset}
                options={datasets.map(d => ({value: d.id, label: d.symbol, hint: `${d.file}, ${barsOf(d)}, ${megabytes(d.bytes)}`, keywords: d.file}))}
              />
            </div>

            <div className="field">
              <span>Exchange</span>
              <Select
                label="Exchange"
                value={calendar}
                onChange={setCalendar}
                options={calendars.map(c => ({value: c.id, label: c.name, hint: info(dataset)?.defaultCalendar === c.id ? 'default for this file' : undefined, title: c.description}))}
              />
            </div>
            {chosenCalendar?.description && <p className="hint">{chosenCalendar.description}</p>}
            {kind === 'season' && <p className="hint">The grid is drawn in this exchange&rsquo;s local time, by the weekday of its trading days.</p>}
          </>
        ) : (
          <fieldset className="file-list">
            <legend>Data Files, One per Instrument</legend>
            {datasets.map(d => (
              <label key={d.id} className="check">
                <input type="checkbox" checked={chosen.includes(d.id)} onChange={e => toggle(d.id, e.target.checked)} />
                {d.symbol} <span className="muted">({d.file}, {barsOf(d)})</span>
              </label>
            ))}
            <p className="hint">Each instrument is studied on its own file&rsquo;s default exchange, then pooled.</p>
          </fieldset>
        )}

        <ImportList imports={imports} />

        <div className="field">
          <span>Timeframe</span>
          <Select<Timeframe> label="Timeframe" value={offered.includes(timeframe) ? timeframe : ''} onChange={setTimeframe} options={offered.map(tf => ({value: tf, label: tf}))} />
        </div>
        {offered.length === 0 && <p className="hint">This file&rsquo;s bars are too long for a time-of-day grid, which takes M15 to H4.</p>}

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
