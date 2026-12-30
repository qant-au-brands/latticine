import {readdirSync, readFileSync} from 'node:fs';
import {Ajv2020} from 'ajv/dist/2020.js';
import {describe, expect, it} from 'vitest';
import {exchangeFaults, instrumentFaults} from '@latticine/core';
import {checkDescriptor} from '@latticine/ta';
import {profileFaults} from '../src/index.ts';

/**
 * Each kind of settings file has two sets of rules: its JSON schema, which an editor reads, and
 * a validator written by hand, which the app runs. These tests put the same documents through
 * both. A document the schema refuses must be refused by the validator too. The validator may
 * refuse more, but only for the rules listed in VALIDATOR_ONLY, which a schema cannot state.
 */
const repo = new URL('../../../', import.meta.url);
const read = (rel: string): unknown => JSON.parse(readFileSync(new URL(rel, repo), 'utf8'));
const folder = (rel: string): string[] =>
  readdirSync(new URL(rel, repo))
    .filter(n => n.endsWith('.json'))
    .sort()
    .map(n => `${rel}/${n}`);

const ajv = new Ajv2020({allErrors: true, strict: true});

interface Kind {
  name: string;
  files: string[];
  bySchema: (doc: unknown) => boolean;
  faults: (doc: unknown) => string[];
}

const kind = (name: string, schema: string, files: string[], faults: (doc: unknown) => string[]): Kind => {
  const validate = ajv.compile(read(schema) as object);
  return {name, files, bySchema: doc => validate(doc) as boolean, faults};
};

const KINDS: Kind[] = [
  kind('exchange', 'schemas/exchange.schema.json', folder('exchanges'), x => exchangeFaults(x)),
  kind('instrument', 'schemas/instrument.schema.json', folder('instruments'), x => instrumentFaults(x)),
  kind('indicator', 'schemas/indicator.schema.json', folder('packages/ta/indicators'), x => checkDescriptor(x)),
  kind('profile', 'schemas/profile.schema.json', folder('profiles'), x => profileFaults(x)),
];

/** What the validators check and a schema cannot say. A fault that matches one of these may stand alone. */
const VALIDATOR_ONLY: [RegExp, string][] = [
  [/is not a time zone this system knows/, 'the time zone is one the system has'],
  [/is not a date$|must be "MM-DD"( or "YYYY-MM-DD")?$/, 'the day exists in its month (30 February does not)'],
  [/must be a regular expression|is not a regular expression/, 'a symbol pattern compiles'],
  [/must be between min and max/, "a parameter's default lies in its range"],
  [/an integer parameter needs whole numbers/, "an integer parameter's default, min and max are whole"],
  [/must be one of the options/, "a choice parameter's default is one of its options"],
  [/is not a date and time that exists$/, "a time parameter's default is a day and a time that exist"],
  [/is used twice/, 'keys are not repeated'],
  [/names no parameter/, 'a "$key" in construct names a parameter'],
  [/names no numeric parameter/, 'a rule names numeric parameters, and so does a level at a setting'],
  [/names no whole-number parameter/, 'a line is drawn ahead of its bar or behind it by a whole-number parameter'],
  [/are for an indicator with a pane of its own/, 'levels are drawn only in a pane of the indicator\'s own'],
  [/names no output/, 'a fill names outputs of the indicator, and so does an output worked from another'],
  [/is not a line/, 'a fill lies between lines, not marks'],
  [/is not drawn$/, 'a fill lies between lines that are drawn'],
  [/is itself worked from another output/, 'an output is worked from one the class gives'],
  [/is not a number$|is not true or false$/, 'above and below read a number, and a fall reads a true or false output'],
  [/are not drawn in the same pane/, 'a fill lies between lines of one pane'],
  [/the defaults break this rule/, 'the defaults keep every rule'],
  [/is not an indicator class/, 'a class name is an indicator class, and so is each option of a choice that picks one'],
  [/must be a class name or a choice parameter/, 'a "$class" that names a parameter names a choice'],
  [/must say which field each reads/, 'an indicator with several outputs read from its class names a field for each'],
  [/already has a pane of its own/, 'an output asks for a pane of its own only in an indicator over the price'],
  [/is already drawn over the price/, 'an output asks to be drawn over the price only in an indicator with a pane of its own'],
  [/the first output is read when no field is named/, 'the first output is drawn where the indicator is'],
];

type Json = null | boolean | number | string | Json[] | {[key: string]: Json};
type Path = (string | number)[];

const clone = (doc: Json): Json => JSON.parse(JSON.stringify(doc)) as Json;

function nodes(doc: Json, path: Path = [], out: {path: Path; value: Json}[] = []): {path: Path; value: Json}[] {
  out.push({path, value: doc});
  if (Array.isArray(doc)) doc.forEach((v, i) => nodes(v, [...path, i], out));
  else if (doc && typeof doc === 'object') for (const [k, v] of Object.entries(doc)) nodes(v, [...path, k], out);
  return out;
}

/** A copy of `doc` with the node at `path` replaced (or removed, when `value` is undefined). */
function changed(doc: Json, path: Path, value: Json | undefined): Json {
  if (path.length === 0) return value as Json;
  const copy = clone(doc);
  let at = copy as Record<string | number, Json>;
  for (const step of path.slice(0, -1)) at = at[step] as Record<string | number, Json>;
  const last = path.at(-1)!;
  if (value !== undefined) at[last] = value;
  else if (Array.isArray(at)) at.splice(last as number, 1);
  else delete at[last];
  return copy;
}

/** Every way a sound document is spoiled here: each is one change at one place. */
function* spoiled(doc: Json): Generator<{what: string; doc: Json}> {
  for (const {path, value} of nodes(doc)) {
    const where = path.join('.') || '(the document)';
    const swap = (what: string, to: Json | undefined) => ({what: `${where}: ${what}`, doc: changed(doc, path, to)});
    if (path.length > 0) yield swap('removed', undefined);
    if (Array.isArray(value)) {
      yield swap('made empty', []);
      yield swap('made a word', 'x');
      if (value.length > 0) yield swap('its first item repeated', [value[0]!, ...value]);
      yield swap('given a number as an item', [...value, 5]);
      yield swap('given null as an item', [...value, null]);
    } else if (value && typeof value === 'object') {
      yield swap('given an unknown field', {...value, zz: 1});
      yield swap('made a list', []);
    } else if (typeof value === 'string') {
      yield swap('made a number', 5);
      yield swap('made empty', '');
      yield swap('made a word', 'not one of them');
      if (/^\d\d:\d\d$/.test(value)) for (const clock of ['12:75', '24:00', '9:30', '12:5']) yield swap(`set to ${clock}`, clock);
      if (/^(\d{4}-)?\d\d-\d\d$/.test(value)) for (const date of ['13-45', '02-30', '00-10', '2026-02-29', '2-3']) yield swap(`set to ${date}`, date);
    } else if (typeof value === 'number') {
      yield swap('made a word', 'x');
      yield swap('made negative', -1);
      yield swap('made zero', 0);
      yield swap('made a fraction', value + 0.5);
      yield swap('made very large', 1e9);
    } else if (typeof value === 'boolean') {
      yield swap('made a word', 'x');
    }
  }
}

describe.each(KINDS)('the $name schema and its validator', ({files, bySchema, faults}) => {
  it('both take every file that ships', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const doc = read(file);
      expect(bySchema(doc), `${file} against its schema`).toBe(true);
      expect(faults(doc), `${file} against its validator`).toEqual([]);
    }
  });

  it('agree on every spoiled copy of those files, apart from the rules only a validator can check', () => {
    const laxValidator: string[] = [];
    const unexplained: string[] = [];
    let tried = 0;
    for (const file of files) {
      for (const {what, doc} of spoiled(read(file) as Json)) {
        tried++;
        const schemaTakesIt = bySchema(doc);
        const found = faults(doc);
        if (!schemaTakesIt && found.length === 0) laxValidator.push(`${file} ${what}`);
        if (schemaTakesIt) {
          for (const fault of found) if (!VALIDATOR_ONLY.some(([rule]) => rule.test(fault))) unexplained.push(`${file} ${what} -> ${fault}`);
        }
      }
    }
    expect(tried).toBeGreaterThan(50);
    // The schema refuses these and the validator takes them: the app would save what an editor marks as wrong.
    expect(laxValidator.slice(0, 40)).toEqual([]);
    // The validator refuses these, the schema takes them, and no listed rule explains why.
    expect(unexplained.slice(0, 40)).toEqual([]);
  });
});

describe('each rule only a validator can check', () => {
  const [exchange, , indicator, profile] = KINDS as [Kind, Kind, Kind, Kind];
  const fx = read('exchanges/fx-new-york.json') as Record<string, Json>;
  type Descriptor = {params: Record<string, Json>[]; outputs: Record<string, Json>[]; construct: Json[]} & Record<string, Json>;
  const rsi = read('packages/ta/indicators/rsi.json') as Descriptor;
  const macd = read('packages/ta/indicators/macd.json') as Descriptor;
  const abands = read('packages/ta/indicators/abands.json') as Descriptor;
  const ao = read('packages/ta/indicators/ao.json') as Descriptor;
  const squeeze = read('packages/ta/indicators/squeeze.json') as Descriptor;
  const linreg = read('packages/ta/indicators/linreg.json') as Descriptor;
  // Three lines over the price with no shading between them, which a line in a pane apart would break as well.
  const alligator = read('packages/ta/indicators/alligator.json') as Descriptor;
  const plain = read('profiles/default.json') as {costs: Record<string, Json>[]} & Record<string, Json>;
  const choice = abands.params.findIndex(p => p.type === 'choice');
  const firstParam = (d: Descriptor, change: Record<string, Json>) => ({...d, params: [{...d.params[0]!, ...change}, ...d.params.slice(1)]});

  // One document for each entry of VALIDATOR_ONLY, in the same order: the schema takes it, the validator refuses it for that rule alone.
  const cases: [Kind, Json][] = [
    [exchange, {...fx, timezone: 'Mars/Olympus'}],
    [exchange, {...fx, holidays: ['02-30']}],
    [exchange, {...fx, symbols: ['(']}],
    [indicator, firstParam(rsi, {default: 5000})],
    [indicator, firstParam(rsi, {default: 14.5})],
    [indicator, {...abands, params: abands.params.map((p, i) => (i === choice ? {...p, default: 'not an option'} : p))}],
    [indicator, {...rsi, params: [...rsi.params, {key: 'from', label: 'From', type: 'time', default: '2026-02-30 09:30'}]}],
    [indicator, {...macd, params: [...macd.params, macd.params[0]!]}],
    [indicator, {...rsi, construct: ['$nope']}],
    [indicator, {...ao, rules: [{less: ['short', 'smoothing']}]}],
    [indicator, {...abands, outputs: abands.outputs.map((o, i) => (i === 0 ? {...o, ahead: '$width'} : o))}],
    [indicator, {...abands, levels: [{value: 1}]}],
    [indicator, {...abands, fills: [{between: ['upper', 'nope']}]}],
    [indicator, {...squeeze, fills: [{between: ['momentum', 'isSqueezed']}]}],
    [indicator, {...abands, outputs: abands.outputs.map((o, i) => (i === 0 ? {...o, hidden: true} : o))}],
    [indicator, {...squeeze, outputs: [...squeeze.outputs.slice(0, 2), {key: 'ended', label: 'Ended', kind: 'bool', when: {falls: 'ended'}}]}],
    [indicator, {...squeeze, outputs: [...squeeze.outputs.slice(0, 2), {key: 'ended', label: 'Ended', kind: 'bool', when: {falls: 'momentum'}}]}],
    [indicator, {...linreg, fills: [{between: ['prediction', 'slope']}]}],
    [indicator, {...ao, rules: [{less: ['long', 'short']}]}],
    [indicator, {...rsi, class: 'Nope'}],
    [indicator, {...abands, construct: abands.construct.map(v => (typeof v === 'object' ? {$class: '$period'} : v))}],
    [indicator, {...macd, outputs: [{key: macd.outputs[0]!.key!, label: macd.outputs[0]!.label!}, ...macd.outputs.slice(1)]}],
    [indicator, {...macd, outputs: macd.outputs.map((o, i) => (i === 1 ? {...o, pane: 'separate'} : o))}],
    [indicator, {...alligator, outputs: alligator.outputs.map((o, i) => (i === 1 ? {...o, pane: 'price'} : o))}],
    [indicator, {...alligator, outputs: alligator.outputs.map((o, i) => (i === 0 ? {...o, pane: 'separate'} : o))}],
  ];

  it('has a document that shows it', () => {
    expect(choice).toBeGreaterThanOrEqual(0);
    expect(cases).toHaveLength(VALIDATOR_ONLY.length);
    cases.forEach(([{name, bySchema, faults}, doc], i) => {
      const [rule, meaning] = VALIDATOR_ONLY[i]!;
      expect(bySchema(doc), `${name}: the schema takes the document for "${meaning}"`).toBe(true);
      const found = faults(doc);
      expect(found, `${name}: one fault for "${meaning}"`).toHaveLength(1);
      expect(found[0]).toMatch(rule);
    });
    // The same pattern rule, in a profile.
    const badPattern = {...plain, costs: [{...plain.costs[0]!, symbols: '('}, ...plain.costs.slice(1)]};
    expect(profile.bySchema(badPattern)).toBe(true);
    expect(profile.faults(badPattern)).toEqual(['profile.costs[0].symbols: ( is not a regular expression']);
  });
});

describe('the cases the review found', () => {
  const [exchange, , indicator] = KINDS as [Kind, Kind, Kind, Kind];
  const fx = read('exchanges/fx-new-york.json') as Record<string, Json>;
  const rsi = read('packages/ta/indicators/rsi.json') as {params: Record<string, Json>[]; outputs: Record<string, Json>[]} & Record<string, Json>;

  it.each(['12:75', '24:00', '9:30'])('a day start of %s is refused by both', clock => {
    const doc = {...fx, dayStart: clock};
    expect(exchange.bySchema(doc)).toBe(false);
    expect(exchange.faults(doc)).toHaveLength(1);
  });

  it('a holiday in month 13 is refused by both, and 30 February by the validator', () => {
    expect(exchange.bySchema({...fx, holidays: ['13-45']})).toBe(false);
    expect(exchange.faults({...fx, holidays: ['13-45']})).toHaveLength(1);
    expect(exchange.bySchema({...fx, holidays: ['02-30']})).toBe(true);
    expect(exchange.faults({...fx, holidays: ['02-30']})).toEqual(['exchange.holidays[0]: 02-30 is not a date']);
  });

  it('an unknown field inside a parameter or an output is refused by both', () => {
    const inParam = {...rsi, params: [{...rsi.params[0]!, colour: 'red'}, ...rsi.params.slice(1)]};
    const inOutput = {...rsi, outputs: [{...rsi.outputs[0]!, colour: 'red'}, ...rsi.outputs.slice(1)]};
    for (const doc of [inParam, inOutput]) {
      expect(indicator.bySchema(doc)).toBe(false);
      expect(indicator.faults(doc).join('\n')).toContain('colour: is not a known field');
    }
  });

  it('an output worked from another is refused by both unless it is true or false, reads no field and says how', () => {
    const chop = read('packages/ta/indicators/chop.json') as {outputs: Record<string, Json>[]} & Record<string, Json>;
    const second = (change: (o: Record<string, Json>) => Record<string, Json>) => ({...chop, outputs: chop.outputs.map((o, i) => (i === 1 ? change(o) : o))});
    expect(chop.outputs[1]).toEqual({key: 'choppy', label: 'Choppy', kind: 'bool', when: {above: ['value', '$choppy']}});
    const spoiled: Json[] = [
      second(({kind: _kind, ...rest}) => rest),
      second(o => ({...o, kind: 'number'})),
      second(o => ({...o, from: 'value'})),
      second(o => ({...o, when: {above: ['value', 61.8]}})),
      second(o => ({...o, when: {above: ['value', 'choppy']}})),
      second(o => ({...o, when: {above: ['value', '$choppy', '$trending']}})),
      second(o => ({...o, when: {rises: 'value'}})),
      second(o => ({...o, when: {falls: 5}})),
      second(o => ({...o, when: {above: ['value', '$choppy'], below: ['value', '$trending']}})),
    ];
    for (const doc of spoiled) {
      expect(indicator.bySchema(doc), JSON.stringify((doc as typeof chop).outputs[1])).toBe(false);
      expect(indicator.faults(doc), JSON.stringify((doc as typeof chop).outputs[1])).toHaveLength(1);
    }
  });

  it('a fill in two tones is refused by both unless its tones are up and down, one each', () => {
    const macd = read('packages/ta/indicators/macd.json') as Record<string, Json>;
    const toned = (tones: Json): Json => ({...macd, fills: [{between: ['macd', 'signal'], tones}]});
    for (const tones of [['up', 'down'], ['down', 'up']]) {
      expect(indicator.bySchema(toned(tones)), JSON.stringify(tones)).toBe(true);
      expect(indicator.faults(toned(tones)), JSON.stringify(tones)).toEqual([]);
    }
    for (const tones of [['up', 'up'], ['up'], ['up', 'down', 'up'], ['up', 'red'], 'up', true, null, []] as Json[]) {
      expect(indicator.bySchema(toned(tones)), JSON.stringify(tones)).toBe(false);
      expect(indicator.faults(toned(tones)), JSON.stringify(tones)).toHaveLength(1);
    }
  });

  it('an output kept off the chart is refused by both unless it says true, and is not also drawn ahead of its bar or behind it', () => {
    type Doc = {outputs: Record<string, Json>[]} & Record<string, Json>;
    const bands = read('packages/ta/indicators/abands.json') as Doc;
    const middle = (change: Record<string, Json>): Doc => ({...bands, outputs: bands.outputs.map((o, i) => (i === 1 ? {...o, ...change} : o))});
    expect(indicator.bySchema(middle({hidden: true}))).toBe(true);
    expect(indicator.faults(middle({hidden: true}))).toEqual([]);
    const spoiled: Record<string, Json>[] = [{hidden: false}, {hidden: 'yes'}, {hidden: 1}, {hidden: null}, {hidden: true, ahead: 26}, {hidden: true, behind: '$period'}];
    for (const change of spoiled) {
      expect(indicator.bySchema(middle(change)), JSON.stringify(change)).toBe(false);
      expect(indicator.faults(middle(change)), JSON.stringify(change)).toHaveLength(1);
    }
  });

  it('a parameter that is a date and time is refused by both unless its default is one, written to the minute, and it has no other field', () => {
    type Doc = {params: Record<string, Json>[]} & Record<string, Json>;
    const rsi = read('packages/ta/indicators/rsi.json') as Doc;
    const from: Record<string, Json> = {key: 'from', label: 'From', type: 'time', default: '2026-10-01 09:30'};
    const withTime = (change: Record<string, Json> = {}): Doc => ({...rsi, params: [...rsi.params, {...from, ...change}]});
    expect(indicator.bySchema(withTime())).toBe(true);
    expect(indicator.faults(withTime())).toEqual([]);
    const spoiled: Record<string, Json>[] = [
      {default: '2026-10-01'},
      {default: '2026-10-01T09:30'},
      {default: '2026-10-01 09:30:00'},
      {default: '0026-10-01 09:30'},
      {default: 20261001},
      {default: null},
      {min: 0},
      {max: 1},
      {step: 1},
      {options: ['2026-10-01 09:30']},
    ];
    for (const change of spoiled) {
      expect(indicator.bySchema(withTime(change)), JSON.stringify(change)).toBe(false);
      expect(indicator.faults(withTime(change)), JSON.stringify(change)).toHaveLength(1);
    }
  });

  it('a line drawn ahead of its bar or behind it is refused by both unless it says by how many bars, one way, and is a line', () => {
    type Doc = {outputs: Record<string, Json>[]} & Record<string, Json>;
    const bands = read('packages/ta/indicators/abands.json') as Doc;
    const squeeze = read('packages/ta/indicators/squeeze.json') as Doc;
    const shifted = (shift: Record<string, Json>, of = bands, at = 0): Doc => ({...of, outputs: of.outputs.map((o, i) => (i === at ? {...o, ...shift} : o))});
    for (const taken of [shifted({ahead: 26}), shifted({behind: '$period'}), shifted({ahead: 1000}), shifted({behind: 1})]) {
      expect(indicator.bySchema(taken), JSON.stringify(taken.outputs[0])).toBe(true);
      expect(indicator.faults(taken), JSON.stringify(taken.outputs[0])).toEqual([]);
    }
    const spoiled: Doc[] = [
      shifted({ahead: 0}),
      shifted({ahead: 1.5}),
      shifted({ahead: 1001}),
      shifted({behind: -1}),
      shifted({ahead: 'period'}),
      shifted({ahead: null}),
      shifted({ahead: 26, behind: 26}),
      shifted({ahead: 26}, squeeze, 1),
      shifted({behind: 26}, squeeze, 1),
    ];
    for (const doc of spoiled) {
      expect(indicator.bySchema(doc), JSON.stringify(doc.outputs.slice(0, 2))).toBe(false);
      expect(indicator.faults(doc), JSON.stringify(doc.outputs.slice(0, 2))).toHaveLength(1);
    }
  });

  it.each(KINDS)('a $schema that is not text is refused by both, for a $name', ({files, bySchema, faults}) => {
    const doc = {...(read(files[0]!) as Record<string, Json>), $schema: 5};
    expect(bySchema(doc)).toBe(false);
    expect(faults(doc).join('\n')).toContain('$schema: must be text');
  });
});
