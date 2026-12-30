import {type KeyboardEvent, useEffect, useId, useMemo, useRef, useState} from 'react';
import {atLeast, type CalendarSpec, type Timeframe, TIMEFRAME_SECONDS, TIMEFRAMES} from '@latticine/core';
import {api, type BarsResponse, type DatasetInfo, type IndicatorInfo, type PathCoverage, type SeriesItem} from './api.ts';
import {BarPathPanel, CLASS_NAMES} from './BarPathPanel.tsx';
import {Chart, CLASS_TOKENS, type PlottedIndicator, type PlottedOutput} from './Chart.tsx';
import {DateField} from './DateField.tsx';
import {daySpan, toInput, ymdOfSeconds} from './dates.ts';
import {type ChartDoc, EXPR, type IndicatorInstance, newUid} from './model.ts';
import {NumberField} from './NumberField.tsx';
import {byPane, levelsOf, shiftOf} from './panes.ts';
import {chartArea, linesFor, NO_ERRORS, put, type RequestErrors, sideNotes} from './chartRequests.ts';
import {Select, type SelectOption} from './Select.tsx';

interface Props {
  doc: ChartDoc;
  datasets: DatasetInfo[];
  calendars: CalendarSpec[];
  /** Goes up each time an exchange or an instrument is saved or reset in Settings: the bars are then built again, since their hours can have changed. */
  generation: number;
  /** While the chart's file is being imported: how far that has got, 0 to 1. */
  importing?: number;
  /** Asks for the list of files again: a read that failed can mean the file changed. */
  onListAgain?(): void;
  onChange(doc: ChartDoc): void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const GROUPS: [string, string][] = [
  ['trend', 'Trend'],
  ['momentum', 'Momentum'],
  ['volatility', 'Volatility'],
  ['volume', 'Volume'],
  ['price-action', 'Price Action'],
  ['statistics', 'Statistics'],
  ['session', 'Session'],
];

const PRICE_INPUTS = ['close', 'open', 'high', 'low', 'volume', 'hl2', 'hlc3', 'ohlc4'];

/** The expression an item stands for: `RSI(14)`, `SMA(20, H4)`, or the typed expression. */
function itemExpr(item: IndicatorInstance, info: IndicatorInfo | undefined): string {
  if (item.id === EXPR) return item.expr ?? '';
  // A date and time is written in quotes, which is how an expression reads one.
  const args = (info?.params ?? []).map(p => (p.type === 'time' ? `'${item.params[p.key] ?? p.default}'` : String(item.params[p.key] ?? p.default)));
  if (item.input?.trim()) args.push(item.input.trim());
  return `${item.id.toUpperCase().replace(/-/g, '_')}(${args.join(', ')})`;
}

const NO_LINES = new Map<string, SeriesItem>();
const reason = (e: unknown) => String((e as Error).message ?? e);

export function ChartWindow({doc, datasets, calendars, generation, importing, onListAgain, onChange}: Props) {
  const [data, setData] = useState<BarsResponse | null>(null);
  // The failure of each request the chart makes, each on its own.
  const [errors, setErrors] = useState<RequestErrors>(NO_ERRORS);
  const [editing, setEditing] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState<IndicatorInfo[]>([]);
  // The lines of the indicators, with the bars they were worked out for.
  const [lines, setLines] = useState<{of: BarsResponse | null; items: Map<string, SeriesItem>}>({of: null, items: NO_LINES});
  const [picked, setPicked] = useState<number | null>(null);
  // The part of the chart that takes the focus: handed the focus back when the Bar Path panel is closed from inside.
  const chartFocus = useRef<HTMLDivElement>(null);
  const [coverage, setCoverage] = useState<PathCoverage | null>(null);

  // The list of indicators: asked for as the window opens and, while it is not in hand, again
  // with each read of the bars.
  const listed = catalogue.length > 0;
  useEffect(() => {
    if (listed) return;
    let live = true;
    api.indicators().then(
      list => {
        if (!live) return;
        setCatalogue(list);
        setErrors(put('list', null));
      },
      e => live && setErrors(put('list', reason(e))),
    );
    return () => {
      live = false;
    };
  }, [data, listed]);

  const large = datasets.find(d => d.id === doc.dataset)?.large ?? false;
  const range = useMemo(() => (large ? daySpan(doc.from, doc.to) : {}), [large, doc.from, doc.to]);

  // A file that is still being imported has no bars to ask for; the chart is read when it is in.
  const waiting = importing !== undefined;
  useEffect(() => {
    let live = true;
    setErrors(put('bars', null));
    if (waiting) {
      setData(null);
      return;
    }
    api
      .bars(doc.dataset, doc.calendar, doc.timeframe, range)
      .then(r => {
        if (!live) return;
        setData(r);
        setPicked(null);
      })
      .catch(e => {
        if (!live) return;
        setErrors(put('bars', reason(e)));
        onListAgain?.();
      });
    return () => {
      live = false;
    };
    // onListAgain: only called, and the same in effect on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.dataset, doc.calendar, doc.timeframe, range, waiting, generation]);

  // How each bar's path was built, for shading the chart, read for the same bars.
  useEffect(() => {
    setCoverage(null);
    if (!doc.path || !data) {
      // No longer wanted: a failure of it is not said any more.
      setErrors(put('shading', null));
      return;
    }
    let live = true;
    api
      .pathCoverage(doc.dataset, doc.calendar, doc.timeframe, range)
      .then(r => {
        if (!live) return;
        setCoverage(r);
        setErrors(put('shading', null));
      })
      .catch(e => live && setErrors(put('shading', reason(e))));
    return () => {
      live = false;
    };
    // data: the bars the classes belong to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.path, data]);

  const info = (id: string) => catalogue.find(d => d.id === id);
  const requests = useMemo(
    () => (catalogue.length ? doc.indicators.filter(i => i.id !== EXPR || i.expr?.trim()).map(item => ({uid: item.uid, expr: itemExpr(item, catalogue.find(d => d.id === item.id))})) : []),
    [doc.indicators, catalogue],
  );
  const requestKey = JSON.stringify(requests);

  useEffect(() => {
    if (!data || requests.length === 0) {
      setLines({of: data, items: NO_LINES});
      setErrors(put('lines', null));
      return;
    }
    let live = true;
    api
      .series(doc.dataset, doc.calendar, doc.timeframe, requests, range)
      .then(r => {
        if (!live) return;
        setLines({of: data, items: new Map(r.items.map(i => [i.uid, i]))});
        setErrors(put('lines', null));
      })
      .catch(e => {
        if (!live) return;
        // The lines of an earlier request are not those asked for now.
        setLines({of: data, items: NO_LINES});
        setErrors(put('lines', reason(e)));
      });
    return () => {
      live = false;
    };
    // requestKey stands for requests.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, requestKey]);

  const plotted = useMemo<PlottedIndicator[]>(() => {
    const out: PlottedIndicator[] = [];
    // Until the lines of new bars arrive, there are none to draw: not those of the bars before.
    const items = linesFor(lines, data, NO_LINES);
    for (const item of doc.indicators) {
      const r = items.get(item.uid);
      if (!r || 'error' in r) continue;
      const def = catalogue.find(d => d.id === item.id);
      // A picked indicator draws its values. Its reading, and an output its file keeps off the chart, are there to use in an expression.
      const off = new Set(def?.outputs.filter(o => o.hidden).map(o => o.key));
      const outputs = item.id === EXPR ? r.outputs : r.outputs.filter(o => o.kind !== 'reading' && !off.has(o.key));
      // A picked indicator has its levels at its own settings, and its lines ahead of their bars or behind them; a typed expression has every line it gives, each at its own bar.
      const levels = def && r.pane === 'separate' ? levelsOf(def, item.params) : [];
      const lines: PlottedOutput[] = outputs.map(o => {
        const shift = def ? shiftOf(def, o.key, item.params) : 0;
        return shift ? {...o, shift} : o;
      });
      out.push(...byPane({uid: item.uid, title: r.text, pane: r.pane, outputs: lines, ...(levels.length ? {levels} : {}), ...(def?.fills ? {fills: def.fills} : {})}));
    }
    return out;
  }, [doc.indicators, lines, data, catalogue]);

  const calendar = calendars.find(c => c.id === doc.calendar);
  const dataset = datasets.find(d => d.id === doc.dataset);
  const set = (patch: Partial<ChartDoc>) => onChange({...doc, ...patch});
  const setIndicators = (indicators: IndicatorInstance[]) => set({indicators});

  const addIndicator = (id: string) => {
    const def = info(id);
    const instance: IndicatorInstance =
      id === EXPR ? {uid: newUid(), id, params: {}, expr: ''} : {uid: newUid(), id, params: Object.fromEntries((def?.params ?? []).map(p => [p.key, p.default]))};
    setIndicators([...doc.indicators, instance]);
    setEditing(instance.uid);
  };

  // The picker: an expression first, then the indicators by group, each searchable by its description.
  const pickerOptions = useMemo<SelectOption[]>(
    () => [
      {value: EXPR, label: 'Expression…', hint: 'type your own', keywords: 'formula custom'},
      ...GROUPS.flatMap(([group, label]) =>
        catalogue
          .filter(d => d.group === group)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(d => ({value: d.id, label: d.name, group: label, title: d.description, keywords: d.description})),
      ),
    ],
    [catalogue],
  );

  const suggestions = useMemo(() => {
    const longer = TIMEFRAMES.filter(tf => TIMEFRAME_SECONDS[tf] > TIMEFRAME_SECONDS[doc.timeframe]);
    const symbols = [...new Set(datasets.map(d => d.symbol))].filter(s => s !== dataset?.symbol);
    const others = doc.indicators.map(i => itemExpr(i, catalogue.find(d => d.id === i.id))).filter(Boolean);
    return [...new Set([...PRICE_INPUTS, ...longer, ...symbols, ...symbols.map(s => `${s}.close`), ...others])];
  }, [datasets, dataset, doc.timeframe, doc.indicators, catalogue]);

  // The bars on show. While a read of the bars has failed, the failure stands where the chart would
  // be: the bars before it are still held, but nothing on the page may describe them.
  const onShow = errors.bars === null ? data : null;
  const report = onShow?.report;
  const notes = report
    ? [
        count(report.bars, 'source bar'),
        report.placeholders && `${count(report.placeholders, 'placeholder row')} dropped`,
        report.malformed && `${count(report.malformed, 'malformed row')} dropped (line ${report.malformedLines.join(', ')})`,
        report.notYearFirst && `${report.notYearFirst.toLocaleString()} of them with the date not written year first (2026-12-21 or 20261221 is read)`,
        report.duplicates && `${count(report.duplicates, 'duplicate')} dropped`,
        report.outOfOrder && `${count(report.outOfOrder, 'row')} out of order`,
        report.inconsistentOhlc && `${count(report.inconsistentOhlc, 'bar')} with high/low outside open/close`,
        report.negativeVolume && `${count(report.negativeVolume, 'negative volume')}`,
        report.outsideSession && `${count(report.outsideSession, 'bar')} outside the exchange's session`,
      ].filter(Boolean)
    : [];

  const listId = `inputs-${doc.uid}`;
  const area = chartArea({importing: waiting, errors, loaded: data !== null, bars: data?.bars.t.length ?? 0});
  const beside = sideNotes(errors, {lines: onShow !== null && requests.length > 0, shading: onShow !== null && !!doc.path});

  return (
    <section className="chart-window">
      <div className="toolbar">
        <strong className="symbol">{dataset?.symbol ?? doc.dataset}</strong>

        <div className="segmented" role="group" aria-label="Timeframe">
          {/* Timeframes under a minute show only for files that hold them. */}
          {TIMEFRAMES.filter(tf => TIMEFRAME_SECONDS[tf] >= 60 || (dataset !== undefined && atLeast(tf, dataset.baseTimeframe))).map(tf => (
            <button
              key={tf}
              className={tf === doc.timeframe ? 'on' : ''}
              aria-pressed={tf === doc.timeframe}
              onClick={() => set({timeframe: tf as Timeframe})}
              disabled={dataset !== undefined && !atLeast(tf, dataset.baseTimeframe)}
              title={dataset && !atLeast(tf, dataset.baseTimeframe) ? `This file holds ${dataset.baseTimeframe} bars` : undefined}
            >
              {tf}
            </button>
          ))}
        </div>

        {large && (
          <>
            <label title="A large file is read by date range. Empty dates show the last few weeks.">
              From{' '}
              <DateField value={doc.from} shown={onShow?.range?.from !== undefined ? ymdOfSeconds(onShow.range.from) : undefined} onChange={from => set({from})} />
            </label>
            <label>
              To <DateField value={doc.to} shown={onShow?.range?.to !== undefined ? ymdOfSeconds(onShow.range.to) : undefined} onChange={to => set({to})} />
            </label>
          </>
        )}

        <Select
          label="Exchange"
          title={calendar?.description}
          value={doc.calendar}
          onChange={calendar => set({calendar})}
          options={calendars.map(c => ({value: c.id, label: c.name, title: c.description}))}
        />

        <button
          className={doc.path ? 'on' : ''}
          aria-pressed={!!doc.path}
          onClick={() => {
            if (doc.path) setPicked(null);
            set({path: !doc.path});
          }}
          title="Shade each bar by how the path inside it was built (from shorter bars, partly, or by the rule), and click a bar to see its path"
        >
          Path
        </button>

        <Select label="Add Indicator" className="add-indicator" placeholder="Add Indicator…" value="" onChange={addIndicator} options={pickerOptions} />
      </div>

      <datalist id={listId}>
        {suggestions.map(s => (
          <option key={s} value={s} />
        ))}
      </datalist>

      {doc.indicators.length > 0 && (
        <div className="chips">
          {doc.indicators.map(instance => {
            const def = info(instance.id);
            const result = lines.items.get(instance.uid);
            const failed = result && 'error' in result ? result.error : null;
            const label = instance.id === EXPR ? instance.expr || 'New expression' : result && !('error' in result) ? result.text : itemExpr(instance, def);
            const name = instance.id === EXPR ? 'expression' : (def?.name ?? instance.id);
            return (
              <span key={instance.uid} className={`chip${failed ? ' chip-error' : ''}`} title={failed ?? def?.name}>
                {/* A failure is said in a word as well as by the colour, and the reason is what the chip is described by. */}
                <button className="chip-label" aria-describedby={failed ? `why-${doc.uid}-${instance.uid}` : undefined} onClick={() => setEditing(editing === instance.uid ? null : instance.uid)} title="Change settings">
                  {failed && <span className="chip-mark">Failed</span>}
                  {failed && ' '}
                  {label}
                </button>
                {failed && (
                  <span id={`why-${doc.uid}-${instance.uid}`} hidden>
                    {failed}
                  </span>
                )}
                <button className="chip-close" aria-label={`Remove ${name}`} onClick={() => setIndicators(doc.indicators.filter(i => i.uid !== instance.uid))}>
                  ×
                </button>
                {editing === instance.uid && (
                  <ItemEditor
                    item={instance}
                    def={def}
                    listId={listId}
                    error={failed}
                    onApply={next => setIndicators(doc.indicators.map(i => (i.uid === instance.uid ? next : i)))}
                    onClose={() => setEditing(null)}
                  />
                )}
              </span>
            );
          })}
        </div>
      )}

      {doc.path && errors.bars === null && (
        <div className="path-legend">
          {!coverage ? (
            <span>{errors.shading === null ? 'Reading the shorter bars…' : 'Not shaded'}</span>
          ) : (
            <>
              {(['data', 'mixed', 'rule'] as const).map(cls => (
                <span key={cls} className="path-legend-item">
                  <span className="path-swatch" style={{background: `var(${CLASS_TOKENS[cls]})`}} />
                  {CLASS_NAMES[cls]} {coverage.counts[cls].toLocaleString()}
                </span>
              ))}
              <span>
                {coverage.levels.length
                  ? `Read through ${coverage.levels.map(l => (l.cut ? `${l.timeframe} (its latest ${coverage.read.limit.toLocaleString()} bars only)` : l.timeframe)).join(', ')}`
                  : `No shorter bars of ${dataset?.symbol ?? 'this symbol'}`}
              </span>
            </>
          )}
        </div>
      )}

      {!waiting && onShow?.read.cut && onShow.read.first !== null && (
        <p className="cut-note" role="status">
          These dates hold {onShow.read.inRange.toLocaleString()} bars, and one read gives {onShow.read.limit.toLocaleString()}. The chart shows the latest of them, from {toInput(ymdOfSeconds(onShow.read.first))} (UTC). Bring
          To back to see earlier bars.
        </p>
      )}

      {beside.map(note => (
        <p key={note} className="request-note" role="alert">
          {note}
        </p>
      ))}

      <div className="chart-area">
        {area === 'importing' ? (
          <p className="muted" role="status">
            Importing, {Math.floor((importing ?? 0) * 100)}%. The chart opens when the file is in.
          </p>
        ) : area === 'error' ? (
          <p className="error" role="alert">
            {errors.bars}
          </p>
        ) : area === 'loading' ? (
          <p className="muted">Loading…</p>
        ) : area === 'empty' ? (
          <p className="muted">This file has no bars.</p>
        ) : (
          data && <Chart data={data} calendar={calendar} indicators={plotted} classes={doc.path ? (coverage?.classes ?? null) : null} picked={picked} onPick={doc.path ? setPicked : undefined} focusRef={chartFocus} />
        )}
        {onShow && picked !== null && picked < onShow.bars.t.length && (
          <BarPathPanel
            dataset={doc.dataset}
            calendar={doc.calendar}
            timeframe={doc.timeframe}
            t={onShow.bars.t[picked]!}
            hasPrevious={picked > 0}
            hasNext={picked < onShow.bars.t.length - 1}
            onStep={delta => setPicked(picked + delta)}
            onClose={() => {
              // The panel is closed from inside it, and what had the focus goes with it.
              setPicked(null);
              chartFocus.current?.focus();
            }}
          />
        )}
      </div>

      {notes.length > 0 && <footer className="status">{notes.join(' · ')}</footer>}
    </section>
  );
}

interface EditorProps {
  item: IndicatorInstance;
  def: IndicatorInfo | undefined;
  listId: string;
  error: string | null;
  onApply(item: IndicatorInstance): void;
  onClose(): void;
}

/** The settings of one chart item. Changes apply on Apply, Done or Enter. */
function ItemEditor({item, def, listId, error, onApply, onClose}: EditorProps) {
  const [draft, setDraft] = useState(item);
  // The expression the fields stand for as they are now: what Apply would have the chart ask for.
  const text = itemExpr(draft, def);
  const exprName = useId();
  const shown = useRef<HTMLElement>(null);
  // What Copy last did, and to which text: it is said only while that text is the one shown.
  const [copied, setCopied] = useState<{text: string; said: string} | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied({text, said: 'Copied'});
    } catch {
      // The browser would not: the text is selected, so that the keyboard copies it.
      if (shown.current) window.getSelection()?.selectAllChildren(shown.current);
      setCopied({text, said: 'Selected. Copy it with the keyboard.'});
    }
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onApply(draft);
    }
  };
  const bars = def && def.input !== 'price' && def.input !== 'volume';

  return (
    <span className="chip-editor" onKeyDown={keys}>
      {item.id === EXPR ? (
        <label className="wide">
          Expression
          <input
            type="text"
            list={listId}
            autoFocus
            spellCheck={false}
            placeholder="SMA(14, HH(12)) > close, or H[1] > H[2] and L[1] < L[2]"
            value={draft.expr ?? ''}
            onChange={e => setDraft({...draft, expr: e.target.value})}
          />
        </label>
      ) : (
        <>
          {(def?.params ?? []).map(p => (
            <label key={p.key}>
              {p.label}
              {p.type === 'choice' ? (
                <Select
                  label={p.label}
                  value={String(draft.params[p.key] ?? p.default)}
                  onChange={v => setDraft({...draft, params: {...draft.params, [p.key]: v}})}
                  options={p.options!.map(o => ({value: o, label: o}))}
                />
              ) : p.type === 'time' ? (
                // The field holds `2026-01-31T09:30` and the setting the same with a space, as it is written in an expression.
                <input
                  type="datetime-local"
                  value={String(draft.params[p.key] ?? p.default).replace(' ', 'T')}
                  onChange={e => setDraft({...draft, params: {...draft.params, [p.key]: e.target.value.replace('T', ' ')}})}
                />
              ) : (
                <NumberField
                  min={p.min}
                  max={p.max}
                  step={p.step ?? (p.type === 'integer' ? 1 : 'any')}
                  value={Number(draft.params[p.key] ?? p.default)}
                  onChange={n => setDraft({...draft, params: {...draft.params, [p.key]: n}})}
                />
              )}
            </label>
          ))}
          <label className="wide" title={bars ? `Reads ${def.input.replace(/-/g, ', ')}: this chart, another instrument or a longer timeframe` : 'Any series: a price, a column, another indicator, an instrument or a longer timeframe'}>
            Input
            <input
              type="text"
              list={listId}
              spellCheck={false}
              placeholder={bars ? 'this chart' : def?.input === 'volume' ? 'volume' : 'close'}
              value={draft.input ?? ''}
              onChange={e => setDraft({...draft, input: e.target.value})}
            />
          </label>
        </>
      )}
      <button onClick={() => onApply(draft)}>Apply</button>
      <button
        onClick={() => {
          onApply(draft);
          onClose();
        }}
      >
        Done
      </button>
      {def && (
        <span className="chip-expr" role="group" aria-labelledby={exprName}>
          <span id={exprName}>Expression</span>
          <code ref={shown}>{text}</code>
          {/* Enter on Copy copies: it is not the Enter that applies the settings. */}
          <button onKeyDown={e => e.key === 'Enter' && e.stopPropagation()} onClick={copy}>
            Copy
          </button>
          <span role="status">{copied?.text === text ? copied.said : ''}</span>
        </span>
      )}
      {error && <span className="chip-message">{error}</span>}
    </span>
  );
}
