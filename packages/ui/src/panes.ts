import type {PlottedIndicator} from './Chart.tsx';

/**
 * One chart item as the panes draw it. The lines of an item over the price share the price scale,
 * so an output that is not a price (the slope of a regression line) is taken out of it and drawn
 * in a pane below. One such output names its pane; several keep the item's name. The other way,
 * a price among the lines of an item with a pane of its own (the average the Elder Ray Index
 * measures from) is taken out of that pane and drawn over the bars, and the levels of the item
 * stay in its pane. An item whose outputs all belong where it is drawn is left whole.
 */
export function byPane(item: PlottedIndicator): PlottedIndicator[] {
  const other = item.pane === 'price' ? 'separate' : 'price';
  const apart = item.outputs.filter(o => o.pane === other);
  if (apart.length === 0) return [item];
  const rest = item.outputs.filter(o => o.pane !== other);
  const moved: PlottedIndicator = {uid: item.uid, title: other === 'separate' && apart.length === 1 ? apart[0]!.label : item.title, pane: other, outputs: apart, ...(item.fills ? {fills: item.fills} : {})};
  return rest.length ? [{...item, outputs: rest}, moved] : [moved];
}

/**
 * How many bars to the right of the bar that holds it a line of a picked indicator is drawn, at
 * the settings of its item: to the left when negative, and 0 for a line at its own bar. A line
 * drawn by a setting follows its field; a setting the item does not hold is at its default. What
 * is not a whole number of bars moves nothing.
 */
export function shiftOf(
  info: {params: {key: string; default: number | string}[]; outputs: {key: string; ahead?: number | string; behind?: number | string}[]},
  key: string,
  params: Record<string, number | string>,
): number {
  const output = info.outputs.find(o => o.key === key);
  const bars = (by: number | string | undefined) => {
    if (by === undefined) return 0;
    const value = typeof by === 'string' ? Number(params[by.slice(1)] ?? info.params.find(p => p.key === by.slice(1))?.default) : by;
    return Number.isInteger(value) ? value : 0;
  };
  return bars(output?.ahead) - bars(output?.behind);
}

/** What a line moved `shift` bars to the right has at place `i` of the bar axis: the value of the bar that many back, where there is one. */
export function drawnAt(values: ArrayLike<number | null>, shift: number, i: number): number | null {
  return values[i - shift] ?? null;
}

/**
 * A line as it is drawn along the `places` places of the bar axis, moved `shift` bars to the
 * right (to the left when negative). The places after the last bar hold only what a line drawn
 * ahead of the bars puts there.
 */
export function placed(values: ArrayLike<number | null>, shift: number, places: number): (number | null)[] {
  return Array.from({length: places}, (_, i) => drawnAt(values, shift, i));
}

/** The empty places a chart keeps after its last bar: as many as its furthest line ahead is drawn. */
export function roomAhead(items: {outputs: {shift?: number}[]}[]): number {
  return Math.max(0, ...items.flatMap(item => item.outputs.map(o => o.shift ?? 0)));
}

/**
 * Shading between two lines of an item, each named by the key of its output: from the first down
 * to the second. With `tones` it is shaded both ways round: in the first tone where the first
 * line is over the second, and in the second where it is under.
 */
export interface Fill {
  between: [string, string];
  tones?: [Tone, Tone];
}

/** A colour of the chart that a shading in two tones is drawn in. */
export type Tone = 'up' | 'down';

/** One shading as the chart draws it: from one series down to another, and in a tone where it is not in the colour of its item. */
export type Band = [from: number, to: number, tone?: Tone];

/**
 * The series each fill of an item lies between, in one pane: `drawn` is the item's lines in that
 * pane in the order they are drawn, and `first` the series of the first of them. A fill is left
 * out where either of its lines is not drawn in the pane. A fill in two tones is two shadings,
 * the second the other way round, since a shading is drawn only from the higher line down.
 */
export function bandsOf(fills: Fill[] | undefined, drawn: string[], first: number): Band[] {
  return (fills ?? []).flatMap(({between: [a, b], tones}): Band[] => {
    const [from, to] = [drawn.indexOf(a), drawn.indexOf(b)];
    if (from < 0 || to < 0) return [];
    return tones
      ? [
          [first + from, first + to, tones[0]],
          [first + to, first + from, tones[1]],
        ]
      : [[first + from, first + to]];
  });
}

/** A line across a pane, to read its values against. */
export interface Level {
  value: number;
  label?: string;
}

/**
 * The levels of a picked indicator at the settings of its item. A level at a setting is where
 * that setting is, so the line follows its field; a setting the item does not hold is at its
 * default. What is not a number draws no line.
 */
export function levelsOf(info: {params: {key: string; default: number | string}[]; levels?: {value: number | string; label?: string}[]}, params: Record<string, number | string>): Level[] {
  return (info.levels ?? []).flatMap(level => {
    const key = typeof level.value === 'string' ? level.value.slice(1) : null;
    const value = key === null ? (level.value as number) : Number(params[key] ?? info.params.find(p => p.key === key)?.default);
    return Number.isFinite(value) ? [{value, ...(level.label ? {label: level.label} : {})}] : [];
  });
}

/** What the scale of a pane spans: its lines in view, widened to hold its levels, so that a level is never off the pane. */
export function spanWith(levels: Level[], min: number | null, max: number | null): [number | null, number | null] {
  const values = levels.map(l => l.value);
  const low = [...(min === null ? [] : [min]), ...values];
  const high = [...(max === null ? [] : [max]), ...values];
  return [low.length ? Math.min(...low) : null, high.length ? Math.max(...high) : null];
}

/** What is written beside a level: its name, where it has one, and its value. */
export function levelText(level: Level): string {
  return level.label ? `${level.label} ${level.value}` : String(level.value);
}

/** A value of a pane below, for the legend: four decimals, or three figures where four decimals would show none of it. */
export function paneNumber(v: number): string {
  const size = Math.abs(v);
  if (size >= 100) return v.toFixed(1);
  if (size === 0 || size >= 0.001) return v.toFixed(4);
  return v.toPrecision(3);
}
