import type {CSSProperties} from 'react';
import type {SeasonalityResult, SeasonFigure, SeasonMeasure} from './api.ts';

export type Correction = 'fwer' | 'bh';

/** Whether a tested figure passes the chosen correction at 5%. */
export const passes = (f: SeasonFigure, correction: Correction) => f[correction] !== null && f[correction]! <= 0.05;

export function formatValue(measure: SeasonMeasure, v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '';
  if (measure.key === 'volume') return `${v.toFixed(2)}×`;
  return `${v.toFixed(measure.key === 'return' ? 2 : 1)} bp`;
}

export function formatDifference(measure: SeasonMeasure, v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '';
  const digits = measure.key === 'range' ? 1 : 2;
  const rounded = Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)}${measure.key === 'volume' ? '' : ' bp'}`;
}

/** The text in a cell: the value without its unit. */
function short(measure: SeasonMeasure, v: number | null): string {
  if (v === null) return '';
  return v.toFixed(measure.key === 'range' ? 1 : 2);
}

/** Which figure, independent of the measure: the same cell is picked on every measure tab. */
export const figureKey = (f: SeasonFigure) => `${f.kind}:${f.row}:${f.column}`;

export function figureName(result: SeasonalityResult, f: SeasonFigure): string {
  const row = f.row === null ? null : result.rows[f.row]!.label;
  const column = f.column === null ? null : result.columns[f.column]!.label;
  if (f.kind === 'row') return `${row}, every weekday`;
  if (f.kind === 'column') return `${column}, every time of day`;
  return `${column} ${row}`;
}

interface Props {
  result: SeasonalityResult;
  measure: SeasonMeasure;
  correction: Correction;
  /** The picked figure's key, from figureKey. */
  picked: string | null;
  onPick(f: SeasonFigure): void;
}

/**
 * Local time of day down, weekday across, with a margin for each row and column. A figure's
 * colour is its difference from the all-bar figure, blue below and orange above, scaled to the
 * largest difference among the cells. Figures that do not pass the correction are pale.
 */
export function Heatmap({result, measure, correction, picked, onPick}: Props) {
  const R = result.rows.length;
  const C = result.columns.length;
  const cells = measure.figures.filter(f => f.kind === 'cell');
  const rowMargins = measure.figures.filter(f => f.kind === 'row');
  const columnMargins = measure.figures.filter(f => f.kind === 'column');
  const scale = Math.max(1e-12, ...cells.map(f => (f.difference === null ? 0 : Math.abs(f.difference))));

  const figure = (f: SeasonFigure, key: string) => {
    const tested = f.p !== null;
    const strong = tested && passes(f, correction);
    const share = f.difference === null ? 0 : Math.min(1, Math.abs(f.difference) / scale);
    const style = {'--mix': `${Math.round(share * (strong ? 70 : 18))}%`} as CSSProperties;
    const classes = ['heat', f.kind, f.difference !== null && f.difference < 0 ? 'below' : 'above', strong ? 'pass' : '', !tested ? 'untested' : '', figureKey(f) === picked ? 'picked' : '', f.n === 0 ? 'empty' : ''];
    const label = `${figureName(result, f)}: ${f.n} bars${f.value === null ? '' : `, ${formatValue(measure, f.value)}`}${tested ? `, ${strong ? 'passes' : 'does not pass'}` : ', not tested'}`;
    return (
      <button key={key} className={classes.filter(Boolean).join(' ')} style={style} onClick={() => onPick(f)} aria-label={label} title={label}>
        {short(measure, f.value)}
      </button>
    );
  };

  return (
    <div className="heatmap-wrap">
      <div className="heatmap" style={{gridTemplateColumns: `auto repeat(${C}, minmax(48px, 1fr)) 6px minmax(60px, 1fr)`}} role="group" aria-label={`${measure.label} by time of day and weekday`}>
        <span className="corner" />
        {result.columns.map(c => (
          <span key={c.label} className="column-label">
            {c.label}
          </span>
        ))}
        <span />
        <span className="column-label">All Days</span>

        {result.rows.map((r, i) => (
          <div key={r.label} className={`heat-row${r.pause ? ' pause' : ''}`}>
            <span className="row-label">
              {r.label}
              {r.pause && <span className="muted"> pause</span>}
            </span>
            {Array.from({length: C}, (_, c) => figure(cells[i * C + c]!, `${i}-${c}`))}
            <span />
            {figure(rowMargins[i]!, `row-${i}`)}
          </div>
        ))}

        <span className="gap" style={{gridColumn: `1 / span ${C + 3}`}} />
        <span className="row-label">All Times</span>
        {columnMargins.map((f, c) => figure(f, `column-${c}`))}
        <span />
        <span className="heat overall" title="Every bar">
          {short(measure, measure.overall)}
        </span>
      </div>
      <p className="hint heat-key">
        <span className="swatch below" /> below all bars <span className="swatch above" /> above, darker the further. Outlined: passes the correction. Pale: does not.
        {R > 30 ? ' Scroll for the rest of the day.' : ''}
      </p>
    </div>
  );
}
