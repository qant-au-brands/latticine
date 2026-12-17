import {type KeyboardEvent, useEffect, useMemo, useRef, useState} from 'react';
import uPlot from 'uplot';
import {type Timeframe, TIMEFRAME_SECONDS} from '@latticine/core';
import {api, type BarPathResult, type PathClass, type ViewRule} from './api.ts';
import {CLASS_TOKENS} from './Chart.tsx';
import {cssVar} from './model.ts';
import {Select, type SelectOption} from './Select.tsx';
import {useThemeVersion} from './theme.ts';

interface Props {
  dataset: string;
  calendar: string;
  timeframe: Timeframe;
  /** The bar's open, UTC seconds. */
  t: number;
  /** Whether there is a bar before and after it on the chart. */
  hasPrevious: boolean;
  hasNext: boolean;
  onStep(delta: -1 | 1): void;
  onClose(): void;
}

const RULES: SelectOption<ViewRule>[] = [
  {value: 'shortest', label: 'Shortest', title: 'The high first when a bar closes below its open, the low first when it closes above'},
  {value: 'nearest', label: 'Nearest', title: 'The extreme nearer the open first'},
  {value: 'highFirst', label: 'High First', title: 'Always the high first'},
  {value: 'lowFirst', label: 'Low First', title: 'Always the low first'},
];

const RULE_TEXT: Record<ViewRule, string> = {
  shortest: 'Shortest takes the high first when a bar closes below its open and the low first when it closes above; on an equal close, the extreme nearer the open',
  nearest: 'Nearest takes the extreme nearer the open first; when both are as far, the high first if the bar closes below its open',
  highFirst: 'High First always takes the high first',
  lowFirst: 'Low First always takes the low first',
};

export const CLASS_NAMES: Record<PathClass, string> = {data: 'From the Data', mixed: 'Mixed', rule: 'By the Rule'};

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** How the path was built, in sentences, from the fields the server gives. */
export function explain(r: BarPathResult): string[] {
  const p = r.path;
  const out: string[] = [];
  const leaves = p.waypoints.length / 4;
  if (p.class === 'rule') {
    out.push(`No shorter bars of ${r.symbol} reach this bar's high and low, so its path is the rule's alone.`);
  } else {
    p.levels.forEach((u, k) => {
      const above = p.levels[k - 1];
      out.push(
        above
          ? `${above.covered.toLocaleString()} of those ${above.timeframe} bars are read through ${count(u.bars, `${u.timeframe} bar`)} in ${u.source}.`
          : `Built from ${count(u.bars, `${u.timeframe} bar`)} in ${u.source}.`,
      );
      if (above && above.covered < above.bars) {
        const left = above.bars - above.covered;
        out.push(`${left.toLocaleString()} of the ${above.timeframe} bars ${left === 1 ? 'has' : 'have'} no ${u.timeframe} bars that reach ${left === 1 ? 'its' : 'their'} high and low, so the rule orders ${left === 1 ? 'it' : 'them'} at ${above.timeframe}.`);
      }
      if (u.missing > 0) out.push(`${count(u.missing, `${u.timeframe} period`)} with the market open ${u.missing === 1 ? 'has' : 'have'} no bar; the path crosses straight to the next bar's open.`);
    });
  }
  const first = p.highFirst ? 'high' : 'low';
  out.push(p.highFirstFrom === 'data' ? `The bar's ${first} came first: the shorter bars show it.` : `The rule puts the bar's ${first} first.`);
  if (leaves === 1) {
    out.push(p.ruled ? `It opens between its high and low, so the rule decides which came first. ${RULE_TEXT[r.rule]}.` : `It opens at its ${p.waypoints[1]!.kind === 'high' ? 'low' : 'high'}, so the other extreme came after it and no rule is needed.`);
  } else if (p.ruled === 0) {
    out.push(`Each of the ${leaves.toLocaleString()} ${p.finest} bars opens at its high or its low, so the order inside each is known.`);
  } else {
    out.push(
      `${p.ruled === leaves ? `All ${leaves.toLocaleString()}` : `${p.ruled.toLocaleString()} of the ${leaves.toLocaleString()}`} ${p.finest} bars open between their high and low, so the rule orders ${p.ruled === leaves ? 'them' : 'those'}. ${RULE_TEXT[r.rule]}.${
        p.ruled < leaves ? ' The rest open at one of their extremes, so the other came after.' : ''
      }`,
    );
  }
  out.push(
    `Inside ${leaves === 1 ? 'the bar' : `each ${p.finest} bar`} the times of the high and low are not known. They are drawn a third and two thirds of the way through${
      p.ruled ? ', and the line is dashed where the rule set the order' : ''
    }.`,
  );
  return out;
}

export function BarPathPanel({dataset, calendar, timeframe, t, hasPrevious, hasNext, onStep, onClose}: Props) {
  const panel = useRef<HTMLElement>(null);
  const [rule, setRule] = useState<ViewRule>('shortest');
  const [result, setResult] = useState<BarPathResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [levelChoice, setLevelChoice] = useState<Timeframe | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    api
      .barPath({dataset, calendar, timeframe, t, rule})
      .then(r => live && setResult(r))
      .catch(e => live && setError(String(e.message ?? e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [dataset, calendar, timeframe, t, rule]);

  // Keep the arrow keys working after a click on the chart moves the focus away.
  useEffect(() => panel.current?.focus({preventScroll: true}), [t]);

  const level = result?.levels.find(l => l.timeframe === levelChoice) ?? result?.levels[0] ?? null;
  const digits = result?.digits ?? 5;
  const fmt = (v: number) => v.toFixed(digits);

  const span = useMemo(() => {
    if (!result) return '';
    const withSeconds = TIMEFRAME_SECONDS[result.timeframe] < 60;
    const day = new Intl.DateTimeFormat('en-GB', {timeZone: result.timezone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'});
    const time = new Intl.DateTimeFormat('en-GB', {timeZone: result.timezone, hour: '2-digit', minute: '2-digit', second: withSeconds ? '2-digit' : undefined, hourCycle: 'h23'});
    const from = result.bar.t * 1000;
    const to = result.bar.close * 1000;
    const sameDay = day.format(from) === day.format(to - 1);
    return sameDay ? `${day.format(from)}, ${time.format(from)} to ${time.format(to)}` : `${day.format(from)} ${time.format(from)} to ${day.format(to)} ${time.format(to)}`;
  }, [result]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' && hasPrevious) onStep(-1);
    else if (e.key === 'ArrowRight' && hasNext) onStep(1);
    else if (e.key === 'Escape') onClose();
    else return;
    e.preventDefault();
  };

  return (
    <aside className="bar-path" ref={panel} tabIndex={-1} onKeyDown={onKeyDown} aria-label="Bar Path">
      <div className="bar-path-head">
        <h3>Bar Path</h3>
        <button className="bar-path-close" aria-label="Close the bar path" onClick={onClose}>
          ×
        </button>
      </div>

      {result && (
        <>
          <div className="bar-path-when">
            <strong>{result.timeframe}</strong> {span} <span className="muted">({result.timezone === 'UTC' ? 'UTC' : `${result.timezone} time`})</span>
          </div>
          <div className="bar-path-ohlc">
            <span>O {fmt(result.bar.o)}</span>
            <span>H {fmt(result.bar.h)}</span>
            <span>L {fmt(result.bar.l)}</span>
            <span>C {fmt(result.bar.c)}</span>
            <span className="muted">
              {result.tickSize ? `Range ${count(Math.round((result.bar.h - result.bar.l) / result.tickSize), 'tick')}` : `Range ${fmt(result.bar.h - result.bar.l)}`}
            </span>
          </div>
          <div className="bar-path-class">
            <span className="path-swatch" style={{background: `var(${CLASS_TOKENS[result.path.class]})`}} />
            <span>
              {CLASS_NAMES[result.path.class]}
              {result.path.class !== 'rule' && <span className="muted">, down to {result.path.finest}</span>}
            </span>
          </div>
        </>
      )}

      <div className="bar-path-controls">
        <button onClick={() => onStep(-1)} disabled={!hasPrevious} title="The bar before (Left arrow)">
          ‹ Previous
        </button>
        <button onClick={() => onStep(1)} disabled={!hasNext} title="The bar after (Right arrow)">
          Next ›
        </button>
        <Select<ViewRule> label="Rule" title="How the high and low of the shortest bars are ordered" value={rule} onChange={setRule} options={RULES} />
        {result && result.levels.length > 1 && (
          <Select<Timeframe>
            label="Bars Drawn"
            title="Which shorter bars are drawn under the path"
            value={level?.timeframe ?? ''}
            onChange={setLevelChoice}
            options={result.levels.map(l => ({value: l.timeframe, label: `${l.timeframe} Bars`, hint: l.bars.t.length.toLocaleString()}))}
          />
        )}
        {loading && <span className="muted">Loading…</span>}
      </div>

      {error && <p className="error">{error}</p>}
      {result && <PathChart result={result} level={level} />}
      {result && (
        <ul className="bar-path-why">
          {explain(result).map(line => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </aside>
  );
}

/** Draws one level's bars as small candles, placed by time across the bar. */
function timeCandles(bars: BarPathResult['levels'][number]['bars'] | null, seconds: number, close: number, up: string, down: string): uPlot.Plugin {
  return {
    hooks: {
      drawAxes: u => {
        if (!bars) return;
        const {ctx, bbox} = u;
        const line = Math.max(1, Math.round(devicePixelRatio));
        ctx.save();
        ctx.beginPath();
        ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
        ctx.clip();
        for (let j = 0; j < bars.t.length; j++) {
          const left = u.valToPos(bars.t[j]!, 'x', true);
          const right = u.valToPos(Math.min(bars.t[j]! + seconds, close), 'x', true);
          const x = Math.round((left + right) / 2);
          const body = Math.max(1, Math.floor((right - left) * 0.7));
          const high = Math.round(u.valToPos(bars.h[j]!, 'y', true));
          const low = Math.round(u.valToPos(bars.l[j]!, 'y', true));
          const open = Math.round(u.valToPos(bars.o[j]!, 'y', true));
          const shut = Math.round(u.valToPos(bars.c[j]!, 'y', true));
          ctx.fillStyle = bars.c[j]! >= bars.o[j]! ? up : down;
          ctx.fillRect(x - Math.floor(line / 2), high, line, Math.max(line, low - high));
          if (body > 2) ctx.fillRect(x - Math.floor(body / 2), Math.min(open, shut), body, Math.max(line, Math.abs(shut - open)));
        }
        ctx.restore();
      },
    },
  };
}

/** The path through the waypoints, solid where the data set the order and dashed where the rule did, with O, H, L and C marked. */
function pathLine(result: BarPathResult, colour: string, labelColour: string): uPlot.Plugin {
  const w = result.path.waypoints;
  const ruled = (k: number) => {
    const p = w[k]!;
    return (p.kind === 'high' || p.kind === 'low') && p.from === 'rule';
  };
  let hi = 0;
  let lo = 0;
  w.forEach((p, k) => {
    if (p.price > w[hi]!.price) hi = k;
    if (p.price < w[lo]!.price) lo = k;
  });
  return {
    hooks: {
      draw: u => {
        const {ctx, bbox} = u;
        const dpr = devicePixelRatio;
        const x = (k: number) => u.valToPos(w[k]!.t, 'x', true);
        const y = (k: number) => u.valToPos(w[k]!.price, 'y', true);
        ctx.save();
        ctx.beginPath();
        ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
        ctx.clip();
        ctx.strokeStyle = colour;
        ctx.lineWidth = 1.5 * dpr;
        ctx.lineJoin = 'round';
        // Consecutive segments of one style are stroked together.
        let k = 0;
        while (k < w.length - 1) {
          const dashed = ruled(k) || ruled(k + 1);
          ctx.setLineDash(dashed ? [4 * dpr, 3 * dpr] : []);
          ctx.beginPath();
          ctx.moveTo(x(k), y(k));
          while (k < w.length - 1 && (ruled(k) || ruled(k + 1)) === dashed) {
            k++;
            ctx.lineTo(x(k), y(k));
          }
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.font = `600 ${11 * dpr}px system-ui, sans-serif`;
        ctx.fillStyle = labelColour;
        const label = (text: string, k: number, align: CanvasTextAlign, baseline: CanvasTextBaseline, dx: number, dy: number) => {
          ctx.textAlign = align;
          ctx.textBaseline = baseline;
          ctx.fillText(text, x(k) + dx * dpr, y(k) + dy * dpr);
        };
        label('O', 0, 'left', 'bottom', 3, -3);
        label('H', hi, 'center', 'bottom', 0, -4);
        label('L', lo, 'center', 'top', 0, 4);
        label('C', w.length - 1, 'right', 'bottom', -3, -3);
        ctx.restore();
      },
    },
  };
}

function PathChart({result, level}: {result: BarPathResult; level: BarPathResult['levels'][number] | null}) {
  const host = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const themeVersion = useThemeVersion();
  const digits = result.digits ?? 5;

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const w = result.path.waypoints;
    const withSeconds = TIMEFRAME_SECONDS[result.path.finest] < 60 || result.bar.close - result.bar.t <= 600;
    const tick = new Intl.DateTimeFormat('en-GB', {timeZone: result.timezone, hour: '2-digit', minute: '2-digit', second: withSeconds ? '2-digit' : undefined, hourCycle: 'h23'});
    const axisStroke = cssVar('--axis');
    const gridStroke = cssVar('--grid');
    const pad = (result.bar.h - result.bar.l) * 0.08 || Math.abs(result.bar.h) * 0.0005 || 1;
    let frame = 0;
    const plot = new uPlot(
      {
        width: root.clientWidth,
        height: 230,
        legend: {show: false},
        cursor: {drag: {x: false, y: false}, points: {show: false}},
        scales: {x: {time: false, range: [result.bar.t, result.bar.close]}, y: {range: [result.bar.l - pad, result.bar.h + pad]}},
        series: [{}, {stroke: 'transparent', points: {show: false}}],
        axes: [
          {
            stroke: axisStroke,
            grid: {stroke: gridStroke, width: 1},
            ticks: {stroke: gridStroke},
            space: 70,
            incrs: [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400, 21_600, 43_200, 86_400],
            values: (_u, splits) => splits.map(s => tick.format(s * 1000)),
          },
          {side: 1, size: 64, stroke: axisStroke, grid: {stroke: gridStroke, width: 1}, ticks: {stroke: gridStroke}, values: (_u, splits) => splits.map(v => v.toFixed(digits))},
        ],
        padding: [10, 0, 0, 22],
        hooks: {
          setCursor: [
            u => {
              cancelAnimationFrame(frame);
              const idx = u.cursor.idx;
              frame = requestAnimationFrame(() => setHover(idx ?? null));
            },
          ],
        },
        plugins: [
          timeCandles(level?.bars ?? null, level ? TIMEFRAME_SECONDS[level.timeframe] : 0, result.bar.close, cssVar('--up') + '80', cssVar('--down') + '80'),
          pathLine(result, cssVar('--text'), cssVar('--accent')),
        ],
      },
      [w.map(p => p.t), w.map(p => p.price)],
      root,
    );
    const observer = new ResizeObserver(() => plot.setSize({width: root.clientWidth, height: 230}));
    observer.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      plot.destroy();
      setHover(null);
    };
  }, [result, level, digits, themeVersion]);

  const point = hover !== null ? result.path.waypoints[hover] : undefined;
  const clock = useMemo(
    () => new Intl.DateTimeFormat('en-GB', {timeZone: result.timezone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'}),
    [result.timezone],
  );
  const kinds = {open: 'Open', high: 'High', low: 'Low', close: 'Close'};

  return (
    <>
      <div className="bar-path-chart" ref={host} />
      <div className="bar-path-readout">
        {point ? (
          <>
            {clock.format(point.t * 1000)}
            {point.estimated ? ' (estimated)' : ''}: {kinds[point.kind]} of a {point.timeframe} bar, {point.price.toFixed(digits)}
            {point.kind === 'high' || point.kind === 'low' ? (point.from === 'rule' ? ', ordered by the rule' : ', order from the data') : ''}
          </>
        ) : (
          <span>Point at the path for each step.</span>
        )}
      </div>
    </>
  );
}
