import {useEffect, useMemo, useState} from 'react';
import {atLeast, type CalendarSpec, type Timeframe, TIMEFRAMES} from '@latticine/core';
import {computeIndicator, defaultParams, findIndicator, INDICATORS} from '@latticine/ta';
import {api, type BarsResponse, type DatasetInfo} from './api.ts';
import {Chart, type PlottedIndicator} from './Chart.tsx';
import {type ChartDoc, type IndicatorInstance, newUid} from './model.ts';

interface Props {
  doc: ChartDoc;
  datasets: DatasetInfo[];
  calendars: CalendarSpec[];
  onChange(doc: ChartDoc): void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function ChartWindow({doc, datasets, calendars, onChange}: Props) {
  const [data, setData] = useState<BarsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    api
      .bars(doc.dataset, doc.calendar, doc.timeframe)
      .then(r => live && setData(r))
      .catch(e => live && setError(String(e.message ?? e)));
    return () => {
      live = false;
    };
  }, [doc.dataset, doc.calendar, doc.timeframe]);

  const plotted = useMemo<PlottedIndicator[]>(() => {
    if (!data) return [];
    return doc.indicators.map(instance => {
      const def = findIndicator(instance.id);
      return {instance, def, outputs: computeIndicator(def, instance.params, data.bars)};
    });
  }, [data, doc.indicators]);

  const calendar = calendars.find(c => c.id === doc.calendar);
  const dataset = datasets.find(d => d.id === doc.dataset);
  const set = (patch: Partial<ChartDoc>) => onChange({...doc, ...patch});
  const setIndicators = (indicators: IndicatorInstance[]) => set({indicators});

  const addIndicator = (id: string) => {
    const instance = {uid: newUid(), id, params: defaultParams(findIndicator(id))};
    setIndicators([...doc.indicators, instance]);
    if (findIndicator(id).params.length > 0) setEditing(instance.uid);
  };

  const report = data?.report;
  const notes = report
    ? [
        count(report.bars, 'source bar'),
        report.placeholders && `${count(report.placeholders, 'placeholder row')} dropped`,
        report.malformed && `${count(report.malformed, 'malformed row')} dropped (line ${report.malformedLines.join(', ')})`,
        report.duplicates && `${count(report.duplicates, 'duplicate')} dropped`,
        report.outOfOrder && `${count(report.outOfOrder, 'row')} out of order`,
        report.inconsistentOhlc && `${count(report.inconsistentOhlc, 'bar')} with high/low outside open/close`,
        report.negativeVolume && `${count(report.negativeVolume, 'negative volume')}`,
        report.outsideSession && `${count(report.outsideSession, 'bar')} outside the calendar's session`,
      ].filter(Boolean)
    : [];

  return (
    <section className="chart-window">
      <div className="toolbar">
        <strong className="symbol">{dataset?.symbol ?? doc.dataset}</strong>

        <div className="segmented" role="group" aria-label="Timeframe">
          {TIMEFRAMES.map(tf => (
            <button
              key={tf}
              className={tf === doc.timeframe ? 'on' : ''}
              onClick={() => set({timeframe: tf as Timeframe})}
              disabled={dataset !== undefined && !atLeast(tf, dataset.baseTimeframe)}
              title={dataset && !atLeast(tf, dataset.baseTimeframe) ? `This file holds ${dataset.baseTimeframe} bars` : undefined}
            >
              {tf}
            </button>
          ))}
        </div>

        <select value={doc.calendar} onChange={e => set({calendar: e.target.value})} aria-label="Calendar" title={calendar?.description}>
          {calendars.map(c => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value=""
          onChange={e => {
            if (e.target.value) addIndicator(e.target.value);
          }}
          aria-label="Add indicator"
        >
          <option value="">Add indicator…</option>
          <optgroup label="On the price">
            {INDICATORS.filter(d => d.pane === 'price').map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="In a pane below">
            {INDICATORS.filter(d => d.pane === 'separate').map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </optgroup>
        </select>
      </div>

      {doc.indicators.length > 0 && (
        <div className="chips">
          {doc.indicators.map(instance => {
            const def = findIndicator(instance.id);
            const label = def.params.length ? `${def.name} (${def.params.map(p => instance.params[p.key]).join(', ')})` : def.name;
            return (
              <span key={instance.uid} className="chip">
                <button className="chip-label" onClick={() => def.params.length > 0 && setEditing(editing === instance.uid ? null : instance.uid)} title={def.params.length > 0 ? 'Change settings' : undefined}>
                  {label}
                </button>
                <button className="chip-close" aria-label={`Remove ${def.name}`} onClick={() => setIndicators(doc.indicators.filter(i => i.uid !== instance.uid))}>
                  ×
                </button>
                {editing === instance.uid && (
                  <span className="chip-editor">
                    {def.params.map(p => (
                      <label key={p.key}>
                        {p.label}
                        <input
                          type="number"
                          min={p.min}
                          max={p.max}
                          step={p.step}
                          defaultValue={instance.params[p.key]}
                          onChange={e => {
                            const value = Number(e.target.value);
                            if (!Number.isFinite(value) || value < p.min || value > p.max) return;
                            setIndicators(doc.indicators.map(i => (i.uid === instance.uid ? {...i, params: {...i.params, [p.key]: value}} : i)));
                          }}
                        />
                      </label>
                    ))}
                    <button onClick={() => setEditing(null)}>Done</button>
                  </span>
                )}
              </span>
            );
          })}
        </div>
      )}

      <div className="chart-area">
        {error ? (
          <p className="error">{error}</p>
        ) : !data ? (
          <p className="muted">Loading…</p>
        ) : data.bars.t.length === 0 ? (
          <p className="muted">This file has no bars.</p>
        ) : (
          <Chart data={data} calendar={calendar} indicators={plotted} />
        )}
      </div>

      {notes.length > 0 && <footer className="status">{notes.join(' · ')}</footer>}
    </section>
  );
}
