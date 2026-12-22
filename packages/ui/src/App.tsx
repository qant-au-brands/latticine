import {useEffect, useRef, useState} from 'react';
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
import {tabKey, takesPlace} from './tabKeys.ts';
import {applyTheme} from './theme.ts';

const tabId = (uid: string) => `tab-${uid}`;
const PANEL_ID = 'tab-panel';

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
  // The tab the Tab key stops at: the one in focus while the focus is in the strip, where the
  // arrow keys move it, and the open tab otherwise. So the strip is one stop, however many tabs.
  const [stop, setStop] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  // Where the focus goes once the page is drawn again, after the tab that had it was closed.
  const focusNext = useRef<{tab: string | null} | null>(null);
  useEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    (next.tab === null ? newButton.current : document.getElementById(tabId(next.tab)))?.focus();
  });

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

  /**
   * Closes a tab. The tab that takes its place is opened when the open tab was the one closed.
   * With `moveFocus`, for a close from the keyboard's reach, the focus goes to that tab too, or
   * to New when no tab is left: the control that had the focus goes away with the tab.
   */
  const close = (uid: string, moveFocus = false) => {
    // A run of the tab goes with it: its request is closed, which stops the work on the server.
    closeRuns(uid);
    const left = docs.filter(d => d.uid !== uid);
    const place = takesPlace(docs.findIndex(d => d.uid === uid), left.length);
    const next = place === null ? null : left[place]!.uid;
    setState(s => ({docs: s.docs.filter(d => d.uid !== uid), active: s.active === uid ? next : s.active}));
    if (moveFocus) focusNext.current = {tab: next};
  };

  const update = (doc: Doc) => setState(s => ({...s, docs: s.docs.map(d => (d.uid === doc.uid ? doc : d))}));

  const current = docs.find(d => d.uid === active) ?? null;
  const tabStop = docs.some(d => d.uid === stop) ? stop : active;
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
          <button ref={newButton} className="primary" onClick={openDialog} disabled={datasets.length === 0}>
            New
          </button>
          <button onClick={() => setSettingsOpen(true)}>Settings</button>
        </div>
      </header>

      {docs.length > 0 && (
        <nav className="tabs" role="tablist" aria-label="Tabs" onBlur={e => !e.currentTarget.contains(e.relatedTarget) && setStop(null)}>
          {docs.map((doc, index) => (
            <div
              key={doc.uid}
              role="presentation"
              className={`tab${doc.uid === active ? ' active' : ''}`}
              onClick={() => setState(s => ({...s, active: doc.uid}))}
              onAuxClick={e => e.button === 1 && close(doc.uid)}
              title={doc.kind === 'event' ? `${title(doc)} on ${doc.datasets.join(', ')}` : doc.dataset}
            >
              <button
                role="tab"
                id={tabId(doc.uid)}
                aria-selected={doc.uid === active}
                aria-controls={doc.uid === active ? PANEL_ID : undefined}
                tabIndex={doc.uid === tabStop ? 0 : -1}
                className="tab-title"
                onFocus={() => setStop(doc.uid)}
                onKeyDown={e => {
                  // With Alt, Ctrl or the command key held, the key is the browser's.
                  const to = e.altKey || e.ctrlKey || e.metaKey ? null : tabKey(e.key, index, docs.length);
                  if (to === null) return;
                  e.preventDefault();
                  if ('close' in to) close(doc.uid, true);
                  else document.getElementById(tabId(docs[to.focus]!.uid))?.focus();
                }}
              >
                {title(doc)}
              </button>
              <button
                className="tab-close"
                aria-label={`Close ${title(doc)}`}
                tabIndex={doc.uid === tabStop ? 0 : -1}
                onClick={e => {
                  e.stopPropagation();
                  close(doc.uid, true);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </nav>
      )}

      {/* Lines about the whole page stand above the workspace, which lays what is in it side by side: inside it, a line took width from the open tab. */}
      {(error || unknownTabs.length > 0) && (
        <div className="app-notes">
          {error && <p className="error">Could not reach the Latticine server: {error}</p>}
          {unknownTabs.length > 0 && (
            <p className="muted">
              {unknownTabs.length === 1
                ? '1 saved tab is of a kind this version does not know, and is not shown. It is kept for a version that does.'
                : `${unknownTabs.length} saved tabs are of a kind this version does not know, and are not shown. They are kept for a version that does.`}
            </p>
          )}
        </div>
      )}

      <main className="workspace">
        {current ? (
          <div className="tab-panel" role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(current.uid)}>
            <Boundary key={current.uid} what="This tab" onCloseTab={() => close(current.uid, true)}>
              {current.kind === 'chart' ? (
                <ChartWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} generation={generation} importing={importing(current.dataset)} onListAgain={listAgain} onChange={update} />
              ) : current.kind === 'season' ? (
                <SeasonWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} onChange={update} />
              ) : (
                <EventWindow key={current.uid} doc={current} datasets={datasets} calendars={calendars} onChange={update} />
              )}
            </Boundary>
          </div>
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
