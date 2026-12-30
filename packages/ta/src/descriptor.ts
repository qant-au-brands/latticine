import {readdirSync, readFileSync} from 'node:fs';
import {instantOnClock} from '@latticine/core';
import * as library from 'trading-signals';
import * as own from './own/index.ts';

/**
 * An indicator as data: one JSON file in `packages/ta/indicators/`, checked against
 * `schemas/indicator.schema.json`. The file names a class from the vendored library or from
 * `src/own/`, says how to build it from its parameters, and which outputs to read. Adding a
 * library indicator, or a parameter to one, is a new or changed file, not a code change.
 */
export interface IndicatorDescriptor {
  /** Lower case words joined by hyphens. In an expression it is written with underscores, in any case: `session_vwap`, `RSI`. */
  id: string;
  name: string;
  group: IndicatorGroup;
  /** The class to build, from the vendored library or our own indicators. */
  class: string;
  /** 'price' draws over the bars; 'separate' gets a pane of its own under them. */
  pane: 'price' | 'separate';
  description?: string;
  params: ParamDescriptor[];
  /** The orders two numeric parameters must keep (see {@link RuleDescriptor}). */
  rules?: RuleDescriptor[];
  /** The constructor's arguments, in order (see {@link ConstructValue}). */
  construct: ConstructValue[];
  outputs: OutputDescriptor[];
  /** The lines drawn across its pane (see {@link LevelDescriptor}). Only for an indicator with a pane of its own. */
  levels?: LevelDescriptor[];
  /** The shading between two of its lines (see {@link FillDescriptor}). */
  fills?: FillDescriptor[];
}

export const INDICATOR_GROUPS = ['trend', 'momentum', 'volatility', 'volume', 'price-action', 'statistics', 'session'] as const;
export type IndicatorGroup = (typeof INDICATOR_GROUPS)[number];

export type ParamDescriptor =
  | {key: string; label: string; type: 'integer' | 'number'; default: number; min: number; max: number; step?: number}
  | {key: string; label: string; type: 'choice'; default: string; options: string[]}
  | {key: string; label: string; type: 'time'; default: string};

/**
 * What a setting is given as. A date and time is its text, written to the minute as
 * `2026-01-31 09:30` and read on the clock of the chart's exchange, or the instant it stands for
 * in UTC seconds. The class is handed the instant (see {@link instantiate}).
 */
export type ParamValue = number | string;

/**
 * An order two numeric parameters must keep, which their ranges cannot say: `less` for the first
 * below the second (a short period and a long one), `atMost` for the first no higher than the
 * second (an oversold level and an overbought one). The defaults must keep it, and settings that
 * break it are refused in a sentence that names both (see {@link brokenRule}).
 */
export type RuleDescriptor = {less: [string, string]} | {atMost: [string, string]};

/**
 * One constructor argument:
 * - `"$key"`: the value of parameter `key`;
 * - a number, a plain string, true or false: itself;
 * - `{"$class": name}`: the class of that name, where the name is a class or the `"$key"` of a
 *   choice parameter (for arguments such as the smoothing average);
 * - `{"$new": "EMA", "args": [...]}`: a new instance of that class, built from the arguments;
 * - an array or any other object: built item by item, key by key.
 */
export type ConstructValue =
  | string
  | number
  | boolean
  | ConstructValue[]
  | {$class: string}
  | {$new: string; args: ConstructValue[]}
  | {[key: string]: ConstructValue};

export interface OutputDescriptor {
  key: string;
  label: string;
  /** The field of an object result to read; left out when the result is a single number. */
  from?: string;
  /** For a true or false output that is not read from the class but worked from another output (see {@link WhenDescriptor}). */
  when?: WhenDescriptor;
  style?: 'line' | 'histogram';
  /** 'bool' for a true/false field; 'signal' for a position, 1 long, -1 short, 0 flat. Numbers are the default. */
  kind?: 'number' | 'bool' | 'signal';
  /**
   * For a line that is not drawn where the indicator is. 'separate' is for a line of an indicator
   * over the price that is not itself a price, such as the slope of a regression line: it is drawn
   * in a pane of its own, and the price scale is left to the prices. 'price' is the other way, for
   * a line of an indicator with a pane of its own that is a price, such as the average the Elder
   * Ray Index measures from: it is drawn over the bars. Never the first output, which is the one
   * read when no field is named.
   */
  pane?: 'price' | 'separate';
  /**
   * For a line drawn ahead of the bar that holds it: a whole number of bars, or "$key" for the
   * value of a whole-number parameter, so that the line follows the setting. Only where the line
   * is drawn changes. Each value stays at its own bar in what the indicator gives, so nothing
   * reads a later bar, and an expression reads each value where it was worked.
   */
  ahead?: number | string;
  /** The same, for a line drawn behind its bar. An output says one or the other. */
  behind?: number | string;
  /**
   * True for an output that is worked and not drawn: it is in what the indicator gives, so in the
   * frame and in expressions, and a chart leaves it out. For a column that a chart already shows
   * another way, as the cloud under a bar is the two spans drawn ahead of theirs.
   */
  hidden?: true;
  /**
   * 1 when the class gives this output one input late, so it is placed back on the bar before:
   * that bar's value then reads the next bar. Only the perfect equity curve may do this, and a
   * test fails if any other indicator does.
   */
  lookAhead?: 1;
}

/**
 * How a true or false output is worked from another output of the same indicator, one that is
 * read from the class:
 * - `{"above": [output, "$key"]}`: true where that output is above the numeric parameter `key`,
 *   false at it and under it;
 * - `{"below": [output, "$key"]}`: true where it is below the parameter, false at it and over it;
 * - `{"falls": output}`: true on the first bar a true or false output is false after a bar on
 *   which it was true. The first bar that output has a value has none here, since what the bar
 *   before it held is not known.
 * It has no value where the output it reads has none.
 */
export type WhenDescriptor = {above: [string, string]} | {below: [string, string]} | {falls: string};

/**
 * A horizontal line across the indicator's pane, to read its values against: at a number, or at
 * the value of a numeric parameter (`"$key"`), so that the line follows the setting. No level is
 * made up: it is a threshold the class itself reads against, as the file builds it, or a setting
 * that an output of the file is worked against. A test fails on any other but one, which it
 * names: the half on the Hurst exponent, which is what that measure is for a series with no
 * memory, and which nothing is read against.
 */
export interface LevelDescriptor {
  value: number | string;
  /** Written beside the line, before its value. */
  label?: string;
}

/**
 * Shading between two lines of the indicator, as between the bands of a channel. It runs from
 * the first output named down to the second, so the higher one comes first: where the first is
 * under the second, nothing is shaded. Both are numbers, drawn in the same pane.
 *
 * With `tones` it is shaded both ways round, for two lines that cross: in the first tone where
 * the first line is over the second, and in the second tone where it is under. The tones are
 * the chart's own colours for up and down.
 */
export interface FillDescriptor {
  between: [string, string];
  tones?: ['up', 'down'] | ['down', 'up'];
}

/** Every class a descriptor can name: the indicator classes of the library and our own. */
export const CLASSES: Record<string, new (...args: never[]) => unknown> = Object.fromEntries(
  Object.entries({...library, ...own}).filter(([, v]) => typeof v === 'function' && (v as {prototype?: unknown}).prototype instanceof library.TechnicalIndicator),
) as Record<string, new (...args: never[]) => unknown>;

/**
 * The class of that name, or nothing. It is looked up as the list's own entry: every object
 * answers to `toString` and `constructor`, and a file naming one of those must not pass.
 */
function classNamed(name: unknown): (new (...args: never[]) => unknown) | undefined {
  return typeof name === 'string' && Object.hasOwn(CLASSES, name) ? CLASSES[name] : undefined;
}

const ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const KEY = /^[a-zA-Z][a-zA-Z0-9]*$/;
const NUMBER_FIELDS = new Set(['key', 'label', 'type', 'default', 'min', 'max', 'step']);
const CHOICE_FIELDS = new Set(['key', 'label', 'type', 'default', 'options']);
const TIME_FIELDS = new Set(['key', 'label', 'type', 'default']);
const OUTPUT_FIELDS = new Set(['key', 'label', 'from', 'when', 'style', 'kind', 'pane', 'ahead', 'behind', 'hidden', 'lookAhead']);
/** The furthest from its own bar that a file can draw a line. */
const MAX_SHIFT = 1000;
const SETTING = /^\$[a-zA-Z][a-zA-Z0-9]*$/;
const LEVEL_FIELDS = new Set(['value', 'label']);

/** The schema's rules, checked by hand so no validator library is needed. Returns the faults found. */
export function checkDescriptor(d: unknown, where = 'indicator'): string[] {
  const faults: string[] = [];
  const fault = (path: string, message: string) => faults.push(`${where}${path}: ${message}`);
  if (typeof d !== 'object' || d === null || Array.isArray(d)) return [`${where}: not an object`];
  const o = d as Record<string, unknown>;
  const allowed = new Set(['$schema', 'id', 'name', 'group', 'class', 'pane', 'description', 'params', 'rules', 'construct', 'outputs', 'levels', 'fills']);
  for (const k of Object.keys(o)) if (!allowed.has(k)) fault(`.${k}`, 'is not a known field');
  if (o.$schema !== undefined && typeof o.$schema !== 'string') fault('.$schema', 'must be text');
  if (typeof o.id !== 'string' || !ID.test(o.id)) fault('.id', 'must be lower case words joined by hyphens');
  if (typeof o.name !== 'string' || !o.name) fault('.name', 'must be a name');
  if (!INDICATOR_GROUPS.includes(o.group as IndicatorGroup)) fault('.group', `must be one of ${INDICATOR_GROUPS.join(', ')}`);
  if (!classNamed(o.class)) fault('.class', `${String(o.class)} is not an indicator class in the library or our own indicators`);
  if (o.pane !== 'price' && o.pane !== 'separate') fault('.pane', "must be 'price' or 'separate'");
  if (o.description !== undefined && typeof o.description !== 'string') fault('.description', 'must be text');

  const keys = new Set<string>();
  /** The names each choice parameter can take. */
  const choices = new Map<string, string[]>();
  /** The default of each numeric parameter. */
  const numbers = new Map<string, number>();
  /** The parameters that are whole numbers. */
  const whole = new Set<string>();
  if (!Array.isArray(o.params)) fault('.params', 'must be a list');
  else
    o.params.forEach((p: Record<string, unknown>, i) => {
      const at = `.params[${i}]`;
      if (typeof p !== 'object' || p === null || Array.isArray(p)) return fault(at, 'must be an object');
      const fields = p.type === 'choice' ? CHOICE_FIELDS : p.type === 'time' ? TIME_FIELDS : NUMBER_FIELDS;
      for (const k of Object.keys(p)) if (!fields.has(k)) fault(`${at}.${k}`, 'is not a known field');
      if (typeof p.key !== 'string' || !KEY.test(p.key)) fault(`${at}.key`, 'must be a word of letters and digits');
      else if (keys.has(p.key)) fault(`${at}.key`, `${p.key} is used twice`);
      else keys.add(p.key);
      if (typeof p.label !== 'string' || !p.label) fault(`${at}.label`, 'must be a label');
      if (p.type === 'integer' || p.type === 'number') {
        const nums = [p.default, p.min, p.max];
        if (!nums.every(n => typeof n === 'number' && Number.isFinite(n))) fault(at, 'needs numeric default, min and max');
        else if (!((p.min as number) <= (p.default as number) && (p.default as number) <= (p.max as number))) fault(`${at}.default`, 'must be between min and max');
        if (p.type === 'integer' && !nums.every(n => Number.isInteger(n))) fault(at, 'an integer parameter needs whole numbers');
        if (p.step !== undefined && !(typeof p.step === 'number' && p.step > 0)) fault(`${at}.step`, 'must be above 0');
        if (typeof p.key === 'string' && typeof p.default === 'number' && Number.isFinite(p.default)) numbers.set(p.key, p.default);
        if (typeof p.key === 'string' && p.type === 'integer') whole.add(p.key);
      } else if (p.type === 'choice') {
        if (!Array.isArray(p.options) || p.options.length === 0 || !p.options.every(x => typeof x === 'string')) fault(`${at}.options`, 'must be a list of names');
        else if (!p.options.includes(p.default as string)) fault(`${at}.default`, 'must be one of the options');
        if (typeof p.key === 'string' && Array.isArray(p.options)) choices.set(p.key, p.options as string[]);
      } else if (p.type === 'time') {
        if (typeof p.default !== 'string') fault(`${at}.default`, 'must be a date and time written as 2026-01-31 09:30');
        else {
          try {
            // Read on the clock of UTC, which shows every time: a clock that goes forward passes over an hour of its own.
            instantOnClock(p.default, 'UTC');
          } catch (e) {
            fault(`${at}.default`, (e as Error).message);
          }
        }
      } else fault(`${at}.type`, "must be 'integer', 'number', 'choice' or 'time'");
    });

  if (o.rules !== undefined) {
    if (!Array.isArray(o.rules)) fault('.rules', 'must be a list');
    else
      o.rules.forEach((rule: unknown, i) => {
        const at = `.rules[${i}]`;
        const kinds = typeof rule === 'object' && rule !== null && !Array.isArray(rule) ? Object.keys(rule) : [];
        const kind = kinds[0];
        if (kinds.length !== 1 || (kind !== 'less' && kind !== 'atMost')) return fault(at, 'must be {"less": [a, b]} or {"atMost": [a, b]}');
        const pair = (rule as Record<string, unknown>)[kind];
        if (!Array.isArray(pair) || pair.length !== 2) return fault(`${at}.${kind}`, 'must name two settings');
        const [below, above] = pair as [unknown, unknown];
        const unknown = pair.filter(k => typeof k !== 'string' || !numbers.has(k));
        for (const k of unknown) fault(`${at}.${kind}`, `${String(k)} names no numeric parameter`);
        if (unknown.length) return;
        if (below === above) return fault(`${at}.${kind}`, 'must name two different settings');
        const [a, b] = [numbers.get(below as string)!, numbers.get(above as string)!];
        if (!(kind === 'less' ? a < b : a <= b)) fault(at, `the defaults break this rule: ${String(below)} (${a}) must be ${kind === 'less' ? 'below' : 'at most'} ${String(above)} (${b})`);
      });
  }

  if (o.levels !== undefined) {
    if (!Array.isArray(o.levels)) fault('.levels', 'must be a list');
    else {
      if (o.pane !== 'separate') fault('.levels', 'are for an indicator with a pane of its own');
      o.levels.forEach((level: unknown, i) => {
        const at = `.levels[${i}]`;
        if (typeof level !== 'object' || level === null || Array.isArray(level)) return fault(at, 'must be an object');
        const l = level as Record<string, unknown>;
        for (const k of Object.keys(l)) if (!LEVEL_FIELDS.has(k)) fault(`${at}.${k}`, 'is not a known field');
        if (typeof l.value === 'string' && l.value.startsWith('$')) {
          if (!numbers.has(l.value.slice(1))) fault(`${at}.value`, `${l.value} names no numeric parameter`);
        } else if (typeof l.value !== 'number' || !Number.isFinite(l.value)) fault(`${at}.value`, 'must be a number or a numeric parameter, as "$key"');
        if (l.label !== undefined && (typeof l.label !== 'string' || !l.label)) fault(`${at}.label`, 'must be a label');
      });
    }
  }

  const checkValue = (v: unknown, at: string): void => {
    if (typeof v === 'string') {
      if (v.startsWith('$') && !keys.has(v.slice(1))) fault(at, `${v} names no parameter`);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      // a literal
    } else if (Array.isArray(v)) v.forEach((x, i) => checkValue(x, `${at}[${i}]`));
    else if (v && typeof v === 'object') {
      const obj = v as Record<string, unknown>;
      if ('$class' in obj) {
        for (const k of Object.keys(obj)) if (k !== '$class') fault(`${at}.${k}`, 'is not a known field beside $class');
        checkValue(obj.$class, `${at}.$class`);
        // The class is named outright or picked by a choice parameter, and every name it can take must be one.
        const named = obj.$class;
        const names = typeof named !== 'string' ? undefined : named.startsWith('$') ? choices.get(named.slice(1)) : [named];
        if (names) for (const n of names) if (!classNamed(n)) fault(`${at}.$class`, `${String(n)} is not an indicator class`);
        if (!names && (typeof named !== 'string' || keys.has(named.slice(1)))) fault(`${at}.$class`, 'must be a class name or a choice parameter');
      } else if ('$new' in obj) {
        for (const k of Object.keys(obj)) if (k !== '$new' && k !== 'args') fault(`${at}.${k}`, 'is not a known field beside $new and args');
        if (!classNamed(obj.$new)) fault(`${at}.$new`, `${String(obj.$new)} is not an indicator class`);
        if (!Array.isArray(obj.args)) fault(`${at}.args`, 'must be a list');
        else obj.args.forEach((x, i) => checkValue(x, `${at}.args[${i}]`));
      } else for (const [k, x] of Object.entries(obj)) checkValue(x, `${at}.${k}`);
    } else fault(at, 'is not a value a constructor can take');
  };
  if (!Array.isArray(o.construct)) fault('.construct', 'must be a list');
  else o.construct.forEach((v, i) => checkValue(v, `.construct[${i}]`));

  const outKeys = new Set<string>();
  /** Each output by its key: whether it is a number or true or false, whether it has a pane apart from the indicator's, and whether it is worked from another. */
  const drawn = new Map<string, {line: boolean; mark: boolean; apart: boolean; worked: boolean; hidden: boolean}>();
  if (!Array.isArray(o.outputs) || o.outputs.length === 0) fault('.outputs', 'must list at least one output');
  else
    o.outputs.forEach((out: Record<string, unknown>, i) => {
      const at = `.outputs[${i}]`;
      if (typeof out !== 'object' || out === null || Array.isArray(out)) return fault(at, 'must be an object');
      for (const k of Object.keys(out)) if (!OUTPUT_FIELDS.has(k)) fault(`${at}.${k}`, 'is not a known field');
      if (typeof out.key !== 'string' || !KEY.test(out.key)) fault(`${at}.key`, 'must be a word of letters and digits');
      else if (out.key === 'reading') fault(`${at}.key`, "'reading' is added by itself for indicators that give one");
      else if (outKeys.has(out.key)) fault(`${at}.key`, `${out.key} is used twice`);
      else {
        outKeys.add(out.key);
        drawn.set(out.key, {
          line: out.kind === undefined || out.kind === 'number',
          mark: out.kind === 'bool',
          apart: out.pane !== undefined,
          worked: out.when !== undefined,
          hidden: out.hidden !== undefined,
        });
      }
      if (typeof out.label !== 'string' || !out.label) fault(`${at}.label`, 'must be a label');
      if (out.from !== undefined && typeof out.from !== 'string') fault(`${at}.from`, 'must be a field name');
      if (out.style !== undefined && out.style !== 'line' && out.style !== 'histogram') fault(`${at}.style`, "must be 'line' or 'histogram'");
      if (out.kind !== undefined && out.kind !== 'number' && out.kind !== 'bool' && out.kind !== 'signal') fault(`${at}.kind`, "must be 'number', 'bool' or 'signal'");
      if (out.lookAhead !== undefined && out.lookAhead !== 1) fault(`${at}.lookAhead`, 'can only be 1');
      if (out.pane !== undefined) {
        if (out.pane !== 'price' && out.pane !== 'separate') fault(`${at}.pane`, "must be 'price' or 'separate'");
        else if (out.pane === o.pane) fault(`${at}.pane`, out.pane === 'price' ? 'the indicator is already drawn over the price' : 'the indicator already has a pane of its own');
        else if (i === 0) fault(`${at}.pane`, 'the first output is read when no field is named, and is drawn where the indicator is');
      }
      if (out.hidden !== undefined && out.hidden !== true) fault(`${at}.hidden`, 'must be true where it is given');
      for (const way of ['ahead', 'behind'] as const) {
        const by = out[way];
        if (by === undefined) continue;
        if (out.hidden === true) fault(`${at}.${way}`, 'an output kept off the chart is not drawn ahead of its bar or behind it');
        else if (way === 'behind' && out.ahead !== undefined) fault(`${at}.behind`, 'an output is drawn ahead of its bar or behind it, not both');
        else if (out.kind !== undefined && out.kind !== 'number') fault(`${at}.${way}`, 'only a line is drawn ahead of its bar or behind it');
        else if (typeof by === 'string' && SETTING.test(by)) {
          if (!whole.has(by.slice(1))) fault(`${at}.${way}`, `${by} names no whole-number parameter`);
        } else if (!(typeof by === 'number' && Number.isInteger(by) && by >= 1 && by <= MAX_SHIFT)) {
          fault(`${at}.${way}`, `must be a whole number of bars from 1 to ${MAX_SHIFT}, or the "$key" of a whole-number parameter`);
        }
      }
    });
  // An output worked from another reads no field, so it is not counted among those that must name one.
  const isWorked = (x: Record<string, unknown> | null) => typeof x === 'object' && x !== null && x.when !== undefined;
  const fromClass: (Record<string, unknown> | null)[] = Array.isArray(o.outputs) ? o.outputs.filter(x => !isWorked(x)) : [];
  if (fromClass.length > 1 && fromClass.some(x => typeof x === 'object' && x !== null && x.from === undefined)) {
    fault('.outputs', 'an indicator with several outputs must say which field each reads');
  }
  // How each worked output is worked, checked once every output is known: it may name one that comes after it.
  (Array.isArray(o.outputs) ? o.outputs : []).forEach((out: Record<string, unknown> | null, i) => {
    if (!isWorked(out)) return;
    const at = `.outputs[${i}]`;
    if (out!.kind !== 'bool') fault(`${at}.kind`, "an output worked from another is true or false, so it must be 'bool'");
    if (out!.from !== undefined) fault(`${at}.from`, 'an output worked from another reads no field of the class');
    const when = out!.when;
    const forms = typeof when === 'object' && when !== null && !Array.isArray(when) ? Object.keys(when) : [];
    const form = forms[0];
    if (forms.length !== 1 || (form !== 'above' && form !== 'below' && form !== 'falls')) {
      return fault(`${at}.when`, 'must be {"above": [output, "$key"]}, {"below": [output, "$key"]} or {"falls": output}');
    }
    const here = `${at}.when.${form}`;
    const given = (when as Record<string, unknown>)[form];
    const named = (v: unknown): v is string => typeof v === 'string' && KEY.test(v);
    let source: string;
    if (form === 'falls') {
      if (!named(given)) return fault(here, 'must name an output');
      source = given;
    } else {
      if (!Array.isArray(given) || given.length !== 2 || !named(given[0]) || typeof given[1] !== 'string' || !SETTING.test(given[1])) {
        return fault(here, 'must name an output and a numeric parameter, as "$key"');
      }
      source = given[0];
      if (!numbers.has((given[1] as string).slice(1))) fault(here, `${given[1] as string} names no numeric parameter`);
    }
    const read = drawn.get(source);
    if (!read) fault(here, `${source} names no output`);
    else if (read.worked) fault(here, `${source} is itself worked from another output`);
    else if (form === 'falls' ? !read.mark : !read.line) fault(here, `${source} is not ${form === 'falls' ? 'true or false' : 'a number'}`);
  });

  if (o.fills !== undefined) {
    if (!Array.isArray(o.fills)) fault('.fills', 'must be a list');
    else
      o.fills.forEach((fill: unknown, i) => {
        const at = `.fills[${i}]`;
        if (typeof fill !== 'object' || fill === null || Array.isArray(fill)) return fault(at, 'must be an object');
        const f = fill as Record<string, unknown>;
        for (const k of Object.keys(f)) if (k !== 'between' && k !== 'tones') fault(`${at}.${k}`, 'is not a known field');
        const tones = f.tones;
        if (tones !== undefined && !(Array.isArray(tones) && tones.length === 2 && tones.every(t => t === 'up' || t === 'down') && tones[0] !== tones[1])) {
          fault(`${at}.tones`, 'must be ["up", "down"] or ["down", "up"]');
        }
        const pair = f.between;
        if (!Array.isArray(pair) || pair.length !== 2) return fault(`${at}.between`, 'must name two outputs');
        const unknown = pair.filter(k => typeof k !== 'string' || !drawn.has(k));
        for (const k of unknown) fault(`${at}.between`, `${String(k)} names no output`);
        if (unknown.length) return;
        const [first, second] = pair as [string, string];
        if (first === second) return fault(`${at}.between`, 'must name two different outputs');
        const marks = [first, second].filter(k => !drawn.get(k)!.line);
        for (const k of marks) fault(`${at}.between`, `${k} is not a line`);
        if (marks.length) return;
        const off = [first, second].filter(k => drawn.get(k)!.hidden);
        for (const k of off) fault(`${at}.between`, `${k} is not drawn`);
        if (off.length) return;
        if (drawn.get(first)!.apart !== drawn.get(second)!.apart) fault(`${at}.between`, `${first} and ${second} are not drawn in the same pane`);
      });
  }
  return faults;
}

function build(value: ConstructValue, params: Record<string, ParamValue>): unknown {
  if (typeof value === 'string') return value.startsWith('$') ? params[value.slice(1)] : value;
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(v => build(v, params));
  if ('$class' in value) {
    const name = build(value.$class as ConstructValue, params);
    const cls = classNamed(name);
    if (!cls) throw new Error(`${String(name)} is not an indicator class`);
    return cls;
  }
  if ('$new' in value && Array.isArray(value.args)) {
    const cls = classNamed(value.$new);
    if (!cls) throw new Error(`${String(value.$new)} is not an indicator class`);
    return new cls(...((value.args as ConstructValue[]).map(v => build(v, params)) as never[]));
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, build(v, params)]));
}

/**
 * The sentence for the first rule these settings break, or null when they keep every one. It
 * names the indicator and both settings, with the values given, so it can be shown as it is.
 */
export function brokenRule(d: IndicatorDescriptor, params: Record<string, ParamValue>): string | null {
  for (const rule of d.rules ?? []) {
    const strict = 'less' in rule;
    const [below, above] = strict ? rule.less : rule.atMost;
    const [a, b] = [Number(params[below]), Number(params[above])];
    if (strict ? a < b : a <= b) continue;
    const label = (key: string) => d.params.find(p => p.key === key)!.label.toLowerCase();
    return `${d.name}'s ${label(below)} (${a}) must be ${strict ? 'below' : 'at most'} its ${label(above)} (${b})`;
  }
  return null;
}

/** The library's interface, as far as we use it. */
export interface IndicatorInstance {
  readonly inputShape: string;
  add(input: unknown): unknown;
  getSignal?(): {state: string; hasChanged: boolean};
}

/**
 * A new instance of the descriptor's class, built from the parameters (defaults filled in).
 *
 * A date and time among them is handed to the class as an instant in UTC seconds, which is what
 * the time of a bar is. Its text is read on the clock of `zone`, the time zone of the chart's
 * exchange, and on the clock of UTC where none is given. A number is taken to be the instant.
 */
export function instantiate(d: IndicatorDescriptor, params: Record<string, ParamValue> = {}, zone = 'UTC'): IndicatorInstance {
  const full = {...Object.fromEntries(d.params.map(p => [p.key, p.default])), ...params};
  const broken = brokenRule(d, full);
  if (broken) throw new Error(broken);
  for (const p of d.params) {
    const given = full[p.key];
    if (p.type === 'time' && typeof given === 'string') full[p.key] = instantOnClock(given, zone);
  }
  const cls = classNamed(d.class);
  if (!cls) throw new Error(`${d.class} is not an indicator class`);
  return new cls(...(d.construct.map(v => build(v, full)) as never[])) as IndicatorInstance;
}

/**
 * Reads every descriptor file in a folder, failing on the first that cannot be used. Whatever is
 * wrong with a file, the message starts with its name: the app reads the folder as it starts, so
 * the message is what the person who started it sees.
 */
export function loadDescriptors(dir: string): IndicatorDescriptor[] {
  const out: IndicatorDescriptor[] = [];
  const ids = new Set<string>();
  for (const name of readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    let d: IndicatorDescriptor;
    try {
      d = JSON.parse(readFileSync(`${dir}/${name}`, 'utf8')) as IndicatorDescriptor;
    } catch (error) {
      const why = (error as Error).message;
      throw new Error(error instanceof SyntaxError ? `${name}: is not JSON (${why})` : `${name}: could not be read (${why})`);
    }
    const faults = checkDescriptor(d, name);
    // What is not an object has no id to compare; the check above has said so.
    const id = (d as {id?: unknown} | null)?.id;
    if (typeof id === 'string') {
      if (name !== `${id}.json`) faults.push(`${name}: the file must be named after its id, ${id}.json`);
      if (ids.has(id)) faults.push(`${name}: the id ${id} is used twice`);
    }
    if (faults.length) throw new Error(faults.join('\n'));
    // A class that does not take what the file gives it is found here, not when a chart first asks for it.
    try {
      instantiate(d);
    } catch (error) {
      throw new Error(`${name}: cannot be built with its defaults: ${(error as Error).message}`);
    }
    ids.add(d.id);
    out.push(d);
  }
  return out;
}
