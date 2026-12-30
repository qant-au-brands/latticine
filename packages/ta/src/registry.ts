import {fileURLToPath} from 'node:url';
import {
  instantiate,
  type IndicatorDescriptor,
  type IndicatorGroup,
  type IndicatorInstance,
  loadDescriptors,
  type ParamDescriptor,
  type ParamValue,
} from './descriptor.ts';
import {type Reading, readingValue} from './reading.ts';

/** One bar as an indicator sees it. `day` is the trading day from the chart's calendar, and `time` the instant the bar opened, in UTC seconds. */
export interface BarInput {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  day: number;
  time: number;
}

export type ParamDef = ParamDescriptor;

/** What an output holds: a number, true/false (1/0), a reading (+1, -1, 0), or a position (1 long, -1 short, 0 flat). */
export type OutputKind = 'number' | 'bool' | 'reading' | 'signal';

export interface OutputDef {
  key: string;
  label: string;
  style?: 'line' | 'histogram';
  kind: OutputKind;
  /** Set for a line that is not drawn where its indicator is: in a pane of its own, or over the price (see the descriptor's `pane`). */
  pane?: 'price' | 'separate';
  /** Set for a line drawn ahead of its own bar: by how many bars, or by the "$key" of a whole-number parameter (see the descriptor's `ahead`). */
  ahead?: number | string;
  /** The same for a line drawn behind its own bar. */
  behind?: number | string;
  /** Set for an output that a chart leaves out: it is worked, and is in the frame and in expressions (see the descriptor's `hidden`). */
  hidden?: true;
  /** 1 when each value arrives one input late and belongs on the bar before (see the descriptor's `lookAhead`). */
  lookAhead?: 1;
}

/** Takes the next input, returns the indicator's outputs for it, or null while it warms up. */
export type Stepper = (bar: BarInput) => Record<string, number> | null;
export type SeriesStepper = (value: number) => Record<string, number> | null;

export interface IndicatorDef {
  id: string;
  name: string;
  group: IndicatorGroup;
  pane: 'price' | 'separate';
  description?: string;
  params: ParamDef[];
  outputs: OutputDef[];
  /** The bar fields it reads, from the class: 'price' (one series, the close by default), 'volume', or a candle shape such as 'high-low-close'. */
  input: string;
  descriptor: IndicatorDescriptor;
  /** Runs on the bars. `zone` is the time zone of the chart's exchange, on whose clock a date and time among the settings is read: UTC where none is given. */
  create(params: Record<string, ParamValue>, zone?: string): Stepper;
  /** Runs on any single series. Only for indicators whose input is 'price' or 'volume'. */
  createSeries(params: Record<string, ParamValue>): SeriesStepper;
}

/** The descriptors folder, `packages/ta/indicators`. */
export const INDICATOR_DIR = fileURLToPath(new URL('../indicators', import.meta.url));

/** An output worked from another (see the descriptor's `when`), with its level read from the settings. */
type Worked = {key: string; from: string} & ({test: 'falls'} | {test: 'above' | 'below'; level: number});

function workedOutputs(d: IndicatorDescriptor, params: Record<string, ParamValue>): Worked[] {
  // A chart saved before a setting was there does not hold it, so it takes the default.
  const setting = (name: string) => Number(params[name.slice(1)] ?? d.params.find(p => p.key === name.slice(1))!.default);
  return d.outputs.flatMap((o): Worked[] => {
    if (!o.when) return [];
    if ('falls' in o.when) return [{key: o.key, from: o.when.falls, test: 'falls'}];
    const [test, [from, level]] = 'above' in o.when ? (['above', o.when.above] as const) : (['below', o.when.below] as const);
    return [{key: o.key, from, test, level: setting(level)}];
  });
}

/**
 * Reads what the class gives for one input into the outputs. One is made for each run, with its
 * settings: an output that marks a fall remembers the bar before, and two runs must not share it.
 */
function reader(d: IndicatorDescriptor, withReading: boolean, params: Record<string, ParamValue>) {
  const worked = workedOutputs(d, params);
  /** What each output that marks a fall read on the last bar it had a value. */
  const before = new Map<string, number>();
  return (indicator: IndicatorInstance, result: unknown): Record<string, number> | null => {
    if (result === null || result === undefined) return null;
    const out: Record<string, number> = {};
    for (const o of d.outputs) {
      if (o.when) continue;
      const raw = o.from === undefined ? result : (result as Record<string, unknown>)[o.from];
      out[o.key] = typeof raw === 'boolean' ? (raw ? 1 : 0) : typeof raw === 'number' ? raw : NaN;
    }
    for (const w of worked) {
      const value = out[w.from]!;
      if (w.test === 'falls') {
        const was = before.get(w.key);
        out[w.key] = was === undefined || Number.isNaN(value) ? NaN : was === 1 && value === 0 ? 1 : 0;
        if (!Number.isNaN(value)) before.set(w.key, value);
      } else out[w.key] = Number.isNaN(value) ? NaN : (w.test === 'above' ? value > w.level : value < w.level) ? 1 : 0;
    }
    if (withReading) out.reading = readingValue(indicator.getSignal!().state as Reading);
    return out;
  };
}

/** The indicator a descriptor describes, ready to run. The descriptor is one that has passed its checks. */
export function defineIndicator(d: IndicatorDescriptor): IndicatorDef {
  const sample = instantiate(d);
  const outputs: OutputDef[] = d.outputs.map(o => ({
    key: o.key,
    label: o.label,
    style: o.style,
    kind: o.kind ?? 'number',
    ...(o.pane ? {pane: o.pane} : {}),
    ...(o.ahead !== undefined ? {ahead: o.ahead} : {}),
    ...(o.behind !== undefined ? {behind: o.behind} : {}),
    ...(o.hidden ? {hidden: true as const} : {}),
    ...(o.lookAhead ? {lookAhead: o.lookAhead} : {}),
  }));
  const withReading = typeof sample.getSignal === 'function';
  if (withReading) outputs.push({key: 'reading', label: 'Reading', kind: 'reading'});
  const input = sample.inputShape;
  return {
    id: d.id,
    name: d.name,
    group: d.group,
    pane: d.pane,
    description: d.description,
    params: d.params,
    outputs,
    input,
    descriptor: d,
    create: (params, zone) => {
      const indicator = instantiate(d, params, zone);
      const read = reader(d, withReading, params);
      const pick = input === 'price' ? (b: BarInput) => b.close : input === 'volume' ? (b: BarInput) => b.volume : (b: BarInput) => b;
      return bar => read(indicator, indicator.add(pick(bar)));
    },
    createSeries: params => {
      if (input !== 'price' && input !== 'volume') {
        throw new Error(`${d.name} reads ${input.replace(/-/g, ', ')}, so its input must be bars (an instrument or a timeframe), not a single series`);
      }
      const indicator = instantiate(d, params);
      const read = reader(d, withReading, params);
      return value => read(indicator, indicator.add(value));
    },
  };
}

let catalogue: IndicatorDef[] | undefined;

/**
 * Every indicator, from the descriptor files, in file name order. The folder is read the first
 * time this is called and not as this module loads, so a damaged file is a fault the caller can
 * catch and report. Read as the module loaded, it stopped the program before it had run a line.
 */
export function indicators(): IndicatorDef[] {
  return (catalogue ??= loadDescriptors(INDICATOR_DIR).map(defineIndicator));
}

const normal = (id: string) => id.toLowerCase().replace(/_/g, '-');

/** Finds an indicator by id. Underscores and upper case are accepted, as written in expressions. */
export function findIndicator(id: string): IndicatorDef {
  const def = indicators().find(d => d.id === normal(id));
  if (!def) throw new Error(`unknown indicator: ${id}`);
  return def;
}

export function hasIndicator(id: string): boolean {
  return indicators().some(d => d.id === normal(id));
}

export function defaultParams(def: IndicatorDef): Record<string, ParamValue> {
  return Object.fromEntries(def.params.map(p => [p.key, p.default]));
}
