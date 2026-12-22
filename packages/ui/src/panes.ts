import type {PlottedIndicator} from './Chart.tsx';

/**
 * One chart item as the panes draw it. The lines of an item over the price share the price scale,
 * so an output that is not a price (the slope of a regression line) is taken out of it and drawn
 * in a pane below. One such output names its pane; several keep the item's name. An item that
 * already has a pane of its own is left whole.
 */
export function byPane(item: PlottedIndicator): PlottedIndicator[] {
  if (item.pane !== 'price') return [item];
  const apart = item.outputs.filter(o => o.pane === 'separate');
  if (apart.length === 0) return [item];
  const rest = item.outputs.filter(o => o.pane !== 'separate');
  const below: PlottedIndicator = {uid: item.uid, title: apart.length === 1 ? apart[0]!.label : item.title, pane: 'separate', outputs: apart};
  return rest.length ? [{...item, outputs: rest}, below] : [below];
}

/** A value of a pane below, for the legend: four decimals, or three figures where four decimals would show none of it. */
export function paneNumber(v: number): string {
  const size = Math.abs(v);
  if (size >= 100) return v.toFixed(1);
  if (size === 0 || size >= 0.001) return v.toFixed(4);
  return v.toPrecision(3);
}
