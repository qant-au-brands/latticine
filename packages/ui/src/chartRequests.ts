/**
 * A chart makes four requests: its bars, the lines of its indicators, the shading of its path
 * and the list of indicators. Each keeps its own failure. Only a failure of the bars takes the
 * place of the chart; one of the others is said beside the chart, which stays.
 */
export interface RequestErrors {
  bars: string | null;
  lines: string | null;
  shading: string | null;
  list: string | null;
}

export const NO_ERRORS: RequestErrors = Object.freeze({bars: null, lines: null, shading: null, list: null});

/** Sets or clears the failure of one request and leaves the others: for the setter of a state. The same object when nothing changes. */
export const put =
  (of: keyof RequestErrors, message: string | null) =>
  (errors: RequestErrors): RequestErrors =>
    errors[of] === message ? errors : {...errors, [of]: message};

export type ChartArea = 'importing' | 'error' | 'loading' | 'empty' | 'chart';

/** What stands where the chart is drawn. Without bars there is nothing to draw, so their failure alone takes the place of the chart. */
export function chartArea(state: {importing: boolean; errors: RequestErrors; loaded: boolean; bars: number}): ChartArea {
  if (state.importing) return 'importing';
  if (state.errors.bars !== null) return 'error';
  if (!state.loaded) return 'loading';
  return state.bars === 0 ? 'empty' : 'chart';
}

/** The failures said beside the chart. One of a request that is no longer wanted is left out; the list is wanted for as long as the window is there. */
export function sideNotes(errors: RequestErrors, wanted: {lines: boolean; shading: boolean}): string[] {
  const notes: string[] = [];
  if (errors.list !== null) notes.push(`The list of indicators could not be read, and is asked for again when the bars are next read: ${errors.list}`);
  if (wanted.lines && errors.lines !== null) notes.push(`The indicators could not be worked out: ${errors.lines}`);
  if (wanted.shading && errors.shading !== null) notes.push(`The path shading could not be read: ${errors.shading}`);
  return notes;
}

/** The lines in hand when they were worked out for these bars, and none when they belong to others: lines are never drawn over bars they were not worked out for. */
export function linesFor<B, T>(held: {of: B | null; items: T}, bars: B | null, none: T): T {
  return bars !== null && held.of === bars ? held.items : none;
}
