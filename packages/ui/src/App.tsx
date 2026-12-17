import {useEffect, useState} from 'react';
import type {CalendarSpec} from '@latticine/core';
import {api, type DatasetInfo} from './api.ts';
import {ChartWindow} from './ChartWindow.tsx';
import {EventWindow} from './EventWindow.tsx';
import {type Doc, loadDocs, type NewDoc, newUid, saveDocs} from './model.ts';
import {NewChartDialog} from './NewChartDialog.tsx';
import {SeasonWindow} from './SeasonWindow.tsx';

export function App() {
  const [datasets, setDatasets] = useState<DatasetInfo[]>([]);
  const [calendars, setCalendars] = useState<CalendarSpec[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [{docs, active}, setState] = useState(loadDocs);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    Promise.all([api.datasets(), api.calendars()])
      .then(([d, c]) => {
        setDatasets(d);
        setCalendars(c);
      })
      .catch(e => setError(String(e.message ?? e)));
  }, []);

  useEffect(() => saveDocs(docs, active), [docs, active]);

  const open = (doc: NewDoc) => {
    const created = {...doc, uid: newUid()} as Doc;
    setState(s => ({docs: [...s.docs, created], active: created.uid}));
    setDialogOpen(false);
  };

  const close = (uid: string) =>
    setState(s => {
      const index = s.docs.findIndex(d => d.uid === uid);
      const docs = s.docs.filter(d => d.uid !== uid);
      const next = s.active === uid ? (docs[Math.min(index, docs.length - 1)]?.uid ?? null) : s.active;
      return {docs, active: next};
    });

  const update = (doc: Doc) => setState(s => ({...s, docs: s.docs.map(d => (d.uid === doc.uid ? doc : d))}));

  const current = docs.find(d => d.uid === active) ?? null;
  const symbolOf = (id: string) => datasets.find(d => d.id === id)?.symbol ?? id;
  const title = (doc: Doc) =>
    doc.kind === 'chart'
      ? `${symbolOf(doc.dataset)} ${doc.timeframe}`
      : doc.kind === 'season'
        ? `Seasonality: ${symbolOf(doc.dataset)} ${doc.timeframe}`
        : `Events: ${doc.condition.trim() || `${doc.datasets.map(symbolOf).join(', ')} ${doc.timeframe}`}`;

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Latticine</span>
        <button className="primary" onClick={() => setDialogOpen(true)} disabled={datasets.length === 0}>
          New
        </button>
      </header>

      {docs.length > 0 && (
        <nav className="tabs" role="tablist">
          {docs.map(doc => (
            <div
              key={doc.uid}
              role="tab"
              aria-selected={doc.uid === active}
              className={`tab${doc.uid === active ? ' active' : ''}`}
              onClick={() => setState(s => ({...s, active: doc.uid}))}
              onAuxClick={e => e.button === 1 && close(doc.uid)}
              title={doc.kind === 'event' ? `${title(doc)} on ${doc.datasets.join(', ')}` : doc.dataset}
            >
              <span className="tab-title">{title(doc)}</span>
              <button
                className="tab-close"
                aria-label={`Close ${title(doc)}`}
                onClick={e => {
                  e.stopPropagation();
                  close(doc.uid);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </nav>
      )}

      <main className="workspace">
        {error && <p className="error">Could not reach the Latticine server: {error}</p>}
        {current ? (
          current.kind === 'chart' ? (
            <ChartWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} onChange={update} />
          ) : current.kind === 'season' ? (
            <SeasonWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} onChange={update} />
          ) : (
            <EventWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} onChange={update} />
          )
        ) : (
          !error && (
            <div className="empty">
              <p>Nothing open. Open a chart, an event study over one or more files, or a seasonality grid.</p>
              <button className="primary" onClick={() => setDialogOpen(true)} disabled={datasets.length === 0}>
                New
              </button>
              {datasets.length > 0 && (
                <p className="muted">
                  {datasets.length} data file{datasets.length === 1 ? '' : 's'} available.
                </p>
              )}
            </div>
          )
        )}
      </main>

      {dialogOpen && <NewChartDialog datasets={datasets} calendars={calendars} onOpen={open} onCancel={() => setDialogOpen(false)} />}
    </div>
  );
}
