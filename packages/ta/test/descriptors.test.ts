import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import * as library from 'trading-signals';
import {titleCase, toYmd} from '@latticine/core';
import {
  type BarInput,
  brokenRule,
  checkDescriptor,
  computeIndicator,
  defaultParams,
  defineIndicator,
  type IndicatorDescriptor,
  type IndicatorDef,
  indicators,
  instantiate,
  loadDescriptors,
  type ParamValue,
  type Reading,
  readingValue,
} from '../src/index.ts';

/**
 * 600 bars of a seeded random walk, with real highs, lows and volumes. Twenty-four bars to a trading
 * day, on the weekdays from Friday 27 February 2026: a day of February, all of March and two days of
 * April, so that an indicator built on the day, week or month before has one.
 */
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
    const weekday = Math.floor(i / 24) + 4;
    bars.d.push(toYmd(Date.UTC(2026, 1, 23 + Math.floor(weekday / 5) * 7 + (weekday % 5))));
    price = close;
  }
  return bars;
}

const bars = walk();
/**
 * The settings an indicator comes with, at which each of its outputs has a value. The session VWAP
 * is the one that needs more: its bands come at a width of 0, which is no band, so they are switched on.
 */
const withEveryOutput = (def: IndicatorDef): Record<string, ParamValue> => ({...defaultParams(def), ...(def.id === 'session-vwap' ? {band1: 1, band2: 2} : {})});
const coverage = JSON.parse(readFileSync(new URL('../library-coverage.json', import.meta.url), 'utf8')) as {skipped: Record<string, string>};

describe('indicator descriptors', () => {
  it('loads every descriptor file', () => {
    expect(indicators().length).toBeGreaterThan(0);
    expect([bars.d[0], bars.d[24], bars.d[599]]).toEqual([20260227, 20260302, 20260402]);
  });

  for (const def of indicators()) {
    it(`${def.id} gives every output it declares, and declares every field its class gives`, () => {
      const out = computeIndicator(def, withEveryOutput(def), bars);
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
      const pick = def.input === 'price' ? (i: number) => bars.c[i] : def.input === 'volume' ? (i: number) => bars.v[i] : (i: number) => ({open: bars.o[i], high: bars.h[i], low: bars.l[i], close: bars.c[i], volume: bars.v[i], day: bars.d[i], time: bars.t[i]});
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
    // for nothing. A value a rule refuses changes nothing. A date and time is moved to two moments
    // inside the bars, which begin with 1970 and run for 25 days.
    const INSIDE = ['1970-01-05 00:00', '1970-01-15 12:00'];
    const dead: string[] = [];
    for (const def of indicators()) {
      const defaults = defaultParams(def);
      /** What the indicator gives at these settings, or null where it refuses them. */
      const given = (params: Record<string, ParamValue>) => {
        try {
          return JSON.stringify(computeIndicator(def, params, bars));
        } catch {
          return null;
        }
      };
      for (const p of def.params) {
        const others: ParamValue[] =
          p.type === 'choice'
            ? p.options.filter(o => o !== p.default)
            : p.type === 'time'
              ? INSIDE.filter(t => t !== p.default)
              : [p.min, p.max, (p.min + p.max) / 2, p.default * 2, p.default / 2, p.default + (p.step ?? 1), p.default - (p.step ?? 1)]
                  .map(v => (p.type === 'integer' ? Math.round(v) : v))
                  .filter((v, i, all) => v !== p.default && v >= p.min && v <= p.max && all.indexOf(v) === i);
        // A setting may be read under one choice of another only, as the bars an anchor at an
        // extreme looks back over are. So where it changes nothing as the indicator comes, it
        // is moved again under each other choice the indicator has.
        const grounds = [defaults, ...def.params.flatMap(q => (q.type === 'choice' && q !== p ? q.options.filter(o => o !== q.default).map(o => ({...defaults, [q.key]: o})) : []))];
        const moved = grounds.some(ground => {
          const base = given(ground);
          return others.some(v => {
            const got = given({...ground, [p.key]: v});
            return got !== null && got !== base;
          });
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
        // A choice and a date and time have no ends.
        if (p.type === 'choice' || p.type === 'time') continue;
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
    // accelerations of the Parabolic SAR, the two thresholds of every indicator that has them, and
    // the two levels of the Choppiness Index.
    expect(indicators().filter(d => d.params.some(p => p.key === 'oversold')).every(d => d.descriptor.rules?.some(r => 'atMost' in r && r.atMost.join() === 'oversold,overbought'))).toBe(true);
    expect(rules).toBe(33);
  });

  it('draws no line of an indicator over the price off the price scale, unless the output says so', () => {
    // The lines of an indicator over the price share its scale. One that is not a price, such as
    // the slope of a regression line, would drag that scale away from the bars.
    const low = Math.min(...bars.l) * 0.8;
    const high = Math.max(...bars.h) * 1.2;
    const off: string[] = [];
    for (const def of indicators()) {
      // A line is drawn where its indicator is, unless the output names the other pane: one that is a
      // price, among the lines of an indicator with a pane of its own, is drawn over the bars.
      if (!def.outputs.some(o => (o.pane ?? def.pane) === 'price')) continue;
      const out = computeIndicator(def, defaultParams(def), bars);
      for (const o of def.outputs) {
        if (o.kind !== 'number' || (o.pane ?? def.pane) !== 'price') continue;
        const values = out[o.key]!.filter((v): v is number => v !== null);
        if (values.filter(v => v >= low && v <= high).length < values.length * 0.99) off.push(`${def.id}.${o.key}`);
      }
    }
    expect(off).toEqual([]);
    expect(indicators().flatMap(d => d.outputs.filter(o => o.pane).map(o => `${d.id}.${o.key} ${o.pane}`))).toEqual(['elder-ray.average price', 'kalman.slope separate', 'linreg.slope separate', 'opening-range.distance separate']);
  });

  it('names every indicator, setting and output in Title Case', () => {
    const wrong = indicators().flatMap(d => [d.name, ...d.params.map(p => p.label), ...d.outputs.map(o => o.label), ...(d.descriptor.levels ?? []).flatMap(l => l.label ?? [])].filter(text => titleCase(text) !== text).map(text => `${d.id}: ${text}`));
    expect(wrong).toEqual([]);
    expect(indicators()).toHaveLength(168);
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
    expect(checkDescriptor(paned(bands, 1, 'price'))).toEqual([expect.stringContaining('.outputs[1].pane: the indicator is already drawn over the price')]);
    expect(checkDescriptor(paned(bands, 1, 'below'))).toEqual([expect.stringContaining(".outputs[1].pane: must be 'price' or 'separate'")]);
    // The alligator has three lines over the price and no shading between them, which a line in a pane apart would break as well.
    const alligator = JSON.parse(readFileSync(new URL('../indicators/alligator.json', import.meta.url), 'utf8'));
    expect(checkDescriptor(paned(alligator, 0, 'separate'))).toEqual([expect.stringContaining('the first output')]);
    expect(checkDescriptor(paned(macd, 1, 'separate'))).toEqual([expect.stringContaining('already has a pane of its own')]);
    // The other way: a price among the lines of an indicator with a pane of its own is drawn over the bars.
    expect(checkDescriptor(paned(macd, 1, 'price'))).toEqual([]);
    expect(checkDescriptor(paned(macd, 0, 'price'))).toEqual([expect.stringContaining('the first output')]);
    // It has left the pane of the others, so nothing is shaded between it and them.
    expect(checkDescriptor({...paned(macd, 1, 'price'), fills: [{between: ['macd', 'signal']}]})).toEqual([expect.stringContaining('macd and signal are not drawn in the same pane')]);
    expect(checkDescriptor({...macd, fills: [{between: ['macd', 'signal']}]})).toEqual([]);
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

  it('takes a fill in two tones, one for each way round the two lines are', () => {
    const macd = JSON.parse(readFileSync(new URL('../indicators/macd.json', import.meta.url), 'utf8'));
    const toned = (tones: unknown) => checkDescriptor({...macd, fills: [{between: ['macd', 'signal'], tones}]});
    expect(toned(['up', 'down'])).toEqual([]);
    expect(toned(['down', 'up'])).toEqual([]);
    const how = '.fills[0].tones: must be ["up", "down"] or ["down", "up"]';
    for (const tones of [['up', 'up'], ['up'], ['up', 'down', 'up'], ['up', 'red'], ['green', 'red'], 'up', true, null, {up: 'down'}, []]) {
      expect(toned(tones), JSON.stringify(tones)).toEqual([expect.stringContaining(how)]);
    }
    // The tones are checked where the two lines are not: a fill with both wrong says both.
    expect(checkDescriptor({...macd, fills: [{between: ['macd', 'nope'], tones: ['up', 'red']}]})).toEqual([
      expect.stringContaining(how),
      expect.stringContaining('.fills[0].between: nope names no output'),
    ]);
  });

  it('shades between the bands of every band indicator, from the higher line down to the lower', () => {
    // A fill in two tones is shaded both ways round, so either of its lines may be the higher.
    const set = indicators().filter(d => d.descriptor.fills?.some(f => !f.tones));
    expect(set.map(d => d.id)).toEqual(['abands', 'anchored-vwap', 'bbands', 'donchian', 'keltner', 'linreg-channel', 'session-vwap', 'volume-profile']);
    for (const d of set) {
      // The two VWAPs have two pairs of bands, and the first is the one shaded between. The
      // volume profile is shaded between the two ends of its value area.
      expect(d.descriptor.fills, d.id).toEqual([{between: d.id.endsWith('-vwap') ? ['upper1', 'lower1'] : d.id === 'volume-profile' ? ['vah', 'val'] : ['upper', 'lower']}]);
      // Nothing is shaded where the first line is under the second, so the first must be the higher one.
      const out = computeIndicator(d, withEveryOutput(d), bars);
      for (const {between: [first, second]} of d.descriptor.fills!) {
        const both = out[first]!.map((v, i) => [v, out[second]![i]] as const).filter((pair): pair is readonly [number, number] => pair[0] !== null && pair[1] !== null);
        expect(both.length, `${d.id}: bars with both lines`).toBeGreaterThan(500);
        expect(both.filter(([a, b]) => a < b), `${d.id}: ${first} under ${second}`).toEqual([]);
      }
    }
  });

  it('draws the overbought and oversold levels of every indicator that has them as settings', () => {
    const set = indicators().filter(d => d.params.some(p => p.key === 'overbought'));
    expect(set).toHaveLength(25);
    for (const d of set) {
      expect(d.descriptor.levels, d.id).toEqual([
        {value: '$overbought', label: 'Overbought'},
        {value: '$oversold', label: 'Oversold'},
      ]);
    }
  });

  it('reads against every level it draws: the reading changes there, wherever a setting puts it', () => {
    // No threshold is invented. A level is one the class is built with, so its reading changes
    // just there: at the number, or at the setting, which is moved off its default first. Or it
    // is a setting that an output of the file is worked against, true on one side of it.
    const set = indicators().filter(d => d.descriptor.levels);
    expect(set).toHaveLength(28);
    let checked = 0;
    let worked = 0;
    let defined = 0;
    for (const d of set) {
      // One level is none of these, and is here by name: a half on the Hurst exponent, which is
      // what the measure is for a series with no memory. Nothing is read against it, and the
      // class gives no reading.
      if (d.id === 'hurst') {
        expect(d.descriptor.levels).toEqual([{value: 0.5}]);
        expect(d.outputs.map(o => o.kind)).toEqual(['number']);
        defined++;
        continue;
      }
      const moved = (key: string, end: 'min' | 'max') => {
        const p = d.params.find(q => q.key === key) as {default: number; min: number; max: number} | undefined;
        return p ? {[key]: (p.default + p[end]) / 2} : {};
      };
      const params = {...defaultParams(d), ...moved('overbought', 'max'), ...moved('oversold', 'min')};
      const instance = instantiate(d.descriptor, params) as unknown as {calculateSignalState(result: unknown): string};
      const outputs = d.descriptor.outputs;
      const against = outputs.flatMap(o => (o.when && 'above' in o.when ? [o.when.above[1]] : o.when && 'below' in o.when ? [o.when.below[1]] : []));
      const reading = (v: number) => instance.calculateSignalState(outputs[0]!.from === undefined ? v : Object.fromEntries(outputs.map(o => [o.from, v])));
      for (const level of d.descriptor.levels!) {
        if (typeof level.value === 'string' && against.includes(level.value)) {
          worked++;
          continue;
        }
        const value = typeof level.value === 'number' ? level.value : (params[level.value.slice(1)] as number);
        const near = [reading(value - 1e-6), reading(value), reading(value + 1e-6)];
        expect(new Set(near).size, `${d.id}: the reading is ${near[0]} on both sides of ${value}`).toBeGreaterThan(1);
        checked++;
      }
    }
    expect(checked).toBe(48);
    // The two levels of the Choppiness Index, of the volatility-normalised MACD and of the ATR
    // percentile, which their classes do not read.
    expect(worked).toBe(6);
    expect(defined).toBe(1);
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
 * A true or false output can be worked from another output of the same indicator: above a
 * setting, below one, or on the bar a true one turns false. The class knows nothing of it.
 */
describe('an output worked from another output', () => {
  const read = (id: string) => JSON.parse(readFileSync(new URL(`../indicators/${id}.json`, import.meta.url), 'utf8'));
  /** Bars with these closes. Each high and low is as given, or one above and one below the close. */
  const made = (closes: number[], ranges: [high: number, low: number][] = []) => ({
    t: closes.map((_, i) => i * 3600),
    o: closes,
    h: closes.map((c, i) => ranges[i]?.[0] ?? c + 1),
    l: closes.map((c, i) => ranges[i]?.[1] ?? c - 1),
    c: closes,
    v: closes.map(() => 1000),
    d: closes.map(() => 20260105),
  });

  // An average of one bar is the close itself, so the line is known by hand.
  const levelled = defineIndicator({
    ...read('sma'),
    params: [...read('sma').params, {key: 'level', label: 'Level', type: 'number', default: 10, min: 0, max: 100}],
    outputs: [
      {key: 'value', label: 'SMA'},
      {key: 'over', label: 'Over', kind: 'bool', when: {above: ['value', '$level']}},
      {key: 'under', label: 'Under', kind: 'bool', when: {below: ['value', '$level']}},
    ],
  });
  const closes = [9, 10, 11, 10.5, 9.5, 10];

  it('is true above the setting and false at it or under it, and the other way for below', () => {
    const out = computeIndicator(levelled, {period: 1, level: 10}, made(closes));
    expect(out.value).toEqual(closes);
    expect(out.over).toEqual([0, 0, 1, 1, 0, 0]);
    expect(out.under).toEqual([1, 0, 0, 0, 1, 0]);
    // The reading the class gives still comes last, after the outputs of the file.
    expect(levelled.outputs.map(o => [o.key, o.kind])).toEqual([['value', 'number'], ['over', 'bool'], ['under', 'bool'], ['reading', 'reading']]);
  });

  it('follows the setting, and takes its default where none is given', () => {
    const moved = computeIndicator(levelled, {period: 1, level: 9.5}, made(closes));
    expect(moved.over).toEqual([0, 1, 1, 1, 0, 1]);
    expect(moved.under).toEqual([1, 0, 0, 0, 0, 0]);
    // A chart saved before the setting was there holds only the settings it had.
    const saved = computeIndicator(levelled, {period: 1}, made(closes));
    expect(saved.over).toEqual([0, 0, 1, 1, 0, 0]);
    expect(saved.under).toEqual([1, 0, 0, 0, 1, 0]);
  });

  it('has no value where the output it reads has none', () => {
    const out = computeIndicator(levelled, {period: 3, level: 10}, made([9, 10, 11, 12, 13]));
    expect(out.value).toEqual([null, null, 10, 11, 12]);
    expect(out.over).toEqual([null, null, 0, 1, 1]);
    expect(out.under).toEqual([null, null, 0, 0, 0]);
  });

  it('has no value where the class gives a result without the field it reads', () => {
    // Stochastic RSI gives its raw value some bars before its two smoothed lines.
    const stoch = read('stoch-rsi');
    const lined = defineIndicator({
      ...stoch,
      params: [...stoch.params, {key: 'level', label: 'Level', type: 'number', default: 0.5, min: 0, max: 1}],
      outputs: [
        ...stoch.outputs,
        {key: 'high', label: 'High', kind: 'bool', when: {above: ['k', '$level']}},
        {key: 'low', label: 'Low', kind: 'bool', when: {below: ['k', '$level']}},
        // Read as true or false, %K stands in for a field that comes late: it is 1 or 0 only at its ends.
        {key: 'left', label: 'Left', kind: 'bool', when: {falls: 'k'}},
      ],
    });
    const out = computeIndicator(lined, defaultParams(lined), bars);
    const first = out.k!.findIndex(v => v !== null);
    expect(first).toBeGreaterThan(out.value!.findIndex(v => v !== null));
    const k = out.k as (number | null)[];
    expect(out.high).toEqual(k.map(v => (v === null ? null : v > 0.5 ? 1 : 0)));
    expect(out.low).toEqual(k.map(v => (v === null ? null : v < 0.5 ? 1 : 0)));
    // A fall reads the last bar that had a value, and has none itself on the first of them.
    let was: number | null = null;
    const left = k.map(v => {
      if (v === null) return null;
      const fell = was === null ? null : was === 1 && v === 0 ? 1 : 0;
      was = v;
      return fell;
    });
    expect(out.left).toEqual(left);
    expect(left.slice(0, first + 1).every(v => v === null)).toBe(true);
    expect(left.filter(v => v === 0).length).toBeGreaterThan(400);
  });

  it('is worked on a single series as on bars', () => {
    const step = levelled.createSeries({period: 1, level: 10});
    expect(closes.map(step).map(r => r && {value: r.value, over: r.over, under: r.under})).toEqual([
      {value: 9, over: 0, under: 1},
      {value: 10, over: 0, under: 0},
      {value: 11, over: 1, under: 0},
      {value: 10.5, over: 1, under: 0},
      {value: 9.5, over: 0, under: 1},
      {value: 10, over: 0, under: 0},
    ]);
  });

  // An inside bar is one whose high is under the high before it and whose low is over the low before it.
  const ending = defineIndicator({
    ...read('inside-bar'),
    outputs: [
      {key: 'value', label: 'Inside Bar', kind: 'bool'},
      {key: 'ended', label: 'Ended', kind: 'bool', when: {falls: 'value'}},
    ],
  });
  const flat = (n: number) => new Array<number>(n).fill(5);
  const ranges: [number, number][] = [[10, 0], [12, -2], [11, -1], [10, 0], [13, -3], [14, -4], [13, -3], [15, -5]];

  it('is true on the first bar a true output is false, and on no other', () => {
    const out = computeIndicator(ending, {}, made(flat(8), ranges));
    expect(out.value).toEqual([null, 0, 1, 1, 0, 0, 1, 0]);
    // The first bar with a value has none here: what the bar before it held is not known.
    expect(out.ended).toEqual([null, null, 0, 0, 1, 0, 0, 1]);
  });

  it('starts each run with nothing remembered from the run before', () => {
    // The first run ends on a true bar. The next begins on a false one, which is not a fall.
    const first = computeIndicator(ending, {}, made(flat(3), ranges.slice(0, 3)));
    expect(first.value).toEqual([null, 0, 1]);
    const second = computeIndicator(ending, {}, made(flat(3), [[10, 0], [12, -2], [13, -3]]));
    expect(second.value).toEqual([null, 0, 0]);
    expect(second.ended).toEqual([null, null, 0]);
    // Two runs side by side do not share what they remember either.
    const [a, b] = [ending.create({}), ending.create({})];
    const bar = ([high, low]: [number, number]) => ({open: 5, high, low, close: 5, volume: 1000, day: 20260105, time: 0});
    expect([[10, 0], [9, 1]].map(r => a(bar(r as [number, number])))).toEqual([null, {value: 1, ended: NaN}]);
    expect([[10, 0], [12, -2]].map(r => b(bar(r as [number, number])))).toEqual([null, {value: 0, ended: NaN}]);
    expect(a(bar([12, -2]))).toEqual({value: 0, ended: 1});
    expect(b(bar([13, -3]))).toEqual({value: 0, ended: 0});
  });

  it('gives the Choppiness Index its two levels as settings, with an output for each side', () => {
    const chop = indicators().find(d => d.id === 'chop')!;
    expect(chop.params.map(p => [p.key, p.default])).toEqual([['period', 14], ['choppy', 61.8], ['trending', 38.2]]);
    expect(chop.descriptor.rules).toEqual([{atMost: ['trending', 'choppy']}]);
    expect(chop.descriptor.levels).toEqual([
      {value: '$choppy', label: 'Choppy'},
      {value: '$trending', label: 'Trending'},
    ]);
    expect(chop.outputs.map(o => [o.key, o.kind])).toEqual([['value', 'number'], ['choppy', 'bool'], ['trending', 'bool']]);

    // The line is the library's own, whatever the levels: a chart saved with the period alone reads as it did.
    const plain = new library.CHOP(14);
    const line = bars.t.map((_, i) => plain.add({high: bars.h[i]!, low: bars.l[i]!, close: bars.c[i]!}) ?? null);
    expect(computeIndicator(chop, {period: 14}, bars).value).toEqual(line);

    // The levels are put where the line spends its time, so each output is true on some bars and false on others.
    const sorted = line.filter((v): v is number => v !== null).sort((x, y) => x - y);
    const [low, high] = [sorted[Math.floor(sorted.length / 4)]!, sorted[Math.floor((sorted.length * 3) / 4)]!];
    const out = computeIndicator(chop, {period: 14, choppy: high, trending: low}, bars);
    expect(out.value).toEqual(line);
    expect(out.choppy).toEqual(line.map(v => (v === null ? null : v > high ? 1 : 0)));
    expect(out.trending).toEqual(line.map(v => (v === null ? null : v < low ? 1 : 0)));
    // Each level is itself a value of the line, and that bar is on neither side of it.
    expect(out.choppy![line.indexOf(high)]).toBe(0);
    expect(out.trending![line.indexOf(low)]).toBe(0);
    for (const side of [out.choppy!, out.trending!]) {
      expect(side.filter(v => v === 1).length).toBeGreaterThan(100);
      expect(side.filter(v => v === 0).length).toBeGreaterThan(100);
    }
  });

  it('gives the Squeeze an output for the bar a squeeze ends', () => {
    const squeeze = indicators().find(d => d.id === 'squeeze')!;
    expect(squeeze.outputs.map(o => [o.key, o.label, o.kind])).toEqual([
      ['momentum', 'Momentum', 'number'],
      ['isSqueezed', 'Squeezed', 'bool'],
      ['fired', 'Released', 'bool'],
      ['reading', 'Reading', 'reading'],
    ]);

    // Forty quiet bars with wide ranges squeeze the bands inside the channel; then the closes run and the ranges narrow.
    const quiet = Array.from({length: 40}, (_, i) => 100 + (i % 2) * 0.2);
    const running = Array.from({length: 20}, (_, i) => 100 + (i + 1) * (i + 2));
    const shaped = [...quiet, ...running];
    const hand = computeIndicator(squeeze, defaultParams(squeeze), made(shaped, shaped.map((c, i) => (i < 40 ? [c + 1, c - 1] : [c + 0.2, c - 0.2]))));
    const none = new Array<null>(38).fill(null);
    expect(hand.isSqueezed).toEqual([...none, 1, 1, 1, 1, ...new Array<number>(18).fill(0)]);
    // The one release is on the first bar that is no longer squeezed. The first bar with a value has none.
    expect(hand.fired).toEqual([...none, null, 0, 0, 0, 1, ...new Array<number>(17).fill(0)]);

    // On the long run of bars: one release for every squeeze that ends, on the bar it ends, and the class's two outputs as they were.
    const out = computeIndicator(squeeze, defaultParams(squeeze), bars);
    const plain = new library.TTMSqueeze({bbInterval: 20, bbMultiplier: 2, kcInterval: 20, kcMultiplier: 1.5});
    const results = bars.t.map((_, i) => plain.add({high: bars.h[i]!, low: bars.l[i]!, close: bars.c[i]!}) ?? null);
    expect(out.momentum).toEqual(results.map(r => r && r.momentum));
    const on = results.map(r => r && (r.isSqueezed ? 1 : 0));
    expect(out.isSqueezed).toEqual(on);
    const first = on.findIndex(v => v !== null);
    expect(out.fired).toEqual(on.map((v, i) => (i <= first ? null : on[i - 1] === 1 && v === 0 ? 1 : 0)));
    expect(out.fired!.filter(v => v === 1)).toHaveLength(15);
  });

  it('is refused where the file does not say how to work it', () => {
    const sma = read('sma');
    const base = {...sma, params: [...sma.params, {key: 'level', label: 'Level', type: 'number', default: 10, min: 0, max: 100}]};
    const worked = (when: unknown, more: object = {kind: 'bool'}) => checkDescriptor({...base, outputs: [{key: 'value', label: 'SMA'}, {key: 'over', label: 'Over', ...more, when}]});
    expect(worked({above: ['value', '$level']})).toEqual([]);
    expect(worked({below: ['value', '$level']})).toEqual([]);
    const forms = '.outputs[1].when: must be {"above": [output, "$key"]}, {"below": [output, "$key"]} or {"falls": output}';
    expect(worked('above')).toEqual([expect.stringContaining(forms)]);
    expect(worked(['value', '$level'])).toEqual([expect.stringContaining(forms)]);
    expect(worked({})).toEqual([expect.stringContaining(forms)]);
    expect(worked({rises: 'value'})).toEqual([expect.stringContaining(forms)]);
    expect(worked({above: ['value', '$level'], below: ['value', '$level']})).toEqual([expect.stringContaining(forms)]);
    const pair = '.outputs[1].when.above: must name an output and a numeric parameter, as "$key"';
    expect(worked({above: 'value'})).toEqual([expect.stringContaining(pair)]);
    expect(worked({above: ['value']})).toEqual([expect.stringContaining(pair)]);
    expect(worked({above: ['value', '$level', '$level']})).toEqual([expect.stringContaining(pair)]);
    expect(worked({above: ['value', 10]})).toEqual([expect.stringContaining(pair)]);
    expect(worked({above: ['value', 'level']})).toEqual([expect.stringContaining(pair)]);
    expect(worked({above: [5, '$level']})).toEqual([expect.stringContaining(pair)]);
    expect(worked({below: ['nope', '$level']})).toEqual([expect.stringContaining('.outputs[1].when.below: nope names no output')]);
    expect(worked({below: ['value', '$nope']})).toEqual([expect.stringContaining('.outputs[1].when.below: $nope names no numeric parameter')]);
    expect(worked({above: ['over', '$level']})).toEqual([expect.stringContaining('.outputs[1].when.above: over is itself worked from another output')]);
    // It is true or false, and says so; it reads no field of the class.
    expect(worked({above: ['value', '$level']}, {})).toEqual([expect.stringContaining(".outputs[1].kind: an output worked from another is true or false, so it must be 'bool'")]);
    expect(worked({above: ['value', '$level']}, {kind: 'number'})).toEqual([expect.stringContaining(".outputs[1].kind: an output worked from another is true or false, so it must be 'bool'")]);
    expect(worked({above: ['value', '$level']}, {kind: 'bool', from: 'value'})).toEqual([expect.stringContaining('.outputs[1].from: an output worked from another reads no field of the class')]);
    // A choice is no level to read against.
    const bands = read('abands');
    const banded = (when: unknown) => checkDescriptor({...bands, outputs: [...bands.outputs, {key: 'over', label: 'Over', kind: 'bool', when}]});
    expect(banded({above: ['upper', '$width']})).toEqual([]);
    expect(banded({above: ['upper', '$smoothing']})).toEqual([expect.stringContaining('.outputs[3].when.above: $smoothing names no numeric parameter')]);

    // Above and below read a number; a fall reads a true or false output.
    const squeeze = read('squeeze');
    const squeezed = (when: unknown) => checkDescriptor({...squeeze, outputs: [...squeeze.outputs.slice(0, 2), {key: 'ended', label: 'Ended', kind: 'bool', when}]});
    expect(squeezed({falls: 'isSqueezed'})).toEqual([]);
    expect(squeezed({above: ['momentum', '$bb']})).toEqual([]);
    expect(squeezed({falls: 'momentum'})).toEqual([expect.stringContaining('.outputs[2].when.falls: momentum is not true or false')]);
    expect(squeezed({above: ['isSqueezed', '$bb']})).toEqual([expect.stringContaining('.outputs[2].when.above: isSqueezed is not a number')]);
    expect(squeezed({falls: 'nope'})).toEqual([expect.stringContaining('.outputs[2].when.falls: nope names no output')]);
    expect(squeezed({falls: 5})).toEqual([expect.stringContaining('.outputs[2].when.falls: must name an output')]);
    expect(squeezed({falls: ['isSqueezed']})).toEqual([expect.stringContaining('.outputs[2].when.falls: must name an output')]);
    expect(squeezed({falls: 'ended'})).toEqual([expect.stringContaining('.outputs[2].when.falls: ended is itself worked from another output')]);
  });

  it('leaves an indicator with one output from its class free to name no field for it', () => {
    // Several outputs read from the class must each say which field; those worked from another read none.
    const sma = read('sma');
    const two = (second: object) => checkDescriptor({...sma, outputs: [{key: 'value', label: 'SMA'}, second]});
    expect(two({key: 'over', label: 'Over', kind: 'bool', when: {above: ['value', '$period']}})).toEqual([]);
    expect(two({key: 'other', label: 'Other'})).toEqual([expect.stringContaining('an indicator with several outputs must say which field each reads')]);
  });
});

describe('an output drawn ahead of its bar, or behind it', () => {
  const read = (id: string) => JSON.parse(readFileSync(new URL(`../indicators/${id}.json`, import.meta.url), 'utf8')) as IndicatorDescriptor;
  const bands = read('abands');
  const squeeze = read('squeeze');
  const shifted = (d: IndicatorDescriptor, at: number, shift: object) => ({...d, outputs: d.outputs.map((o, i) => (i === at ? {...o, ...shift} : o))}) as IndicatorDescriptor;

  it('says so with a number of bars, or with a whole-number setting', () => {
    expect(bands.outputs.map(o => o.key)).toEqual(['upper', 'middle', 'lower']);
    expect(checkDescriptor(shifted(bands, 0, {ahead: 26}))).toEqual([]);
    expect(checkDescriptor(shifted(bands, 2, {behind: '$period'}))).toEqual([]);
    expect(checkDescriptor(shifted(bands, 0, {ahead: 1000}))).toEqual([]);
    const def = defineIndicator(shifted(shifted(bands, 0, {ahead: 26}), 2, {behind: '$period'}));
    expect(def.outputs.filter(o => o.kind === 'number').map(o => [o.key, o.ahead, o.behind])).toEqual([
      ['upper', 26, undefined],
      ['middle', undefined, undefined],
      ['lower', undefined, '$period'],
    ]);
  });

  it('moves nothing in what the indicator gives: each value stays at its own bar', () => {
    const plain = defineIndicator(bands);
    const moved = defineIndicator(shifted(shifted(bands, 0, {ahead: 26}), 2, {behind: 5}));
    const out = computeIndicator(moved, defaultParams(moved), bars);
    expect(out).toEqual(computeIndicator(plain, defaultParams(plain), bars));
    expect(out.upper!.filter(v => v !== null).length).toBeGreaterThan(400);
  });

  it('is refused where the file does not say by how many bars, says both ways, or is not a line', () => {
    const faults = (shift: object, d = bands, at = 0) => checkDescriptor(shifted(d, at, shift));
    const how = 'must be a whole number of bars from 1 to 1000, or the "$key" of a whole-number parameter';
    for (const by of [0, -3, 1.5, 1001, 'period', '26', true, null]) expect(faults({ahead: by}), String(by)).toEqual([expect.stringContaining(`.outputs[0].ahead: ${how}`)]);
    expect(faults({behind: 0})).toEqual([expect.stringContaining(`.outputs[0].behind: ${how}`)]);
    expect(faults({ahead: '$nope'})).toEqual([expect.stringContaining('.outputs[0].ahead: $nope names no whole-number parameter')]);
    // A width of two and a half, or a choice of average, is no number of bars.
    expect(faults({ahead: '$width'})).toEqual([expect.stringContaining('.outputs[0].ahead: $width names no whole-number parameter')]);
    expect(faults({behind: '$smoothing'})).toEqual([expect.stringContaining('.outputs[0].behind: $smoothing names no whole-number parameter')]);
    expect(faults({ahead: 26, behind: 26})).toEqual([expect.stringContaining('.outputs[0].behind: an output is drawn ahead of its bar or behind it, not both')]);
    // A true or false output is marked on the bars, and a mark has no bar but its own.
    expect(squeeze.outputs[1]).toMatchObject({key: 'isSqueezed', kind: 'bool'});
    expect(faults({ahead: 26}, squeeze, 1)).toEqual([expect.stringContaining('.outputs[1].ahead: only a line is drawn ahead of its bar or behind it')]);
    expect(faults({behind: 26}, squeeze, 1)).toEqual([expect.stringContaining('.outputs[1].behind: only a line is drawn ahead of its bar or behind it')]);
  });
});

describe('an output kept off the chart', () => {
  const bands = JSON.parse(readFileSync(new URL('../indicators/abands.json', import.meta.url), 'utf8')) as IndicatorDescriptor;
  const changed = (change: object, at = 1) => ({...bands, outputs: bands.outputs.map((o, i) => (i === at ? {...o, ...change} : o))}) as IndicatorDescriptor;

  it('says so with hidden, and is worked as the others are', () => {
    expect(bands.outputs.map(o => o.key)).toEqual(['upper', 'middle', 'lower']);
    expect(checkDescriptor(changed({hidden: true}))).toEqual([]);
    const def = defineIndicator(changed({hidden: true}));
    expect(def.outputs.filter(o => o.kind === 'number').map(o => [o.key, o.hidden])).toEqual([
      ['upper', undefined],
      ['middle', true],
      ['lower', undefined],
    ]);
    // It is in what the indicator gives, as before: off the chart is not out of the frame.
    const plain = defineIndicator(bands);
    const out = computeIndicator(def, defaultParams(def), bars);
    expect(out).toEqual(computeIndicator(plain, defaultParams(plain), bars));
    expect(out.middle!.filter(v => v !== null).length).toBeGreaterThan(400);
  });

  it('is refused unless it says true, where it is also drawn ahead of its bar or behind it, and where a fill lies along it', () => {
    const faults = (change: object, at = 1) => checkDescriptor(changed(change, at));
    for (const hidden of [false, 'yes', 1, null]) expect(faults({hidden}), String(hidden)).toEqual([expect.stringContaining('.outputs[1].hidden: must be true where it is given')]);
    const moved = 'an output kept off the chart is not drawn ahead of its bar or behind it';
    expect(faults({hidden: true, ahead: 26})).toEqual([expect.stringContaining(`.outputs[1].ahead: ${moved}`)]);
    expect(faults({hidden: true, behind: '$period'})).toEqual([expect.stringContaining(`.outputs[1].behind: ${moved}`)]);
    // The bands are shaded from the upper line down to the lower, so neither can be off the chart.
    expect(bands.fills).toEqual([{between: ['upper', 'lower']}]);
    expect(faults({hidden: true}, 0)).toEqual([expect.stringContaining('.fills[0].between: upper is not drawn')]);
    expect(faults({hidden: true}, 2)).toEqual([expect.stringContaining('.fills[0].between: lower is not drawn')]);
  });

  it('is said by the Ichimoku Cloud alone, which also has the only lines drawn off their bars and the only fill in two tones', () => {
    const marked = (mark: (o: {key: string; hidden?: true; ahead?: number | string; behind?: number | string}) => string | undefined) =>
      indicators().flatMap(d => d.outputs.flatMap(o => (mark(o) === undefined ? [] : [`${d.id}.${o.key} ${mark(o)}`])));
    expect(marked(o => (o.hidden ? 'hidden' : undefined))).toEqual(['ichimoku.cloudA hidden', 'ichimoku.cloudB hidden']);
    expect(marked(o => (o.ahead !== undefined ? `ahead ${o.ahead}` : o.behind !== undefined ? `behind ${o.behind}` : undefined))).toEqual([
      'ichimoku.spanA ahead $displacement',
      'ichimoku.spanB ahead $displacement',
      'ichimoku.lagging behind $displacement',
    ]);
    expect(indicators().filter(d => d.descriptor.fills?.some(f => f.tones)).map(d => d.id)).toEqual(['ichimoku']);
  });
});

// A setting was a number or one of a list of names, so an indicator could not be told a moment
// to begin from, and a class was given each bar without its time. A date and time is a third
// kind of setting, and every bar brings the instant it opened.
describe('a setting that is a date and time', () => {
  const sma = JSON.parse(readFileSync(new URL('../indicators/sma.json', import.meta.url), 'utf8')) as IndicatorDescriptor;
  const from = {key: 'from', label: 'From', type: 'time', default: '2026-10-01 09:30'};
  const made = (param: object = from, construct: unknown[] = sma.construct) => ({...sma, id: 'since', params: [...sma.params, param], construct}) as IndicatorDescriptor;
  const utc = (year: number, month: number, day: number, hour: number, minute: number) => Date.UTC(year, month - 1, day, hour, minute) / 1000;

  it('is accepted with its default, and is among the settings as the others are', () => {
    expect(checkDescriptor(made())).toEqual([]);
    const def = defineIndicator(made());
    expect(def.params.map(p => [p.key, p.type])).toEqual([
      ['period', 'integer'],
      ['from', 'time'],
    ]);
    expect(defaultParams(def)).toEqual({period: 20, from: '2026-10-01 09:30'});
    // This class does not read it, so the indicator gives what it gave without it.
    const plain = defineIndicator(sma);
    expect(computeIndicator(def, defaultParams(def), bars)).toEqual(computeIndicator(plain, defaultParams(plain), bars));
  });

  it('is handed to the class as the instant the clock of the exchange shows it, in seconds', () => {
    // A moving average keeps the one number it is built with, which shows what a class is handed.
    const built = (params: Record<string, ParamValue> = {}, zone?: string) => (instantiate(made(from, ['$from']), params, zone) as unknown as {interval: number}).interval;
    expect(built()).toBe(utc(2026, 10, 1, 9, 30));
    expect(built({}, 'UTC')).toBe(utc(2026, 10, 1, 9, 30));
    expect(built({}, 'America/New_York')).toBe(utc(2026, 10, 1, 13, 30));
    expect(built({from: '2026-12-01 09:30'}, 'America/New_York')).toBe(utc(2026, 12, 1, 14, 30));
    expect(built({from: '2026-12-01 09:30'}, 'Asia/Tokyo')).toBe(utc(2026, 12, 1, 0, 30));
    // An instant given as a number is handed on as it is.
    expect(built({from: 1_800_000_000}, 'America/New_York')).toBe(1_800_000_000);
  });

  it('is read on the clock the indicator is run with, by each way of running it', () => {
    // New York's clocks go forward over 02:30 on 8 March 2026: that time is refused on its clock and taken on any other.
    const skipped = {from: '2026-03-08 02:30'};
    const refusal = '2026-03-08 02:30 is not on the clock of America/New_York, which goes forward over it';
    const def = defineIndicator(made());
    expect(() => instantiate(made(), skipped, 'America/New_York')).toThrow(refusal);
    expect(() => def.create(skipped, 'America/New_York')).toThrow(refusal);
    expect(() => computeIndicator(def, skipped, bars, 'America/New_York')).toThrow(refusal);
    for (const zone of [undefined, 'UTC', 'Asia/Tokyo']) {
      expect(() => def.create(skipped, zone), String(zone)).not.toThrow();
      expect(computeIndicator(def, skipped, bars, zone), String(zone)).toEqual(computeIndicator(def, {}, bars));
    }
  });

  it('is refused with a default that is no date and time, and with a field of another kind of setting', () => {
    const faults = (param: object) => checkDescriptor(made(param));
    const written = '.params[1].default: must be a date and time written as 2026-01-31 09:30';
    expect(faults({...from, default: '2026-02-30 09:30'})).toEqual([expect.stringContaining('.params[1].default: 2026-02-30 09:30 is not a date and time that exists')]);
    expect(faults({...from, default: '2026-10-01'})).toEqual([expect.stringContaining(".params[1].default: '2026-10-01' is not a date and time written as 2026-01-31 09:30")]);
    for (const given of [20261001, null, true]) expect(faults({...from, default: given}), String(given)).toEqual([expect.stringContaining(written)]);
    expect(faults({key: 'from', label: 'From', type: 'time'})).toEqual([expect.stringContaining(written)]);
    for (const field of ['min', 'max', 'step', 'options']) expect(faults({...from, [field]: 1}), field).toEqual([expect.stringContaining(`.params[1].${field}: is not a known field`)]);
    expect(faults({...from, type: 'date'})).toEqual([expect.stringContaining(".params[1].type: must be 'integer', 'number', 'choice' or 'time'")]);
  });

  it('is not a number: a rule cannot name it, and a line is not drawn ahead of its bar by it', () => {
    expect(checkDescriptor({...made(), rules: [{less: ['period', 'from']}]} as IndicatorDescriptor)).toEqual([expect.stringContaining('from names no numeric parameter')]);
    expect(checkDescriptor({...made(), outputs: [{...sma.outputs[0]!, ahead: '$from'}]} as IndicatorDescriptor)).toEqual([expect.stringContaining('names no whole-number parameter')]);
  });
});

describe('the bars a class is given', () => {
  it('each have the instant the bar opened, in UTC seconds, with the rest of the bar', () => {
    const sma = indicators().find(d => d.id === 'sma')!;
    const seen: BarInput[] = [];
    const def: IndicatorDef = {...sma, create: () => bar => (seen.push(bar), null)};
    computeIndicator(def, {}, bars);
    expect(seen.map(b => b.time)).toEqual(bars.t);
    expect(seen[7]).toEqual({open: bars.o[7], high: bars.h[7], low: bars.l[7], close: bars.c[7], volume: bars.v[7], day: bars.d[7], time: 7 * 3600});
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
