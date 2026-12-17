import {type KeyboardEvent, useEffect, useMemo, useState} from 'react';
import {atLeast, type CalendarSpec, type Timeframe, TIMEFRAME_SECONDS, TIMEFRAMES} from '@latticine/core';
import {api, type BarsResponse, type DatasetInfo, type IndicatorInfo, type SeriesItem} from './api.ts';
import {Chart, type PlottedIndicator} from './Chart.tsx';
import {daySpan, fromInput, toInput, ymdOfSeconds} from './dates.ts';
import {type ChartDoc, EXPR, type IndicatorInstance, newUid} from './model.ts';

interface Props {
  doc: ChartDoc;
  datasets: DatasetInfo[];
  calendars: CalendarSpec[];
  onChange(doc: ChartDoc): void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const GROUPS: [string, string][] = [
  ['trend', 'Trend'],
  ['momentum', 'Momentum'],
  ['volatility', 'Volatility'],
  ['volume', 'Volume'],
  ['price-action', 'Price action'],
  ['statistics', 'Statistics'],
  ['session', 'Session'],
];

const PRICE_INPUTS = ['close', 'open', 'high', 'low', 'volume', 'hl2', 'hlc3', 'ohlc4'];

/** The expression an item stands for: `RSI(14)`, `SMA(20, H4)`, or the typed expression. */
export function itemExpr(item: IndicatorInstance, info: IndicatorInfo | undefined): string {
  if (item.id === EXPR) return item.expr ?? '';
  const args = (info?.params ?? []).map(p => String(item.params[p.key] ?? p.default));
  if (item.input?.trim()) args.push(item.input.trim());
  return `${item.id.toUpperCase().replace(/-/g, '_')}(${args.join(', ')})`;
}

export function ChartWindow({doc, datasets, calendars, onChange}: Props) {
  const [data, setData] = useState<BarsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState<IndicatorInfo[]>([]);
  const [results, setResults] = useState<Map<string, SeriesItem>>(new Map());

  useEffect(() => {
    api.indicators().then(setCatalogue, e => setError(String(e.message ?? e)));
  }, []);

  const large = datasets.find(d => d.id === doc.dataset)?.large ?? false;
  const range = useMemo(() => (large ? daySpan(doc.from, doc.to) : {}), [large, doc.from, doc.to]);

  useEffect(() => {
    let live = true;
    setError(null);
    api
      .bars(doc.dataset, doc.calendar, doc.timeframe, range)
      .then(r => live && setData(r))
      .catch(e => live && setError(String(e.message ?? e)));
    return () => {
      live = false;
    };
  }, [doc.dataset, doc.calendar, doc.timeframe, range]);

  const info = (id: string) => catalogue.find(d => d.id === id);
  const requests = useMemo(
    () => (catalogue.length ? doc.indicators.filter(i => i.id !== EXPR || i.expr?.trim()).map(item => ({uid: item.uid, expr: itemExpr(item, catalogue.find(d => d.id === item.id))})) : []),
    [doc.indicators, catalogue],
  );
  const requestKey = JSON.stringify(requests);

  useEffect(() => {
    if (!data || requests.length === 0) {
      setResults(new Map());
      return;
    }
    let live = true;
    api
      .series(doc.dataset, doc.calendar, doc.timeframe, requests, range)
      .then(r => live && setResults(new Map(r.items.map(i => [i.uid, i]))))
      .catch(e => live && setError(String(e.message ?? e)));
    return () => {
      live = false;
    };
    // requestKey stands for requests.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, requestKey]);

  const plotted = useMemo<PlottedIndicator[]>(() => {
    const out: PlottedIndicator[] = [];
    for (const item of doc.indicators) {
      const r = results.get(item.uid);
      if (!r || 'error' in r) continue;
      // A picked indicator draws its values; its reading is there to use in an expression.
      const outputs = item.id === EXPR ? r.outputs : r.outputs.filter(o => o.kind !== 'reading');
      out.push({uid: item.uid, title: r.text, pane: r.pane, outputs});
    }
    return out;
  }, [doc.indicators, results]);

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

  const suggestions = useMemo(() => {
    const longer = TIMEFRAMES.filter(tf => TIMEFRAME_SECONDS[tf] > TIMEFRAME_SECONDS[doc.timeframe]);
    const symbols = [...new Set(datasets.map(d => d.symbol))].filter(s => s !== dataset?.symbol);
    const others = doc.indicators.map(i => itemExpr(i, catalogue.find(d => d.id === i.id))).filter(Boolean);
    return [...new Set([...PRICE_INPUTS, ...longer, ...symbols, ...symbols.map(s => `${s}.close`), ...others])];
  }, [datasets, dataset, doc.timeframe, doc.indicators, catalogue]);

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

  const listId = `inputs-${doc.uid}`;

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
              <input type="date" value={toInput(doc.from ?? (data?.range?.from !== undefined ? ymdOfSeconds(data.range.from) : undefined))} onChange={e => set({from: fromInput(e.target.value)})} />
            </label>
            <label>
              To <input type="date" value={toInput(doc.to ?? (data?.range?.to !== undefined ? ymdOfSeconds(data.range.to) : undefined))} onChange={e => set({to: fromInput(e.target.value)})} />
            </label>
          </>
        )}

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
          <option value={EXPR}>Expression…</option>
          {GROUPS.map(([group, label]) => {
            const members = catalogue.filter(d => d.group === group).sort((a, b) => a.name.localeCompare(b.name));
            return members.length === 0 ? null : (
              <optgroup key={group} label={label}>
                {members.map(d => (
                  <option key={d.id} value={d.id} title={d.description}>
                    {d.name}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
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
            const result = results.get(instance.uid);
            const failed = result && 'error' in result ? result.error : null;
            const label = instance.id === EXPR ? instance.expr || 'New expression' : result && !('error' in result) ? result.text : itemExpr(instance, def);
            const name = instance.id === EXPR ? 'expression' : (def?.name ?? instance.id);
            return (
              <span key={instance.uid} className={`chip${failed ? ' chip-error' : ''}`} title={failed ?? def?.name}>
                <button className="chip-label" onClick={() => setEditing(editing === instance.uid ? null : instance.uid)} title="Change settings">
                  {label}
                </button>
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
                <select value={String(draft.params[p.key] ?? p.default)} onChange={e => setDraft({...draft, params: {...draft.params, [p.key]: e.target.value}})}>
                  {p.options!.map(o => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  min={p.min}
                  max={p.max}
                  step={p.step ?? (p.type === 'integer' ? 1 : 'any')}
                  value={draft.params[p.key] ?? p.default}
                  onChange={e => setDraft({...draft, params: {...draft.params, [p.key]: e.target.value === '' ? p.default : Number(e.target.value)}})}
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
      {error && <span className="chip-message">{error}</span>}
    </span>
  );
}
