import {cloneElement, Fragment, type ReactElement, useDeferredValue, useEffect, useId, useMemo, useRef, useState} from 'react';
import {
  Calendar,
  exchangeFaults,
  type ExchangeSpec,
  type HolidayEntry,
  holidayDates,
  INSTRUMENT_KINDS,
  instrumentFaults,
  type InstrumentSpec,
  openPeriods,
  QUOTE_BASES,
  WEEKDAYS,
  type Weekday,
} from '@latticine/core';
import {api, ApiError, type DatasetInfo, type Entry, type SettingsInfo, type Source} from './api.ts';
import {NumberField} from './NumberField.tsx';
import {Select} from './Select.tsx';
import {applyTheme, type Theme, THEMES} from './theme.ts';

interface Props {
  datasets: DatasetInfo[];
  /** Called after an exchange or instrument is saved or reset, so the rest of the app can reload. */
  onChanged(): void;
  onClose(): void;
}

type Section = 'general' | 'exchanges' | 'instruments';

const SECTIONS: [Section, string][] = [
  ['general', 'General'],
  ['exchanges', 'Exchanges'],
  ['instruments', 'Instruments'],
];

const SOURCE_LABEL: Record<Source, string> = {shipped: 'Shipped', changed: 'Changed', user: 'Yours'};
const THEME_LABEL: Record<Theme, string> = {system: 'System', light: 'Light', dark: 'Dark'};
const WEEKDAY_LABEL: Record<Weekday, string> = {sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat'};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_MS = 86_400_000;

const message = (e: unknown) => String((e as Error)?.message ?? e);

/** The app's settings: the theme, and the exchanges and instruments, each saved as your own copy. */
export function SettingsDialog({datasets, onChanged, onClose}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<Section>('general');
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [exchanges, setExchanges] = useState<Entry<ExchangeSpec>[] | null>(null);
  const [instruments, setInstruments] = useState<Entry<InstrumentSpec>[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const unsaved = useRef<Record<Section, boolean>>({general: false, exchanges: false, instruments: false});

  useEffect(() => {
    ref.current?.showModal();
    Promise.all([api.settings(), api.exchanges(), api.instruments()])
      .then(([s, x, i]) => {
        setInfo(s);
        setExchanges(x);
        setInstruments(i);
      })
      .catch(e => setError(message(e)));
  }, []);

  const leave = () => !Object.values(unsaved.current).some(Boolean) || window.confirm('Close without saving your changes?');
  const close = () => leave() && onClose();
  // Another section takes the place of this one, and a draft in this one goes with it: so the
  // same question is asked as when another entry is chosen. The pane clears its own mark as it goes.
  const pick = (next: Section) => {
    if (next === section) return;
    if (unsaved.current[section] && !window.confirm('Discard your changes?')) return;
    setSection(next);
  };

  // A save can mend a file that was left out, so the list of those is read again.
  const saved = () => {
    onChanged();
    if (info?.skipped.length) api.settings().then(setInfo, e => setError(message(e)));
  };

  const pickTheme = (theme: Theme) => {
    applyTheme(theme);
    setInfo(i => (i ? {...i, settings: {...i.settings, theme}} : i));
    api.putSettings({theme}).then(setInfo, e => setError(message(e)));
  };

  return (
    <dialog
      ref={ref}
      className="dialog settings"
      aria-label="Settings"
      onCancel={e => {
        e.preventDefault();
        close();
      }}
    >
      <div className="settings-head">
        <h2>Settings</h2>
        <button type="button" className="icon-button" aria-label="Close settings" onClick={close}>
          ×
        </button>
      </div>
      <div className="settings-body">
        <nav className="settings-nav" role="tablist" aria-label="Settings Sections" aria-orientation="vertical">
          {SECTIONS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={section === key} className={section === key ? 'on' : ''} onClick={() => pick(key)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="settings-pane" role="tabpanel">
          {error && <p className="error">{error}</p>}
          {section === 'general' &&
            (info ? (
              <>
                <h3>Theme</h3>
                <div className="segmented" role="radiogroup" aria-label="Theme">
                  {THEMES.map(theme => (
                    <button key={theme} type="button" role="radio" aria-checked={info.settings.theme === theme} className={info.settings.theme === theme ? 'on' : ''} onClick={() => pickTheme(theme)}>
                      {THEME_LABEL[theme]}
                    </button>
                  ))}
                </div>
                <p className="hint">System follows your computer&rsquo;s light or dark setting.</p>

                <h3>Folders</h3>
                <dl className="folders">
                  <dt>Your Settings, Exchanges and Instruments</dt>
                  <dd>
                    <code>{info.home}</code>
                  </dd>
                  <dt>Data Files</dt>
                  {info.data.map(dir => (
                    <dd key={dir}>
                      <code>{dir}</code>
                    </dd>
                  ))}
                  <dt>Imported Bars</dt>
                  <dd>
                    <code>{info.store}</code>
                  </dd>
                </dl>
                <p className="hint">
                  Set by LATTICINE_HOME, LATTICINE_DATA and LATTICINE_STORE when the server starts. A data file is imported the first time it is seen and again when it changes; the imported bars can be deleted at
                  any time and are built again from the data files. One read of a file gives at most {info.readBars.toLocaleString()} bars, which LATTICINE_READ_BARS changes.
                </p>

                {info.skipped.length > 0 && (
                  <>
                    <h3>Files Left Out</h3>
                    <p className="left-out" role="status">
                      {info.skipped.length === 1 ? "One file could not be read, so the app started without it." : `${info.skipped.length} files could not be read, so the app started without them.`}
                    </p>
                    <dl className="folders">
                      {info.skipped.map(({file, reason}) => (
                        <Fragment key={file}>
                          <dt>
                            <code>{file}</code>
                          </dt>
                          <dd>{reason}</dd>
                        </Fragment>
                      ))}
                    </dl>
                    <p className="hint">Mend or delete each file, then start the app again. Saving an exchange or an instrument under the same name also writes a sound file over a damaged one.</p>
                  </>
                )}
              </>
            ) : (
              !error && <p className="muted">Loading…</p>
            ))}
          {section === 'exchanges' && exchanges && (
            <ExchangesPane
              entries={exchanges}
              onSaved={list => {
                setExchanges(list);
                saved();
              }}
              onUnsaved={dirty => {
                unsaved.current.exchanges = dirty;
              }}
            />
          )}
          {section === 'instruments' && instruments && exchanges && (
            <InstrumentsPane
              entries={instruments}
              exchanges={exchanges.map(e => e.spec)}
              datasets={datasets}
              onSaved={list => {
                setInstruments(list);
                saved();
              }}
              onUnsaved={dirty => {
                unsaved.current.instruments = dirty;
              }}
            />
          )}
        </div>
      </div>
    </dialog>
  );
}

/** Drops empty optional fields and blank lines, so a saved file holds only what was set. */
function tidy<T extends object>(spec: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, raw] of Object.entries(spec)) {
    const v = Array.isArray(raw) ? raw.filter(x => !(typeof x === 'string' && !x.trim())) : raw;
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    out[k] = v;
  }
  return out as T;
}

/** JSON with keys in order, so two specs that differ only in key order compare equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return `{${entries
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

interface PaneProps<T> {
  entries: Entry<T>[];
  onSaved(list: Entry<T>[]): void;
  onUnsaved(dirty: boolean): void;
}

/**
 * A list of entries beside an editor for one, with New, Duplicate, Save, Reset to Shipped and
 * Delete. Shared by the exchanges and instruments.
 */
function useEntryEditor<T extends object>({entries, onSaved, onUnsaved}: PaneProps<T>, idOf: (spec: T) => string, fresh: () => T, copyOf: (spec: T) => T, faultsOf: (spec: T) => string[], put: (spec: T) => Promise<Entry<T>[]>, reset: (id: string) => Promise<Entry<T>[]>) {
  const [selected, setSelected] = useState<string | null>(entries[0] ? idOf(entries[0].spec) : null);
  const current = entries.find(e => idOf(e.spec) === selected) ?? null;
  const [draft, setDraft] = useState<T>(() => current?.spec ?? fresh());
  const [isNew, setIsNew] = useState(!current);
  const [faults, setFaults] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const dirty = isNew || canonical(tidy(draft)) !== canonical(current?.spec);

  // The mark goes with the pane: a draft that is no longer there is not asked about.
  useEffect(() => {
    onUnsaved(dirty);
    return () => onUnsaved(false);
  }, [dirty, onUnsaved]);

  const discard = () => !dirty || window.confirm('Discard your changes?');
  const open = (id: string) => {
    if (id === selected && !isNew) return;
    if (!discard()) return;
    const entry = entries.find(e => idOf(e.spec) === id);
    if (!entry) return;
    setSelected(id);
    setDraft(entry.spec);
    setIsNew(false);
    setFaults([]);
    setSaved(null);
  };
  const start = (spec: T) => {
    if (!discard()) return;
    setSelected(null);
    setDraft(spec);
    setIsNew(true);
    setFaults([]);
    setSaved(null);
  };
  const run = async (work: () => Promise<Entry<T>[]>, then: (list: Entry<T>[]) => void, done: string) => {
    setBusy(true);
    setFaults([]);
    try {
      const list = await work();
      onSaved(list);
      then(list);
      setSaved(done);
    } catch (e) {
      setFaults(e instanceof ApiError && e.faults.length ? e.faults : [message(e)]);
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const spec = tidy(draft);
    const found = faultsOf(spec);
    if (isNew && entries.some(e => idOf(e.spec) === idOf(spec))) found.unshift(`${idOf(spec)} is already in the list; pick another id`);
    if (found.length) return setFaults(found);
    void run(
      () => put(spec),
      list => {
        setSelected(idOf(spec));
        setDraft(list.find(e => idOf(e.spec) === idOf(spec))?.spec ?? spec);
        setIsNew(false);
      },
      'Saved.',
    );
  };
  const resetOrDelete = (source: Source) => {
    if (!current) return;
    const id = idOf(current.spec);
    const ask = source === 'user' ? `Delete ${id}? This cannot be undone.` : `Reset ${id} to the shipped version? Your changes to it will be lost.`;
    if (!window.confirm(ask)) return;
    void run(
      () => reset(id),
      list => {
        const back = list.find(e => idOf(e.spec) === id);
        if (back) {
          setDraft(back.spec);
        } else {
          setSelected(list[0] ? idOf(list[0].spec) : null);
          setDraft(list[0]?.spec ?? fresh());
          setIsNew(!list[0]);
        }
      },
      source === 'user' ? 'Deleted.' : 'Reset to the shipped version.',
    );
  };

  const list = (hint: (spec: T) => string | undefined, label: (spec: T) => string) => (
    <div className="entry-list" role="listbox" aria-label="Entries">
      {entries.map(e => (
        <button key={idOf(e.spec)} type="button" role="option" aria-selected={!isNew && selected === idOf(e.spec)} className={!isNew && selected === idOf(e.spec) ? 'on' : ''} onClick={() => open(idOf(e.spec))}>
          <span className="entry-name">{label(e.spec)}</span>
          <span className="entry-hint">
            {hint(e.spec)}
            <span className={`source source-${e.source}`}>{SOURCE_LABEL[e.source]}</span>
          </span>
        </button>
      ))}
      {isNew && (
        <button type="button" role="option" aria-selected className="on">
          <span className="entry-name">{idOf(draft) || 'New'}</span>
          <span className="entry-hint">Not saved</span>
        </button>
      )}
    </div>
  );

  const actions = (
    <div className="entry-actions">
      <button type="button" onClick={() => start(fresh())}>
        New
      </button>
      <button type="button" onClick={() => start(copyOf(draft))} disabled={isNew}>
        Duplicate
      </button>
      <span className="spacer" />
      {current && !isNew && current.source === 'changed' && (
        <button type="button" onClick={() => resetOrDelete('changed')} disabled={busy}>
          Reset to Shipped
        </button>
      )}
      {current && !isNew && current.source === 'user' && (
        <button type="button" className="danger" onClick={() => resetOrDelete('user')} disabled={busy}>
          Delete
        </button>
      )}
      <button type="button" className="primary" onClick={save} disabled={busy || !dirty}>
        Save
      </button>
    </div>
  );

  const status = (
    <>
      {faults.length > 0 && (
        <ul className="faults" role="alert">
          {faults.map(f => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      {saved && !dirty && faults.length === 0 && <p className="saved">{saved}</p>}
    </>
  );

  return {draft, setDraft, isNew, current, list, actions, status};
}

const timeZones = (() => {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  return zones.includes('UTC') ? zones : ['UTC', ...zones];
})();

/** A time of day as HH:MM on a 24-hour clock, whatever the browser's own clock style. */
function ClockInput({value, onChange, ...more}: {value: string; onChange(e: {target: {value: string}}): void; 'aria-describedby'?: string}) {
  return <input type="text" className="clock" inputMode="numeric" placeholder="17:00" maxLength={5} spellCheck={false} value={value} onChange={onChange} {...more} />;
}

/** What a control inside a Field must take, so that the hint of the field can be its description. */
type Described = ReactElement<{'aria-describedby'?: string}>;

/**
 * A setting under its word. The word and the control are one label, so the control is named by
 * the word and a click on the word reaches it. The hint is outside the label: it is what the
 * control is described by, and no part of its name. With `group`, for several controls under
 * one word, the word stays beside them and they name themselves: a label round them would hand
 * a click on the word to the first of them.
 */
function Field({label, hint, children, wide, group}: {label: string; hint?: string; children: Described; wide?: boolean; group?: boolean}) {
  const hintId = useId();
  return (
    <div className={`settings-field${wide ? ' wide' : ''}`}>
      {group ? (
        <>
          <span className="settings-label">{label}</span>
          {children}
        </>
      ) : (
        <label>
          <span className="settings-label">{label}</span>
          {hint ? cloneElement(children, {'aria-describedby': hintId}) : children}
        </label>
      )}
      {hint && (
        <span id={hintId} className="hint">
          {hint}
        </span>
      )}
    </div>
  );
}

function ExchangesPane(props: PaneProps<ExchangeSpec>) {
  const editor = useEntryEditor<ExchangeSpec>(
    props,
    s => s.id,
    () => ({id: '', name: 'New Exchange', timezone: 'UTC', dayStart: '00:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri']}),
    s => ({...structuredClone(s), id: `${s.id}-copy`, name: `${s.name} (Copy)`}),
    s => exchangeFaults(s),
    api.putExchange,
    api.resetExchange,
  );
  const {draft, setDraft, isNew} = editor;
  const set = (patch: Partial<ExchangeSpec>) => setDraft({...draft, ...patch});
  const symbolsId = useId();
  const breaks = draft.breaks ?? [];
  const holidays = draft.holidays ?? [];
  const earlyCloses = draft.earlyCloses ?? [];

  return (
    <div className="entries">
      {editor.list(
        s => s.timezone,
        s => s.name,
      )}
      <div className="entry-editor">
        {editor.actions}
        {editor.status}
        <div className="settings-grid">
          <Field label="Id" hint={isNew ? 'Lower case words joined by hyphens. Saved tabs refer to it.' : 'Fixed once saved. Duplicate to make a new one.'}>
            <input type="text" value={draft.id} disabled={!isNew} onChange={e => set({id: e.target.value})} spellCheck={false} />
          </Field>
          <Field label="Name">
            <input type="text" value={draft.name} onChange={e => set({name: e.target.value})} />
          </Field>
          <Field label="Description" wide>
            <textarea rows={2} value={draft.description ?? ''} onChange={e => set({description: e.target.value})} />
          </Field>
          <Field label="Time Zone" hint="The clock every time below is in.">
            <Select label="Time Zone" search value={draft.timezone} onChange={timezone => set({timezone})} options={timeZones.map(z => ({value: z, label: z.replace(/_/g, ' '), keywords: z}))} />
          </Field>
          <Field label="Trading Day Starts" hint="A day is named by the date it ends on: with 17:00, Sunday 17:00 starts Monday.">
            <ClockInput value={draft.dayStart} onChange={e => set({dayStart: e.target.value})} />
          </Field>
          <Field label="Trading Days" wide group>
            <div className="segmented" role="group" aria-label="Trading Days">
              {WEEKDAYS.map(day => {
                const on = draft.weekdays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={on}
                    className={on ? 'on' : ''}
                    onClick={() => set({weekdays: WEEKDAYS.filter(d => (d === day ? !on : draft.weekdays.includes(d)))})}
                  >
                    {WEEKDAY_LABEL[day]}
                  </button>
                );
              })}
            </div>
          </Field>
        </div>

        <h3>Daily Pauses</h3>
        {breaks.map((b, i) => (
          <div key={i} className="settings-row">
            <label>
              From <ClockInput value={b.from} onChange={e => set({breaks: breaks.map((x, k) => (k === i ? {...x, from: e.target.value} : x))})} />
            </label>
            <label>
              To <ClockInput value={b.to} onChange={e => set({breaks: breaks.map((x, k) => (k === i ? {...x, to: e.target.value} : x))})} />
            </label>
            <button type="button" className="icon-button" aria-label={`Remove pause ${i + 1}`} onClick={() => set({breaks: breaks.filter((_, k) => k !== i)})}>
              ×
            </button>
          </div>
        ))}
        <button type="button" className="link-button" onClick={() => set({breaks: [...breaks, {from: '17:00', to: '18:00'}]})}>
          Add Pause
        </button>

        <h3>Holidays</h3>
        {holidays.map((h, i) => (
          <HolidayRow key={i} index={i} entry={h} onChange={entry => set({holidays: holidays.map((x, k) => (k === i ? entry : x))})} onRemove={() => set({holidays: holidays.filter((_, k) => k !== i)})} />
        ))}
        <button type="button" className="link-button" onClick={() => set({holidays: [...holidays, '01-01']})}>
          Add Holiday
        </button>

        <h3>Early Closes</h3>
        {earlyCloses.map((c, i) => (
          <div key={i} className="settings-row">
            <label>
              Date{' '}
              <input type="text" className="short" placeholder="12-24" value={c.date} spellCheck={false} onChange={e => set({earlyCloses: earlyCloses.map((x, k) => (k === i ? {...x, date: e.target.value} : x))})} />
            </label>
            <label>
              Closes At <ClockInput value={c.time} onChange={e => set({earlyCloses: earlyCloses.map((x, k) => (k === i ? {...x, time: e.target.value} : x))})} />
            </label>
            <button type="button" className="icon-button" aria-label={`Remove early close ${i + 1}`} onClick={() => set({earlyCloses: earlyCloses.filter((_, k) => k !== i)})}>
              ×
            </button>
          </div>
        ))}
        <button type="button" className="link-button" onClick={() => set({earlyCloses: [...earlyCloses, {date: '12-24', time: '13:00'}]})}>
          Add Early Close
        </button>
        <p className="hint">A date is MM-DD for every year or YYYY-MM-DD for one year.</p>

        <h3 id={symbolsId}>Default For Symbols</h3>
        <textarea
          rows={2}
          className="code"
          spellCheck={false}
          aria-labelledby={symbolsId}
          aria-describedby={`${symbolsId}-hint`}
          value={(draft.symbols ?? []).join('\n')}
          onChange={e => set({symbols: e.target.value.split('\n')})}
        />
        <p id={`${symbolsId}-hint`} className="hint">
          One pattern (a regular expression) a line. A data file whose symbol matches opens on this exchange, unless an instrument names another.
        </p>

        <ExchangePreview spec={draft} />
      </div>
    </div>
  );
}

type HolidayKind = 'yearly' | 'once' | 'easter' | 'nth';

const HOLIDAY_KINDS: {value: HolidayKind; label: string}[] = [
  {value: 'yearly', label: 'Every Year'},
  {value: 'once', label: 'One Date'},
  {value: 'easter', label: 'From Easter'},
  {value: 'nth', label: 'Weekday of Month'},
];

function kindOf(entry: HolidayEntry): HolidayKind {
  if (typeof entry === 'string') return /^\d{4}-/.test(entry) ? 'once' : 'yearly';
  if ('easter' in entry) return 'easter';
  if ('month' in entry) return 'nth';
  return 'yearly';
}

const nameOf = (entry: HolidayEntry) => (typeof entry === 'string' ? '' : (entry.name ?? ''));
const named = (name: string) => (name.trim() ? {name} : {});

/** One holiday: a kind, and the fields that kind takes. */
function HolidayRow({index, entry, onChange, onRemove}: {index: number; entry: HolidayEntry; onChange(entry: HolidayEntry): void; onRemove(): void}) {
  const kind = kindOf(entry);
  const name = nameOf(entry);
  const yearly = (date: string, weekend: 'next' | 'none', nm: string): HolidayEntry => (!nm.trim() && weekend === 'none' ? date : {...named(nm), date, ...(weekend === 'next' ? {weekend} : {})});
  const date = typeof entry === 'string' ? entry : 'date' in entry ? entry.date : '';
  const weekend = typeof entry !== 'string' && 'date' in entry && entry.weekend === 'next' ? 'next' : 'none';

  const switchKind = (next: HolidayKind) => {
    if (next === kind) return;
    const year = new Date().getFullYear();
    if (next === 'yearly') onChange(yearly('01-01', 'none', name));
    else if (next === 'once') onChange(`${year}-01-01`);
    else if (next === 'easter') onChange({...named(name), easter: 0});
    else onChange({...named(name), month: 1, weekday: 'mon', nth: 1});
  };
  const rename = (nm: string) => {
    if (kind === 'yearly') onChange(yearly(date, weekend, nm));
    else if (typeof entry !== 'string') onChange({...entry, name: nm || undefined} as HolidayEntry);
  };

  return (
    <div className="settings-row holiday">
      <input type="text" aria-label={`Holiday ${index + 1} name`} placeholder={kind === 'once' ? 'A one-off date has no name' : 'Name'} value={name} disabled={kind === 'once'} onChange={e => rename(e.target.value)} />
      <Select<HolidayKind> label={`Holiday ${index + 1} kind`} value={kind} onChange={switchKind} options={HOLIDAY_KINDS} />
      {kind === 'yearly' && (
        <>
          <input type="text" className="short" aria-label="Month and day" placeholder="12-25" value={date} spellCheck={false} onChange={e => onChange(yearly(e.target.value, weekend, name))} />
          <Select<'next' | 'none'>
            label="On a Weekend"
            value={weekend}
            onChange={w => onChange(yearly(date, w, name))}
            options={[
              {value: 'none', label: 'Kept on a Weekend'},
              {value: 'next', label: 'Moved Off a Weekend'},
            ]}
          />
        </>
      )}
      {kind === 'once' && <input type="date" aria-label="Date" value={typeof entry === 'string' ? entry : ''} onChange={e => onChange(e.target.value)} />}
      {kind === 'easter' && typeof entry !== 'string' && 'easter' in entry && (
        <label>
          <NumberField className="short" min={-60} max={60} step={1} value={entry.easter} onChange={n => onChange({...entry, easter: Math.trunc(n)})} /> days from Easter Sunday
        </label>
      )}
      {kind === 'nth' && typeof entry !== 'string' && 'month' in entry && (
        <>
          <Select
            label="Which"
            value={String(entry.nth)}
            onChange={nth => onChange({...entry, nth: Number(nth)})}
            options={[1, 2, 3, 4, 5, -1].map(n => ({value: String(n), label: n === -1 ? 'Last' : ['First', 'Second', 'Third', 'Fourth', 'Fifth'][n - 1]!}))}
          />
          <Select<Weekday> label="Weekday" value={entry.weekday} onChange={weekday => onChange({...entry, weekday})} options={WEEKDAYS.map(d => ({value: d, label: WEEKDAY_LABEL[d]}))} />
          <Select label="Month" value={String(entry.month)} onChange={m => onChange({...entry, month: Number(m)})} options={MONTHS.map((m, k) => ({value: String(k + 1), label: m}))} />
        </>
      )}
      <button type="button" className="icon-button" aria-label={`Remove holiday ${index + 1}`} onClick={onRemove}>
        ×
      </button>
    </div>
  );
}

/** The hours the draft gives over the next seven days, and its holidays this year and next. */
function ExchangePreview({spec}: {spec: ExchangeSpec}) {
  const tidied = useMemo(() => tidy(spec), [spec]);
  const deferred = useDeferredValue(tidied);
  const [now] = useState(() => Math.floor(Date.now() / 60_000) * 60_000);
  const preview = useMemo(() => {
    if (exchangeFaults(deferred).length) return null;
    try {
      const calendar = new Calendar(deferred);
      const end = now + 7 * DAY_MS;
      const local = new Intl.DateTimeFormat('en-GB', {timeZone: deferred.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
      const utc = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
      const periods = openPeriods(calendar, now, end).map(p => ({
        local: `${local.format(p.from)} to ${local.format(p.to)}`,
        utc: `${utc.format(p.from)} to ${utc.format(p.to)}`,
        hours: (p.to - p.from) / 3_600_000,
        cut: p.from === now || p.to === end,
      }));
      const year = new Date(now).getUTCFullYear();
      const day = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'});
      const holidays = [year, year + 1].flatMap(y =>
        holidayDates(deferred.holidays ?? [], y).map(h => ({
          date: day.format(Date.UTC(Math.floor(h.ymd / 10_000), (Math.floor(h.ymd / 100) % 100) - 1, h.ymd % 100)),
          name: h.name,
          moved: h.moved,
        })),
      );
      return {periods, holidays};
    } catch (e) {
      return {error: message(e)};
    }
  }, [deferred, now]);

  return (
    <section className="preview" aria-label="Preview">
      <h3>Next 7 Days</h3>
      {!preview ? (
        <p className="hint">Fix the fields above to see the hours.</p>
      ) : 'error' in preview ? (
        <p className="error">{preview.error}</p>
      ) : (
        <>
          {preview.periods.length === 0 ? (
            <p className="muted">Closed for the whole week.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Open, Exchange Time</th>
                  <th>Open, UTC</th>
                  <th className="num">Hours</th>
                </tr>
              </thead>
              <tbody>
                {preview.periods.map(p => (
                  <tr key={p.utc}>
                    <td>{p.local}</td>
                    <td>{p.utc}</td>
                    <td className="num">
                      {p.hours.toFixed(p.hours % 1 ? 2 : 0)}
                      {p.cut ? ' (cut)' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="hint">From this minute; a span cut by the ends of the week is marked.</p>
          <h3>Holidays This Year and Next</h3>
          {preview.holidays.length === 0 ? (
            <p className="muted">None.</p>
          ) : (
            <ul className="holiday-list">
              {preview.holidays.map(h => (
                <li key={`${h.date} ${h.name}`}>
                  {h.date}
                  {/^\d/.test(h.name) ? '' : `, ${h.name}`}
                  {h.moved ? ' (moved off the weekend)' : ''}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function InstrumentsPane(props: PaneProps<InstrumentSpec> & {exchanges: ExchangeSpec[]; datasets: DatasetInfo[]}) {
  const {exchanges, datasets} = props;
  const editor = useEntryEditor<InstrumentSpec>(
    props,
    s => s.symbol,
    () => ({symbol: '', name: '', exchange: exchanges.some(x => x.id === 'utc') ? 'utc' : (exchanges[0]?.id ?? ''), kind: 'other', priceBasis: 'bid', tickSize: 0.01, tickValue: 1, currency: 'USD', digits: 2}),
    s => ({...structuredClone(s), symbol: `${s.symbol}2`, name: `${s.name} (Copy)`}),
    s => instrumentFaults(s),
    api.putInstrument,
    api.resetInstrument,
  );
  const {draft, setDraft, isNew} = editor;
  const set = (patch: Partial<InstrumentSpec>) => setDraft({...draft, ...patch});
  const filesOf = (symbol: string) => datasets.filter(d => d.symbol.toUpperCase() === symbol.toUpperCase());
  const files = filesOf(draft.symbol);
  const number = (value: string) => (value === '' ? (undefined as unknown as number) : Number(value));

  return (
    <div className="entries">
      {editor.list(
        s => {
          const n = filesOf(s.symbol).length;
          return n ? `${n} file${n === 1 ? '' : 's'}` : 'no files';
        },
        s => s.symbol,
      )}
      <div className="entry-editor">
        {editor.actions}
        {editor.status}
        <div className="settings-grid">
          <Field label="Symbol" hint={isNew ? 'As the data files name it, such as AUDUSD. Held in capitals.' : 'Fixed once saved. Duplicate to make a new one.'}>
            <input type="text" value={draft.symbol} disabled={!isNew} spellCheck={false} onChange={e => set({symbol: e.target.value.toUpperCase()})} />
          </Field>
          <Field label="Name">
            <input type="text" value={draft.name} onChange={e => set({name: e.target.value})} />
          </Field>
          <Field label="Description" wide>
            <textarea rows={2} value={draft.description ?? ''} onChange={e => set({description: e.target.value})} />
          </Field>
          <Field label="Exchange" hint="Its hours apply to this symbol's files.">
            <Select label="Exchange" value={draft.exchange} onChange={exchange => set({exchange})} options={exchanges.map(x => ({value: x.id, label: x.name, hint: x.id}))} />
          </Field>
          <Field label="Kind">
            <Select label="Kind" value={draft.kind} onChange={kind => set({kind})} options={INSTRUMENT_KINDS.map(k => ({value: k, label: k === 'fx' ? 'FX' : k[0]!.toUpperCase() + k.slice(1)}))} />
          </Field>
          <Field label="Prices Are" hint="What the prices in its files are.">
            <Select label="Price Basis" value={draft.priceBasis} onChange={priceBasis => set({priceBasis})} options={QUOTE_BASES.map(b => ({value: b, label: {bid: 'The Bid', mid: 'The Mid', last: 'The Last Trade'}[b]}))} />
          </Field>
          <Field label="Tick Size" hint="The smallest step the price moves in.">
            <input type="number" min={0} step="any" value={Number.isFinite(draft.tickSize) ? draft.tickSize : ''} onChange={e => set({tickSize: number(e.target.value)})} />
          </Field>
          <Field label="Tick Value" hint="What one tick is worth for one contract.">
            <input type="number" min={0} step="any" value={Number.isFinite(draft.tickValue) ? draft.tickValue : ''} onChange={e => set({tickValue: number(e.target.value)})} />
          </Field>
          <Field label="Currency" hint="Of the tick value, such as USD.">
            <input type="text" className="short" maxLength={3} value={draft.currency} spellCheck={false} onChange={e => set({currency: e.target.value.toUpperCase()})} />
          </Field>
          <Field label="Contract Size" hint="Units in one contract or lot. Optional.">
            <input type="number" min={0} step="any" value={draft.contractSize ?? ''} onChange={e => set({contractSize: e.target.value === '' ? undefined : Number(e.target.value)})} />
          </Field>
          <Field label="Digits" hint="Decimal places a price is shown with.">
            <input type="number" min={0} max={10} step={1} value={Number.isFinite(draft.digits) ? draft.digits : ''} onChange={e => set({digits: number(e.target.value)})} />
          </Field>
        </div>

        <h3>Data Files</h3>
        {files.length === 0 ? (
          <p className="muted">No data file has this symbol.</p>
        ) : (
          <ul className="file-names">
            {files.map(f => (
              <li key={f.id}>
                <code>{f.file}</code> <span className="muted">{f.baseTimeframe}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
