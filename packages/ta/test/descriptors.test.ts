import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import * as library from 'trading-signals';
import {titleCase} from '@latticine/core';
import {brokenRule, checkDescriptor, computeIndicator, defaultParams, indicators, instantiate, loadDescriptors, type ParamValue, type Reading, readingValue} from '../src/index.ts';

/** 600 bars of a seeded random walk, with real highs, lows and volumes. */
function walk() {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const bars = {t: [] as number[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], v: [] as number[], d: [] as number[]};
  let price = 100;
  for (let i = 0; i < 600; i++) {
    const open = price;
    const close = open * (1 + (rand() - 0.5) * 0.02);
    bars.t.push(i * 3600);
    bars.o.push(open);
    bars.c.push(close);
    bars.h.push(Math.max(open, close) * (1 + rand() * 0.005));
    bars.l.push(Math.min(open, close) * (1 - rand() * 0.005));
    bars.v.push(1000 + Math.floor(rand() * 9000));
    bars.d.push(20260101 + Math.floor(i / 24));
    price = close;
  }
  return bars;
}

const bars = walk();
const coverage = JSON.parse(readFileSync(new URL('../library-coverage.json', import.meta.url), 'utf8')) as {skipped: Record<string, string>};

describe('indicator descriptors', () => {
  it('loads every descriptor file', () => {
    expect(indicators().length).toBeGreaterThan(0);
  });

  for (const def of indicators()) {
    it(`${def.id} gives every output it declares, and declares every field its class gives`, () => {
      const out = computeIndicator(def, defaultParams(def), bars);
      for (const o of def.outputs) {
        const values = out[o.key]!.filter(v => v !== null);
        expect(values.length, `${def.id}.${o.key} never has a value`).toBeGreaterThan(0);
        if (o.kind === 'bool') expect(values.every(v => v === 0 || v === 1), `${def.id}.${o.key} is not true/false`).toBe(true);
        if (o.kind === 'reading') expect(values.every(v => v === 0 || v === 1 || v === -1), `${def.id}.${o.key} is not a reading`).toBe(true);
        if (o.kind === 'signal') expect(values.every(v => v === 0 || v === 1 || v === -1), `${def.id}.${o.key} is not a position`).toBe(true);
      }
      // Every number or true/false field of an object result must be an output, so none is lost.
      const indicator = instantiate(def.descriptor);
      let last: unknown = null;
      const pick = def.input === 'price' ? (i: number) => bars.c[i] : def.input === 'volume' ? (i: number) => bars.v[i] : (i: number) => ({open: bars.o[i], high: bars.h[i], low: bars.l[i], close: bars.c[i], volume: bars.v[i], day: bars.d[i]});
      for (let i = 0; i < bars.t.length; i++) {
        const r = indicator.add(pick(i));
        if (r !== null && r !== undefined) last = r;
      }
      if (last !== null && typeof last === 'object') {
        const fields = Object.entries(last).filter(([, v]) => typeof v === 'number' || typeof v === 'boolean').map(([k]) => k);
        const declared = def.descriptor.outputs.map(o => o.from);
        expect(fields.filter(f => !declared.includes(f)), `${def.id} has fields no output reads`).toEqual([]);
      }
    });
  }

  it('has no setting that changes nothing', () => {
    // Each setting is moved to a few other values in its range: its ends, its middle and around
    // its default. One of them must change an output or the reading, or the setting is offered
    // for nothing. A value a rule refuses changes nothing.
    const dead: string[] = [];
    for (const def of indicators()) {
      const defaults = defaultParams(def);
      const base = JSON.stringify(computeIndicator(def, defaults, bars));
      for (const p of def.params) {
        const others =
          p.type === 'choice'
            ? p.options.filter(o => o !== p.default)
            : [p.min, p.max, (p.min + p.max) / 2, p.default * 2, p.default / 2, p.default + (p.step ?? 1), p.default - (p.step ?? 1)]
                .map(v => (p.type === 'integer' ? Math.round(v) : v))
                .filter((v, i, all) => v !== p.default && v >= p.min && v <= p.max && all.indexOf(v) === i);
        const moved = others.some(v => {
          try {
            return JSON.stringify(computeIndicator(def, {...defaults, [p.key]: v}, bars)) !== base;
          } catch {
            return false;
          }
        });
        if (!moved) dead.push(`${def.id}.${p.key}`);
      }
    }
    expect(dead).toEqual([]);
  });

  it('runs every indicator with each setting at its lowest and at its highest', () => {
    // One setting goes to an end of its range and the rest stay at their defaults. Where a rule
    // ties two settings in an order, the other goes to its own end, so every end is one a person
    // can reach. Nothing may throw, and the lowest value of a setting must still give a value.
    const faults: string[] = [];
    let runs = 0;
    for (const def of indicators()) {
      for (const p of def.params) {
        if (p.type === 'choice') continue;
        for (const [end, value] of [
          ['lowest', p.min],
          ['highest', p.max],
        ] as const) {
          const at = `${def.id}.${p.key} at its ${end}, ${value}`;
          const params: Record<string, ParamValue> = {...defaultParams(def), [p.key]: value};
          for (const rule of def.descriptor.rules ?? []) {
            const [below, above] = ('less' in rule ? rule.less : rule.atMost) as [string, string];
            const other = (key: string) => def.params.find(q => q.key === key) as {min: number; max: number};
            if (below === p.key && end === 'highest') params[above] = other(above).max;
            if (above === p.key && end === 'lowest') params[below] = other(below).min;
          }
          const refused = brokenRule(def.descriptor, params);
          if (refused) {
            faults.push(`${at} can never be used: ${refused}`);
            continue;
          }
          runs++;
          try {
            const out = computeIndicator(def, params, bars);
            if (end === 'lowest' && !def.outputs.some(o => o.key !== 'reading' && out[o.key]!.some(v => v !== null))) faults.push(`${at}: never a value`);
          } catch (error) {
            faults.push(`${at}: ${(error as Error).message}`);
          }
        }
      }
    }
    expect(faults).toEqual([]);
    expect(runs).toBeGreaterThan(500);
  });

  it('refuses settings in an order a rule forbids, in a sentence that names both', () => {
    const named = (id: string) => indicators().find(d => d.id === id)!;
    const run = (id: string, change: Record<string, ParamValue>) => () => computeIndicator(named(id), {...defaultParams(named(id)), ...change}, bars);
    expect(run('ao', {short: 40})).toThrow("Awesome Oscillator's short (40) must be below its long (34)");
    expect(run('ao', {short: 34})).toThrow("Awesome Oscillator's short (34) must be below its long (34)");
    expect(run('ao', {short: 33})).not.toThrow();
    expect(run('psar', {step: 0.2})).toThrow("Parabolic SAR's step (0.2) must be below its maximum (0.2)");
    expect(run('mfi', {oversold: 90})).toThrow("Money Flow Index's oversold (90) must be at most its overbought (80)");
    // The two thresholds may meet.
    expect(run('mfi', {oversold: 80})).not.toThrow();
    expect(run('ultimate-oscillator', {long: 13})).toThrow("Ultimate Oscillator's medium (14) must be at most its long (13)");

    // Every rule of every indicator refuses the order it forbids.
    let rules = 0;
    for (const def of indicators()) {
      for (const rule of def.descriptor.rules ?? []) {
        rules++;
        const [below, above] = ('less' in rule ? rule.less : rule.atMost) as [string, string];
        const defaults = defaultParams(def);
        const label = (key: string) => def.params.find(p => p.key === key)!.label.toLowerCase();
        const params = {...defaults, [below]: (defaults[above] as number) + ('less' in rule ? 0 : 1)};
        expect(() => instantiate(def.descriptor, params), `${def.id}: ${JSON.stringify(rule)}`).toThrow(new RegExp(`^${def.name}'s ${label(below)} \\(.+\\) must be (below|at most) its ${label(above)} \\(.+\\)$`));
        expect(brokenRule(def.descriptor, defaults), def.id).toBeNull();
      }
    }
    // Short below long in three oscillators, the three periods of the Ultimate Oscillator, the two
    // accelerations of the Parabolic SAR, and the two thresholds of every indicator that has them.
    expect(indicators().filter(d => d.params.some(p => p.key === 'oversold')).every(d => d.descriptor.rules?.some(r => 'atMost' in r && r.atMost.join() === 'oversold,overbought'))).toBe(true);
    expect(rules).toBe(30);
  });

  it('draws no line of an indicator over the price off the price scale, unless the output says so', () => {
    // The lines of an indicator over the price share its scale. One that is not a price, such as
    // the slope of a regression line, would drag that scale away from the bars.
    const low = Math.min(...bars.l) * 0.8;
    const high = Math.max(...bars.h) * 1.2;
    const off: string[] = [];
    for (const def of indicators()) {
      if (def.pane !== 'price') continue;
      const out = computeIndicator(def, defaultParams(def), bars);
      for (const o of def.outputs) {
        if (o.kind !== 'number' || o.pane === 'separate') continue;
        const values = out[o.key]!.filter((v): v is number => v !== null);
        if (values.filter(v => v >= low && v <= high).length < values.length * 0.99) off.push(`${def.id}.${o.key}`);
      }
    }
    expect(off).toEqual([]);
    expect(indicators().flatMap(d => d.outputs.filter(o => o.pane).map(o => `${d.id}.${o.key} ${o.pane}`))).toEqual(['linreg.slope separate']);
  });

  it('names every indicator, setting and output in Title Case', () => {
    const wrong = indicators().flatMap(d => [d.name, ...d.params.map(p => p.label), ...d.outputs.map(o => o.label), ...(d.descriptor.levels ?? []).flatMap(l => l.label ?? [])].filter(text => titleCase(text) !== text).map(text => `${d.id}: ${text}`));
    expect(wrong).toEqual([]);
    expect(indicators()).toHaveLength(159);
  });

  it('covers every indicator class in the vendored library, or says why not', () => {
    const named = new Set(indicators().map(d => d.descriptor.class));
    const classes = Object.entries(library)
      .filter(([, v]) => typeof v === 'function' && (v as {prototype?: unknown}).prototype instanceof library.TechnicalIndicator)
      .map(([name]) => name)
      .filter(name => !/^(IndicatorSeries|TrendIndicatorSeries|TrendIndicator|ZeroCrossSeries|ThresholdCrossSeries|MovingAverage)$/.test(name));
    const missing = classes.filter(c => !named.has(c) && !(c in coverage.skipped));
    expect(missing, 'library classes with no descriptor: add packages/ta/indicators/<id>.json, or list them in library-coverage.json with the reason').toEqual([]);
    const stale = Object.keys(coverage.skipped).filter(c => !classes.includes(c) || named.has(c));
    expect(stale, 'library-coverage.json lists classes that are gone or now have a descriptor').toEqual([]);
  });

  it('rejects descriptors that break the schema', () => {
    const good = JSON.parse(readFileSync(new URL('../indicators/sma.json', import.meta.url), 'utf8'));
    expect(checkDescriptor(good)).toEqual([]);
    expect(checkDescriptor({...good, id: 'Bad_Id'})).toEqual([expect.stringContaining('.id')]);
    expect(checkDescriptor({...good, class: 'NoSuchClass'})).toEqual([expect.stringContaining('.class')]);
    expect(checkDescriptor({...good, construct: ['$nope']})).toEqual([expect.stringContaining('$nope names no parameter')]);
    expect(checkDescriptor({...good, params: [{...good.params[0], default: 5000}]})).toEqual([expect.stringContaining('between min and max')]);
    expect(checkDescriptor({...good, outputs: [{key: 'reading', label: 'R'}]})).toEqual([expect.stringContaining('added by itself')]);
    expect(checkDescriptor({...good, extra: 1})).toEqual([expect.stringContaining('not a known field')]);
    expect(checkDescriptor({...good, outputs: [{key: 'value', label: 'V', lookAhead: 2}]})).toEqual([expect.stringContaining('can only be 1')]);
    // A rule names two different numeric settings, and the defaults keep it.
    const ao = JSON.parse(readFileSync(new URL('../indicators/ao.json', import.meta.url), 'utf8'));
    const ruled = (rules: unknown) => checkDescriptor({...ao, rules});
    expect(ruled([{less: ['short', 'long']}])).toEqual([]);
    expect(ruled([{atMost: ['short', 'long']}])).toEqual([]);
    expect(ruled({less: ['short', 'long']})).toEqual([expect.stringContaining('.rules: must be a list')]);
    expect(ruled([{above: ['short', 'long']}])).toEqual([expect.stringContaining("must be {\"less\": [a, b]} or {\"atMost\": [a, b]}")]);
    expect(ruled([{less: ['short', 'long'], atMost: ['short', 'long']}])).toEqual([expect.stringContaining('must be {"less"')]);
    expect(ruled([{less: ['short']}])).toEqual([expect.stringContaining('must name two settings')]);
    expect(ruled([{less: ['short', 'nope']}])).toEqual([expect.stringContaining('nope names no numeric parameter')]);
    expect(ruled([{less: ['short', 'smoothing']}])).toEqual([expect.stringContaining('smoothing names no numeric parameter')]);
    expect(ruled([{less: ['short', 'short']}])).toEqual([expect.stringContaining('must name two different settings')]);
    expect(ruled([{less: ['long', 'short']}])).toEqual([expect.stringContaining('the defaults break this rule: long (34) must be below short (5)')]);
    // An output may ask for a pane of its own, and only where that says something.
    const bands = JSON.parse(readFileSync(new URL('../indicators/abands.json', import.meta.url), 'utf8'));
    const macd = JSON.parse(readFileSync(new URL('../indicators/macd.json', import.meta.url), 'utf8'));
    const paned = (d: {outputs: object[]}, at: number, pane: string) => ({...d, outputs: d.outputs.map((o, i) => (i === at ? {...o, pane} : o))});
    expect(checkDescriptor(paned(bands, 1, 'separate'))).toEqual([]);
    expect(checkDescriptor(paned(bands, 1, 'price'))).toEqual([expect.stringContaining("can only be 'separate'")]);
    // The alligator has three lines over the price and no shading between them, which a line in a pane apart would break as well.
    const alligator = JSON.parse(readFileSync(new URL('../indicators/alligator.json', import.meta.url), 'utf8'));
    expect(checkDescriptor(paned(alligator, 0, 'separate'))).toEqual([expect.stringContaining('the first output')]);
    expect(checkDescriptor(paned(macd, 1, 'separate'))).toEqual([expect.stringContaining('already has a pane of its own')]);
    // A level is a number or one of the numeric settings, in a pane of the indicator's own.
    const mfi = JSON.parse(readFileSync(new URL('../indicators/mfi.json', import.meta.url), 'utf8'));
    const levelled = (levels: unknown, d: object = mfi) => checkDescriptor({...d, levels});
    expect(levelled([{value: '$overbought', label: 'Overbought'}, {value: 50}])).toEqual([]);
    expect(levelled({value: 50})).toEqual([expect.stringContaining('.levels: must be a list')]);
    expect(levelled([50])).toEqual([expect.stringContaining('.levels[0]: must be an object')]);
    expect(levelled([{label: 'Middle'}])).toEqual([expect.stringContaining('.levels[0].value: must be a number or a numeric parameter, as "$key"')]);
    expect(levelled([{value: 'fifty'}])).toEqual([expect.stringContaining('.levels[0].value: must be a number or a numeric parameter, as "$key"')]);
    expect(levelled([{value: Infinity}])).toEqual([expect.stringContaining('.levels[0].value: must be a number or a numeric parameter')]);
    expect(levelled([{value: '$nope'}])).toEqual([expect.stringContaining('.levels[0].value: $nope names no numeric parameter')]);
    expect(levelled([{value: '$smoothing'}], ao)).toEqual([expect.stringContaining('.levels[0].value: $smoothing names no numeric parameter')]);
    expect(levelled([{value: 50, label: ''}])).toEqual([expect.stringContaining('.levels[0].label: must be a label')]);
    expect(levelled([{value: 50, colour: 'red'}])).toEqual([expect.stringContaining('.levels[0].colour: is not a known field')]);
    expect(levelled([{value: 1}], good)).toEqual([expect.stringContaining('.levels: are for an indicator with a pane of its own')]);
    // A fill lies between two lines of the indicator that are drawn in the same pane.
    const squeeze = JSON.parse(readFileSync(new URL('../indicators/squeeze.json', import.meta.url), 'utf8'));
    const linreg = JSON.parse(readFileSync(new URL('../indicators/linreg.json', import.meta.url), 'utf8'));
    const filled = (fills: unknown, d: object = bands) => checkDescriptor({...d, fills});
    expect(filled([{between: ['upper', 'lower']}])).toEqual([]);
    expect(filled([{between: ['macd', 'signal']}], macd)).toEqual([]);
    expect(filled({between: ['upper', 'lower']})).toEqual([expect.stringContaining('.fills: must be a list')]);
    expect(filled(['upper'])).toEqual([expect.stringContaining('.fills[0]: must be an object')]);
    expect(filled([{between: ['upper', 'lower'], colour: 'red'}])).toEqual([expect.stringContaining('.fills[0].colour: is not a known field')]);
    expect(filled([{}])).toEqual([expect.stringContaining('.fills[0].between: must name two outputs')]);
    expect(filled([{between: ['upper']}])).toEqual([expect.stringContaining('.fills[0].between: must name two outputs')]);
    expect(filled([{between: ['upper', 'nope']}])).toEqual([expect.stringContaining('.fills[0].between: nope names no output')]);
    expect(filled([{between: ['upper', 5]}])).toEqual([expect.stringContaining('.fills[0].between: 5 names no output')]);
    expect(filled([{between: ['upper', 'upper']}])).toEqual([expect.stringContaining('.fills[0].between: must name two different outputs')]);
    expect(filled([{between: ['momentum', 'isSqueezed']}], squeeze)).toEqual([expect.stringContaining('.fills[0].between: isSqueezed is not a line')]);
    expect(filled([{between: ['prediction', 'slope']}], linreg)).toEqual([expect.stringContaining('.fills[0].between: prediction and slope are not drawn in the same pane')]);
  });

  it('shades between the bands of every band indicator, from the higher line down to the lower', () => {
    const set = indicators().filter(d => d.descriptor.fills);
    expect(set.map(d => d.id)).toEqual(['abands', 'bbands', 'donchian', 'keltner']);
    for (const d of set) {
      expect(d.descriptor.fills, d.id).toEqual([{between: ['upper', 'lower']}]);
      // Nothing is shaded where the first line is under the second, so the first must be the higher one.
      const out = computeIndicator(d, defaultParams(d), bars);
      for (const {between: [first, second]} of d.descriptor.fills!) {
        const both = out[first]!.map((v, i) => [v, out[second]![i]] as const).filter((pair): pair is readonly [number, number] => pair[0] !== null && pair[1] !== null);
        expect(both.length, `${d.id}: bars with both lines`).toBeGreaterThan(500);
        expect(both.filter(([a, b]) => a < b), `${d.id}: ${first} under ${second}`).toEqual([]);
      }
    }
  });

  it('draws the overbought and oversold levels of every indicator that has them as settings', () => {
    const set = indicators().filter(d => d.params.some(p => p.key === 'overbought'));
    expect(set).toHaveLength(24);
    for (const d of set) {
      expect(d.descriptor.levels, d.id).toEqual([
        {value: '$overbought', label: 'Overbought'},
        {value: '$oversold', label: 'Oversold'},
      ]);
    }
  });

  it('reads against every level it draws: the reading changes there, wherever a setting puts it', () => {
    // No threshold is invented. A level is one the class is built with, so its reading changes
    // just there: at the number, or at the setting, which is moved off its default first.
    const set = indicators().filter(d => d.descriptor.levels);
    expect(set).toHaveLength(24);
    let checked = 0;
    for (const d of set) {
      const moved = (key: string, end: 'min' | 'max') => {
        const p = d.params.find(q => q.key === key) as {default: number; min: number; max: number} | undefined;
        return p ? {[key]: (p.default + p[end]) / 2} : {};
      };
      const params = {...defaultParams(d), ...moved('overbought', 'max'), ...moved('oversold', 'min')};
      const instance = instantiate(d.descriptor, params) as unknown as {calculateSignalState(result: unknown): string};
      const outputs = d.descriptor.outputs;
      const reading = (v: number) => instance.calculateSignalState(outputs[0]!.from === undefined ? v : Object.fromEntries(outputs.map(o => [o.from, v])));
      for (const level of d.descriptor.levels!) {
        const value = typeof level.value === 'number' ? level.value : (params[level.value.slice(1)] as number);
        const near = [reading(value - 1e-6), reading(value), reading(value + 1e-6)];
        expect(new Set(near).size, `${d.id}: the reading is ${near[0]} on both sides of ${value}`).toBeGreaterThan(1);
        checked++;
      }
    }
    expect(checked).toBe(48);
  });

  it('gives RSI, Stochastic and CCI the numbers of their classes as they come, wherever the levels are set', () => {
    // Their levels were fixed numbers before they were settings. A chart saved then holds only
    // the periods, and must draw what it drew: the class built with nothing else.
    const whole = bars.t.map((_, b) => ({open: bars.o[b]!, high: bars.h[b]!, low: bars.l[b]!, close: bars.c[b]!, volume: bars.v[b]!}));
    type Plain = {add(input: never): unknown; getSignal(): {state: string}};
    const cases: {id: string; saved: Record<string, ParamValue>; moved: {overbought: number; oversold: number}; plain: Plain; inputs: unknown[]; from?: string}[] = [
      {id: 'rsi', saved: {period: 14}, moved: {overbought: 60, oversold: 40}, plain: new library.RSI(14), inputs: bars.c},
      {id: 'cci', saved: {period: 20}, moved: {overbought: 50, oversold: -50}, plain: new library.CCI(20), inputs: whole},
      {id: 'stoch', saved: {k: 14, slowing: 3, d: 3}, moved: {overbought: 60, oversold: 40}, plain: new library.StochasticOscillator({kPeriod: 14, kSlowingPeriod: 3, dPeriod: 3}), inputs: whole, from: 'stochK'},
    ];
    for (const c of cases) {
      const def = indicators().find(d => d.id === c.id)!;
      const first = def.outputs[0]!.key;
      const expected = c.inputs.map(input => {
        const result = c.plain.add(input as never);
        if (result === null || result === undefined) return {value: null, reading: null};
        return {value: c.from ? (result as Record<string, number>)[c.from]! : (result as number), reading: readingValue(c.plain.getSignal().state as Reading)};
      });
      expect(expected.filter(e => e.value !== null).length, c.id).toBeGreaterThan(500);
      const saved = computeIndicator(def, c.saved, bars);
      expect(saved[first], c.id).toEqual(expected.map(e => e.value));
      expect(saved.reading, c.id).toEqual(expected.map(e => e.reading));
      // Moved levels move the reading and nothing else: it is off zero just where the line is at or past one.
      const moved = computeIndicator(def, {...c.saved, ...c.moved}, bars);
      expect(moved[first], c.id).toEqual(saved[first]);
      const past = saved[first]!.map(v => (v === null ? null : v >= c.moved.overbought || v <= c.moved.oversold ? 1 : 0));
      expect(moved.reading!.map(r => (r === null ? null : Math.abs(r))), c.id).toEqual(past);
      expect(moved.reading, c.id).not.toEqual(saved.reading);
    }
  });

  it('lets the perfect equity curve alone look ahead, by one bar, and only in its position', () => {
    const ahead = indicators().flatMap(d => d.outputs.filter(o => o.lookAhead).map(o => `${d.id}.${o.key} by ${o.lookAhead}`));
    expect(ahead).toEqual(['perfect-equity.position by 1']);
  });
});

/*
 * A folder of descriptors is read when the app starts, and one damaged file stops it. So the
 * message must say which file, whatever the damage: text that is not JSON, JSON that is not a
 * descriptor, a name that every object answers to, or a class that cannot be built.
 */
describe('a damaged descriptor file', () => {
  const read = (id: string) => JSON.parse(readFileSync(new URL(`../indicators/${id}.json`, import.meta.url), 'utf8'));
  const sma = {...read('sma'), id: 'damaged'};
  const bands = {...read('abands'), id: 'damaged'};
  const pivots = {...read('pivots'), id: 'damaged'};
  const smoothing = bands.params.findIndex((p: {key: string}) => p.key === 'smoothing');

  /** What a folder holding one good file and this one says when it is loaded. */
  function loading(text: string): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'latticine-descriptors-'));
    try {
      writeFileSync(path.join(dir, 'aaa.json'), JSON.stringify({...sma, id: 'aaa'}));
      writeFileSync(path.join(dir, 'damaged.json'), text);
      return `loaded ${loadDescriptors(dir).length} files`;
    } catch (error) {
      return (error as Error).message;
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  }

  it('is loaded when nothing is wrong with it', () => {
    for (const good of [sma, bands, pivots]) expect(loading(JSON.stringify(good))).toBe('loaded 2 files');
  });

  const CASES: [what: string, text: string, says: string][] = [
    ['cut short', JSON.stringify(sma).slice(0, 40), 'is not JSON'],
    ['empty', '', 'is not JSON'],
    ['holding null', 'null', 'not an object'],
    ['holding a list', '[]', 'not an object'],
    ['with null for its settings', JSON.stringify({...sma, params: null}), '.params: must be a list'],
    ['with a null among its settings', JSON.stringify({...sma, params: [null]}), '.params[0]: must be an object'],
    ['with a null among its outputs', JSON.stringify({...sma, outputs: [null]}), '.outputs[0]: must be an object'],
    ['naming a class every object has', JSON.stringify({...sma, class: 'toString'}), '.class: toString is not an indicator class'],
    ['naming the constructor every object has', JSON.stringify({...sma, class: 'constructor'}), '.class: constructor is not an indicator class'],
    ['naming a class that is no indicator', JSON.stringify({...sma, class: 'NotEnoughDataError'}), '.class: NotEnoughDataError is not an indicator class'],
    ['building an argument from a name every object has', JSON.stringify({...sma, construct: [{$new: 'valueOf', args: []}]}), '.$new: valueOf is not an indicator class'],
    [
      'offering a smoothing that is no class',
      JSON.stringify({...bands, params: bands.params.map((p: {options: string[]}, i: number) => (i === smoothing ? {...p, options: [...p.options, 'hasOwnProperty']} : p))}),
      '.$class: hasOwnProperty is not an indicator class',
    ],
    [
      'that cannot be built with its defaults',
      JSON.stringify({...pivots, params: pivots.params.map((p: {key: string}) => (p.key === 'method' ? {...p, default: 'other', options: ['other']} : p))}),
      'cannot be built with its defaults: unknown pivot method other',
    ],
  ];

  it.each(CASES)('%s is refused under its name', (_what, text, says) => {
    const message = loading(text);
    expect(message.startsWith('damaged.json'), message).toBe(true);
    expect(message).toContain(says);
  });

  it('is thirteen kinds of damage', () => expect(CASES).toHaveLength(13));
});
