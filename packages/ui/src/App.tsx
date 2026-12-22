import {useEffect, useState} from 'react';
import type {CalendarSpec} from '@latticine/core';
import {api, type DatasetInfo, type ImportState} from './api.ts';
import {Boundary} from './Boundary.tsx';
import {ChartWindow} from './ChartWindow.tsx';
import {EventWindow} from './EventWindow.tsx';
import {ImportList} from './ImportList.tsx';
import {type Doc, loadDocs, type NewDoc, newUid, saveDocs} from './model.ts';
import {NewChartDialog} from './NewChartDialog.tsx';
import {closeRuns} from './runs.ts';
import {SeasonWindow} from './SeasonWindow.tsx';
import {SettingsDialog} from './SettingsDialog.tsx';
import {applyTheme} from './theme.ts';

/** The app, inside the last thing that catches a fault: one in a tab is caught around that tab, and one anywhere else here. */
export function App() {
  return (
    <Boundary what="The page">
      <Workspace />
    </Boundary>
  );
}

function Workspace() {
  const [datasets, setDatasets] = useState<DatasetInfo[]>([]);
  const [imports, setImports] = useState<ImportState[]>([]);
  const [calendars, setCalendars] = useState<CalendarSpec[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Saved tabs of a kind this build does not know stay as they were read, for the life of the page.
  const [saved] = useState(loadDocs);
  const unknownTabs = saved.unknownTabs;
  const [{docs, active}, setState] = useState({docs: saved.docs, active: saved.active});
  const [dialogOpen, setDialogOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [listing, setListing] = useState(0);
  const listAgain = () => setListing(n => n + 1);

  // The exchanges, again whenever one is saved.
  useEffect(() => {
    api.calendars().then(setCalendars, e => setError(String(e.message ?? e)));
  }, [generation]);

  // The files: again whenever an exchange or instrument is saved, since a file's default
  // exchange can change with them, and whenever the list is asked for again, since the server
  // looks at the data folders each time and a file can have been added, changed or taken away.
  useEffect(() => {
    let live = true;
    Promise.all([api.datasets(), api.imports()])
      .then(([d, i]) => {
        if (!live) return;
        setDatasets(d);
        setImports(i);
      })
      .catch(e => live && setError(String(e.message ?? e)));
    return () => {
      live = false;
    };
  }, [generation, listing]);

  // While a file is being imported the list is asked for every second, to show how far it has
  // got and to open what waits for it. The same while there is no file at all, so the first one
  // put in the data folder shows up.
  const watching = imports.some(i => i.state === 'importing') || (datasets.length === 0 && error === null);
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(listAgain, 1000);
    return () => clearInterval(timer);
  }, [watching]);

  useEffect(() => {
    api.settings().then(
      s => applyTheme(s.settings.theme),
      () => undefined,
    );
  }, []);

  useEffect(() => saveDocs(docs, active, unknownTabs), [docs, active, unknownTabs]);

  const openDialog = () => {
    listAgain();
    setDialogOpen(true);
  };
  /** How far the import of a file has got (0 to 1), when it is being imported. */
  const importing = (id: string) => {
    const state = imports.find(i => i.id === id);
    return state?.state === 'importing' ? (state.progress ?? 0) : undefined;
  };

  const open = (doc: NewDoc) => {
    const created = {...doc, uid: newUid()} as Doc;
    setState(s => ({docs: [...s.docs, created], active: created.uid}));
    setDialogOpen(false);
  };

  const close = (uid: string) => {
    // A run of the tab goes with it: its request is closed, which stops the work on the server.
    closeRuns(uid);
    setState(s => {
      const index = s.docs.findIndex(d => d.uid === uid);
      const docs = s.docs.filter(d => d.uid !== uid);
      const next = s.active === uid ? (docs[Math.min(index, docs.length - 1)]?.uid ?? null) : s.active;
      return {docs, active: next};
    });
  };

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
        <div className="topbar-actions">
          <button className="primary" onClick={openDialog} disabled={datasets.length === 0}>
            New
          </button>
          <button onClick={() => setSettingsOpen(true)}>Settings</button>
        </div>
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
        {unknownTabs.length > 0 && (
          <p className="muted">
            {unknownTabs.length === 1
              ? '1 saved tab is of a kind this version does not know, and is not shown. It is kept for a version that does.'
              : `${unknownTabs.length} saved tabs are of a kind this version does not know, and are not shown. They are kept for a version that does.`}
          </p>
        )}
        {current ? (
          <Boundary key={current.uid} what="This tab" onCloseTab={() => close(current.uid)}>
            {current.kind === 'chart' ? (
              <ChartWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} generation={generation} importing={importing(current.dataset)} onListAgain={listAgain} onChange={update} />
            ) : current.kind === 'season' ? (
              <SeasonWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} onChange={update} />
            ) : (
              <EventWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} onChange={update} />
            )}
          </Boundary>
        ) : (
          !error && (
            <div className="empty">
              <p>Nothing open. Open a chart, an event study over one or more files, or a seasonality grid.</p>
              <button className="primary" onClick={openDialog} disabled={datasets.length === 0}>
                New
              </button>
              {datasets.length > 0 && (
                <p className="muted">
                  {datasets.length} data file{datasets.length === 1 ? '' : 's'} available.
                </p>
              )}
              <ImportList imports={imports} />
            </div>
          )
        )}
      </main>

      {dialogOpen && <NewChartDialog datasets={datasets} imports={imports} calendars={calendars} onOpen={open} onCancel={() => setDialogOpen(false)} />}
      {settingsOpen && <SettingsDialog datasets={datasets} onChanged={() => setGeneration(g => g + 1)} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
