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

/** Shading between two lines of an item, each named by the key of its output: from the first down to the second. */
export interface Fill {
  between: [string, string];
}

/**
 * The series each fill of an item lies between, in one pane: `drawn` is the item's lines in that
 * pane in the order they are drawn, and `first` the series of the first of them. A fill is left
 * out where either of its lines is not drawn in the pane.
 */
export function bandsOf(fills: Fill[] | undefined, drawn: string[], first: number): [number, number][] {
  return (fills ?? []).flatMap(({between: [a, b]}) => {
    const [from, to] = [drawn.indexOf(a), drawn.indexOf(b)];
    return from < 0 || to < 0 ? [] : [[first + from, first + to] as [number, number]];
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
