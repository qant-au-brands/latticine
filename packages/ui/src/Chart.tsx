import {type KeyboardEvent, type RefObject, useEffect, useId, useMemo, useRef, useState} from 'react';
import uPlot from 'uplot';
import {type CalendarSpec, ymdToMs} from '@latticine/core';
import type {BarsResponse, PathClass, SeriesOutput} from './api.ts';
import {chartKey, keptView, latestView} from './chartKeys.ts';
import {afterLast, legendBar} from './legend.ts';
import {candlesPlugin, levelsPlugin, type MarkerSeries, markersPlugin, navigationPlugin, pickPlugin, sessionLinesPlugin, type Shading, shadingPlugin} from './plugins.ts';
import {cssVar, SERIES_COLOURS} from './model.ts';
import {type Band, bandsOf, drawnAt, type Fill, type Level, paneNumber, placed, roomAhead, spanWith} from './panes.ts';
import {useThemeVersion} from './theme.ts';

/** A line or a mark of a chart item. */
export interface PlottedOutput extends SeriesOutput {
  /** For a line drawn ahead of the bar that holds each value: by how many bars. Behind it, when negative. */
  shift?: number;
}

export interface PlottedIndicator {
  uid: string;
  title: string;
  pane: 'price' | 'separate';
  outputs: PlottedOutput[];
  /** The lines across its pane that its values are read against. Only in a pane of its own. */
  levels?: Level[];
  /** The shading between two of its lines. */
  fills?: Fill[];
}

const isMarker = (o: SeriesOutput) => o.kind !== 'number';

/** A marker output's value in words, for the legend. */
function markerText(o: SeriesOutput, v: number): string {
  if (o.kind === 'event') return v === 1 ? '● yes' : 'no';
  if (o.kind === 'bool') return v ? '✓ true' : '✗ false';
  if (o.kind === 'reading') return v > 0 ? '↑ bullish' : v < 0 ? '↓ bearish' : '↔ sideways';
  return v === 1 ? '↑ long' : v === -1 ? '↓ short' : v === 2 ? '↔ hold' : '○ flat';
}

interface Props {
  data: BarsResponse;
  calendar: CalendarSpec | undefined;
  indicators: PlottedIndicator[];
  /** How each bar's path was built, one letter a bar (d, m or r), to shade the bars by. */
  classes?: string | null;
  /** The bar whose path is shown, picked out on the chart. */
  picked?: number | null;
  /** A bar picked, by a click on it or from the keyboard. None, when the keyboard lets the picked bar go. */
  onPick?(i: number | null): void;
  /** Given the part of the chart that takes the focus and the keys, for a caller that hands the focus back to it. */
  focusRef?: RefObject<HTMLDivElement | null>;
}

/** The colour token each path class is shaded with. */
export const CLASS_TOKENS: Record<PathClass, string> = {data: '--path-data', mixed: '--path-mixed', rule: '--path-rule'};
const CLASS_OF: Record<string, PathClass> = {d: 'data', m: 'mixed', r: 'rule'};

const SEPARATE_PANE_HEIGHT = 130;
const MIN_SEPARATE_HEIGHT = 80;
const MIN_PRICE_HEIGHT = 200;
const INITIAL_BARS = 150;
/** How faint the shading between two lines is: added to the colour of the line, which is #rrggbb. */
const FILL_ALPHA = '1f';

/** Decimal places the prices are quoted to, read from the data. */
function priceDecimals(values: number[]): number {
  let decimals = 0;
  for (const v of values.slice(-500)) decimals = Math.max(decimals, (String(v).split('.')[1] ?? '').length);
  return Math.min(decimals, 6);
}

export function Chart({data, calendar, indicators, classes = null, picked = null, onPick, focusRef}: Props) {
  const ownHost = useRef<HTMLDivElement>(null);
  const host = focusRef ?? ownHost;
  const hintId = useId();
  const plotsRef = useRef<uPlot[]>([]);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const view = useRef<{key: BarsResponse; min: number; max: number; ahead: number} | null>(null);
  const bars = data.bars;
  // The bar under the pointer, with the bars it is a bar of: an index does not outlive them.
  const [cursor, setCursor] = useState<{of: typeof bars; i: number} | null>(null);
  const n = bars.t.length;
  // The empty places after the last bar, for the lines drawn ahead of the bars.
  const ahead = roomAhead(indicators);
  const decimals = useMemo(() => priceDecimals(bars.c), [bars]);
  const timezone = calendar?.timezone ?? 'UTC';
  const themeVersion = useThemeVersion();

  // Read by the shading plugin at every draw, so a new pick or new classes need only a redraw.
  const shading = useRef<Shading>({colourOf: null, picked: null, pickedColour: ''});
  const classColours = useMemo(
    () => Object.fromEntries(Object.entries(CLASS_OF).map(([letter, cls]) => [letter, cssVar(CLASS_TOKENS[cls])])),
    // themeVersion: the colours change with the theme.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themeVersion],
  );
  shading.current = {
    colourOf: classes && classes.length === n ? i => classColours[classes[i]!] ?? null : null,
    picked,
    pickedColour: cssVar('--path-picked'),
  };

  const label = useMemo(() => {
    const time = new Intl.DateTimeFormat('en-GB', {timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
    const date = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'});
    return (i: number) => (data.timeframe === 'D1' ? date.format(ymdToMs(bars.d[i]!)) : time.format(bars.t[i]! * 1000));
  }, [bars, data.timeframe, timezone]);

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const places = n + ahead;
    const xs = Array.from({length: places}, (_, i) => i);
    // Each line along the places of the bar axis. A chart with no line off its own bar is given its lines as they are.
    const at = (values: (number | null)[], shift = 0) => (places === n && shift === 0 ? values : placed(values, shift, places));
    // Lines go where the item belongs; true/false, readings and signals are marked on the bars.
    const separate = indicators.filter(p => p.pane === 'separate' && p.outputs.some(o => !isMarker(o)));
    const overlays = indicators.filter(p => p.pane === 'price' || !p.outputs.some(o => !isMarker(o)));
    const markers: MarkerSeries[] = indicators.flatMap(p => p.outputs.filter(isMarker).map(o => ({kind: o.kind as MarkerSeries['kind'], values: o.values})));
    const colour = (k: number) => cssVar(SERIES_COLOURS[k % SERIES_COLOURS.length]!);
    // A shading: faint, in the colour of its item, or in the chart's colour for up or down where it has a tone.
    const shade = ([from, to, tone]: Band, own: string): uPlot.Band => ({series: [from, to], fill: (tone ? cssVar(`--${tone}`) : own) + FILL_ALPHA});
    const axisStroke = cssVar('--axis');
    const gridStroke = cssVar('--grid');
    const syncKey = `latticine-${Math.random()}`;

    const tickTime = new Intl.DateTimeFormat('en-GB', {timeZone: timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
    const tickDate = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', day: 'numeric', month: 'short', year: '2-digit'});
    const tick = (i: number) => (data.timeframe === 'D1' ? tickDate.format(ymdToMs(bars.d[i]!)) : tickTime.format(bars.t[i]! * 1000));

    const xAxis = (show: boolean): uPlot.Axis => ({
      show,
      stroke: axisStroke,
      grid: {stroke: gridStroke, width: 1},
      ticks: {stroke: gridStroke},
      space: 110,
      incrs: [1, 2, 3, 4, 6, 8, 12, 24, 48, 96, 120, 240, 480, 960, 1440, 2880, 5760, 11520, 23040],
      values: (_u, splits) => splits.map(i => (Number.isInteger(i) && i >= 0 && i < n ? tick(i) : '')),
    });
    const yAxis = (): uPlot.Axis => ({
      side: 1,
      stroke: axisStroke,
      grid: {stroke: gridStroke, width: 1},
      ticks: {stroke: gridStroke},
      size: 70,
      // Enough decimals to tell neighbouring labels apart, from the step between them.
      values: (_u, splits, _axis, _space, step) => splits.map(v => v.toFixed(Math.max(0, Math.min(8, Math.ceil(-Math.log10(step)))))),
    });
    const padded: uPlot.Range.Function = (_u, min, max) => {
      if (min == null || max == null) return [0, 1];
      const pad = (max - min) * 0.06 || Math.abs(max) * 0.001 || 1;
      return [min - pad, max + pad];
    };

    const plots: uPlot[] = [];
    let syncing = false;
    const syncScale = (u: uPlot, key: string) => {
      if (key !== 'x' || syncing) return;
      syncing = true;
      const {min, max} = u.scales.x;
      view.current = {key: data, min: min!, max: max!, ahead};
      for (const other of plots) if (other !== u) other.setScale('x', {min: min!, max: max!});
      syncing = false;
    };
    let frame = 0;
    const onCursor = (u: uPlot) => {
      cancelAnimationFrame(frame);
      const idx = u.cursor.idx;
      frame = requestAnimationFrame(() => setCursor(idx == null ? null : {of: bars, i: idx}));
    };
    const common = (extra: Partial<uPlot.Options>, last: boolean): Partial<uPlot.Options> => ({
      legend: {show: false},
      cursor: {sync: {key: syncKey}, drag: {x: false, y: false}, points: {show: false}, bind: {dblclick: () => () => null}},
      scales: {x: {time: false}, y: {range: padded}},
      padding: [8, 0, last ? 0 : 4, 8],
      plugins: [shadingPlugin(n, () => shading.current), navigationPlugin(places, () => plots, INITIAL_BARS), pickPlugin(n, i => onPickRef.current?.(i))],
      ...extra,
    });

    const panes: HTMLDivElement[] = [];
    const addPane = (title?: string) => {
      const pane = document.createElement('div');
      pane.className = 'pane';
      if (title) {
        const tag = document.createElement('span');
        tag.className = 'pane-label';
        tag.textContent = title;
        pane.append(tag);
      }
      root.append(pane);
      panes.push(pane);
      return pane;
    };

    // The price pane: high and low drive the price scale, the candles are drawn by a plugin under the lines.
    let k = 0;
    const overlaySeries: uPlot.Series[] = [];
    const overlayData: (number | null)[][] = [];
    const overlayBands: uPlot.Band[] = [];
    for (const p of overlays) {
      const drawn = p.outputs.filter(o => !isMarker(o));
      // The time, the high and the low come first.
      const first = 3 + overlaySeries.length;
      for (const output of drawn) {
        overlaySeries.push({label: output.label, stroke: colour(k), width: 1.25, points: {show: false}});
        overlayData.push(at(output.values, output.shift));
      }
      for (const band of bandsOf(p.fills, drawn.map(o => o.key), first)) overlayBands.push(shade(band, colour(k)));
      k++;
    }
    const priceOpts = {
      ...common(
        {
          series: [{}, {label: 'High', stroke: 'transparent', points: {show: false}}, {label: 'Low', stroke: 'transparent', points: {show: false}}, ...overlaySeries],
          axes: [xAxis(separate.length === 0), yAxis()],
          bands: overlayBands,
          hooks: {setScale: [syncScale], setCursor: [onCursor]},
        },
        separate.length === 0
      ),
    } as uPlot.Options;
    priceOpts.plugins = [...(priceOpts.plugins ?? []), sessionLinesPlugin(bars.d, data.timeframe === 'D1', cssVar('--session-line')), candlesPlugin(bars, cssVar('--up'), cssVar('--down')), markersPlugin(bars, markers, {up: cssVar('--up'), down: cssVar('--down'), neutral: cssVar('--axis'), event: cssVar('--accent')})];
    plots.push(new uPlot({...priceOpts, width: 100, height: 100}, [xs, at(bars.h), at(bars.l), ...overlayData] as uPlot.AlignedData, addPane()));

    separate.forEach((p, index) => {
      const lines = p.outputs.filter(o => !isMarker(o));
      const strokes: string[] = [];
      const series: uPlot.Series[] = lines.map(output => {
        const stroke = colour(k++);
        strokes.push(stroke);
        return output.style === 'histogram'
          ? {label: output.label, stroke, fill: stroke + '66', width: 0, paths: uPlot.paths.bars!({size: [0.6, 100]}), points: {show: false}}
          : {label: output.label, stroke, width: 1.25, points: {show: false}};
      });
      const last = index === separate.length - 1;
      const title = p.title;
      // Shaded in the colour of the first line named, where the shading has no tone of its own.
      const bands: uPlot.Band[] = bandsOf(p.fills, lines.map(o => o.key), 1).map(band => shade(band, strokes[band[0] - 1]!));
      const opts = common({series: [{}, ...series], axes: [xAxis(last), yAxis()], bands, hooks: {setScale: [syncScale]}}, last) as uPlot.Options;
      const levels = p.levels ?? [];
      if (levels.length) {
        // The scale holds the levels as well as the lines, and the levels are drawn under the lines.
        opts.scales = {
          ...opts.scales,
          y: {
            range: (u, min, max) => {
              // With a level there is always a span, whether or not a line is in view.
              const [low, high] = spanWith(levels, min, max);
              return padded(u, low!, high!, 'y');
            },
          },
        };
        opts.plugins = [...(opts.plugins ?? []), levelsPlugin(levels, cssVar('--session-line'), axisStroke)];
      }
      plots.push(new uPlot({...opts, width: 100, height: 100}, [xs, ...lines.map(o => at(o.values, o.shift))] as uPlot.AlignedData, addPane(title)));
    });

    const layout = () => {
      const width = root.clientWidth;
      const count = separate.length;
      // Each pane below the price has a 1 px border on top.
      const room = root.clientHeight - count;
      // The panes below keep their height while the price has its minimum; past that they share
      // what is left, down to their own minimum, and only then does the stack scroll.
      const paneHeight = count === 0 ? 0 : Math.max(MIN_SEPARATE_HEIGHT, Math.min(SEPARATE_PANE_HEIGHT, Math.floor((room - MIN_PRICE_HEIGHT) / count)));
      const priceHeight = Math.max(MIN_PRICE_HEIGHT, room - count * paneHeight);
      plots.forEach((u, i) => u.setSize({width, height: i === 0 ? priceHeight : paneHeight}));
    };
    layout();
    plotsRef.current = plots;
    const observer = new ResizeObserver(layout);
    observer.observe(root);

    // Keep the zoom when only the indicators change; start at the latest bars for new data.
    const keep = view.current?.key === data ? view.current : null;
    plots[0]!.setScale('x', keep ? keptView(keep, n, keep.ahead, ahead) : latestView(places, INITIAL_BARS));

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      plots.forEach(u => u.destroy());
      panes.forEach(p => p.remove());
      plotsRef.current = [];
    };
  }, [host, data, bars, indicators, n, ahead, timezone, themeVersion]);

  // Redraw for new shading, and bring a picked bar that is off screen into view.
  useEffect(() => {
    const plots = plotsRef.current;
    const first = plots[0];
    if (!first) return;
    const {min, max} = first.scales.x as {min: number; max: number};
    if (picked !== null && (picked < min + 0.5 || picked > max - 0.5)) {
      const span = max - min;
      first.setScale('x', {min: picked - span / 2, max: picked + span / 2});
    } else plots.forEach(u => u.redraw(false));
  }, [classes, picked, classColours]);

  // The keys of the chart in focus: what each does is worked out apart from the chart, in chartKeys.
  const onKeyDown = (e: KeyboardEvent) => {
    const first = plotsRef.current[0];
    if (!first) return;
    const {min, max} = first.scales.x as {min: number; max: number};
    const to = chartKey(e, {min, max, n, picked, canPick: !!onPick, ahead});
    if (to === null) return;
    e.preventDefault();
    if ('view' in to) first.setScale('x', to.view);
    else onPick?.(to.pick);
  };

  const i = legendBar(cursor, bars, n, ahead);
  const fmt = (v: number | null | undefined) => (v == null ? '' : v.toFixed(decimals));

  return (
    <div className="chart">
      <div className="legend">
        {i !== null && (
          <>
            {/* After the last bar there is no bar and no time: only what the lines drawn ahead have there. */}
            <span className="legend-time">{i < n ? label(i) : afterLast(i, n)}</span>
            {i < n && (
              <>
                <span>O {fmt(bars.o[i])}</span>
                <span>H {fmt(bars.h[i])}</span>
                <span>L {fmt(bars.l[i])}</span>
                <span>C {fmt(bars.c[i])}</span>
                <span className="muted">V {bars.v[i]?.toLocaleString()}</span>
              </>
            )}
            {indicators.map(p =>
              p.outputs.map(o => {
                // A line reads what is drawn at this place, which for a line off its own bar is the value of another bar.
                const v = isMarker(o) ? o.values[i] : drawnAt(o.values, o.shift ?? 0, i);
                const text = v == null ? '-' : isMarker(o) ? markerText(o, v) : p.pane === 'price' ? fmt(v) : paneNumber(v);
                return (
                  <span key={`${p.uid}-${o.key}`} className="legend-indicator" title={o.looksAhead ? `Worked out from ${o.looksAhead.join(', ')}, which reads the next bar` : undefined}>
                    {o.label} {text}
                    {o.looksAhead ? <em className="muted"> looks ahead</em> : null}
                  </span>
                );
              })
            )}
          </>
        )}
      </div>
      <div className="panes" ref={host} tabIndex={0} role="application" aria-label={`Chart of ${data.symbol} ${data.timeframe}`} aria-describedby={hintId} onKeyDown={onKeyDown} />
      <p id={hintId} className="hint chart-hint">
        Scroll to zoom, drag to pan, double-click to return to the latest bars{onPick ? ', click a bar for the path inside it' : ''}. With the chart in focus: Left and Right pan, + and - zoom, Home and End go to the first and the latest bars
        {onPick ? '; Enter picks the bar in the middle, Left and Right then move the picked bar, and Escape lets it go' : ''}. Times are {timezone === 'UTC' ? 'UTC' : `${timezone} time`}.
      </p>
    </div>
  );
}
