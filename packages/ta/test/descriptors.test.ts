import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import * as library from 'trading-signals';
import {titleCase} from '@latticine/core';
import {checkDescriptor, computeIndicator, defaultParams, INDICATORS, instantiate} from '../src/index.ts';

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
    expect(INDICATORS.length).toBeGreaterThan(0);
  });

  for (const def of INDICATORS) {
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

  it('names every indicator, setting and output in Title Case', () => {
    const wrong = INDICATORS.flatMap(d => [d.name, ...d.params.map(p => p.label), ...d.outputs.map(o => o.label)].filter(text => titleCase(text) !== text).map(text => `${d.id}: ${text}`));
    expect(wrong).toEqual([]);
    expect(INDICATORS).toHaveLength(159);
  });

  it('covers every indicator class in the vendored library, or says why not', () => {
    const named = new Set(INDICATORS.map(d => d.descriptor.class));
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
  });

  it('lets the perfect equity curve alone look ahead, by one bar, and only in its position', () => {
    const ahead = INDICATORS.flatMap(d => d.outputs.filter(o => o.lookAhead).map(o => `${d.id}.${o.key} by ${o.lookAhead}`));
    expect(ahead).toEqual(['perfect-equity.position by 1']);
  });
});
