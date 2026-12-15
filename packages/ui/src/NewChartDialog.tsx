import {useEffect, useRef, useState} from 'react';
import {atLeast, type CalendarSpec, type Timeframe, TIMEFRAMES} from '@latticine/core';
import type {DatasetInfo} from './api.ts';
import type {ChartDoc} from './model.ts';

interface Props {
  datasets: DatasetInfo[];
  calendars: CalendarSpec[];
  onOpen(doc: Omit<ChartDoc, 'uid' | 'indicators'>): void;
  onCancel(): void;
}

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

/** H1, or the file's own timeframe when that is longer. */
const defaultTimeframe = (info: DatasetInfo | undefined): Timeframe =>
  info && !atLeast('H1', info.baseTimeframe) ? info.baseTimeframe : 'H1';

export function NewChartDialog({datasets, calendars, onOpen, onCancel}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [dataset, setDataset] = useState(datasets[0]?.id ?? '');
  const [calendar, setCalendar] = useState(datasets[0]?.defaultCalendar ?? calendars[0]?.id ?? '');
  const [timeframe, setTimeframe] = useState<Timeframe>(defaultTimeframe(datasets[0]));

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const pickDataset = (id: string) => {
    setDataset(id);
    // Each file brings its own default calendar and timeframe; the user can still pick another.
    const info = datasets.find(d => d.id === id);
    if (info) {
      setCalendar(info.defaultCalendar);
      setTimeframe(defaultTimeframe(info));
    }
  };

  const base = datasets.find(d => d.id === dataset)?.baseTimeframe ?? 'M1';

  const chosenCalendar = calendars.find(c => c.id === calendar);

  return (
    <dialog ref={ref} className="dialog" onCancel={onCancel} onClose={onCancel}>
      <form
        method="dialog"
        onSubmit={e => {
          e.preventDefault();
          onOpen({dataset, calendar, timeframe});
        }}
      >
        <h2>New chart</h2>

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
                {datasets.find(d => d.id === dataset)?.defaultCalendar === c.id ? ' (default for this file)' : ''}
              </option>
            ))}
          </select>
        </label>
        {chosenCalendar?.description && <p className="hint">{chosenCalendar.description}</p>}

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
          <button type="submit" className="primary" disabled={!dataset || !calendar}>
            Open
          </button>
        </div>
      </form>
    </dialog>
  );
}
