import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {AMBIGUITY_RULES, costsFor, FLAT_POINTS, parseProfile, PRICE_BASES, type Profile, profileFaults} from '../src/index.ts';

const repo = new URL('../../../', import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, repo), 'utf8')) as Record<string, unknown>;
const plain = () => read('profiles/default.json');

describe('execution profiles', () => {
  it('loads the plain default: bid prices, decided against the account, no forced exits, every cost 0', () => {
    const p = parseProfile(plain());
    expect(p).toMatchObject({id: 'default', prices: 'bid', ambiguity: 'pessimistic', finerBars: true, flat: 'never', flatMinutesBefore: 0});
    expect(p.costs).toEqual([{symbols: '.*', spread: 0, slippage: 0, commission: 0, financing: {long: 0, short: 0}}]);
    expect('$schema' in p).toBe(false);
  });

  it('agrees with the schema on the required fields and the allowed values', () => {
    const schema = read('schemas/profile.schema.json') as {required: string[]; properties: Record<string, {enum?: string[]}>; $defs: {costs: {required: string[]}}};
    for (const field of schema.required) {
      const p = plain();
      delete p[field];
      expect(profileFaults(p).some(f => f.startsWith(`profile.${field}:`)), field).toBe(true);
    }
    for (const field of schema.$defs.costs.required) {
      const p = plain();
      delete (p.costs as Record<string, unknown>[])[0]![field];
      expect(profileFaults(p).some(f => f.startsWith(`profile.costs[0].${field}:`)), field).toBe(true);
    }
    expect(schema.properties.prices!.enum).toEqual([...PRICE_BASES]);
    expect(schema.properties.ambiguity!.enum).toEqual([...AMBIGUITY_RULES]);
    expect(schema.properties.flat!.enum).toEqual([...FLAT_POINTS]);
  });

  it('names the path of each fault', () => {
    const p = plain();
    p.prices = 'ask';
    p.flatMinutesBefore = 2000;
    p.colour = 'blue';
    p.costs = [
      {symbols: '^XAU', spread: -1, slippage: 0, commission: 0, financing: {long: 0, short: 'x'}},
      {symbols: '(', spread: 0, slippage: 0, commission: 0, financing: {long: 0, short: 0, weekend: 3}},
    ];
    expect(profileFaults(p)).toEqual([
      'profile.colour: is not a known field',
      'profile.prices: must be one of bid, mid',
      'profile.flatMinutesBefore: must be a whole number from 0 to 1440',
      'profile.costs[0].spread: must be a number at least 0',
      'profile.costs[0].financing.short: must be a number',
      'profile.costs[1].symbols: ( is not a regular expression',
      'profile.costs[1].financing.weekend: is not a known field',
    ]);
    expect(() => parseProfile(p)).toThrow('profile.prices: must be one of bid, mid');
  });

  it('takes the first cost row that matches the symbol, and refuses a symbol none matches', () => {
    const p: Profile = {
      ...parseProfile(plain()),
      costs: [
        {symbols: '^XAU', spread: 0.3, slippage: 0.05, commission: 0, financing: {long: 0.2, short: 0.1}},
        {symbols: 'USD$', spread: 0.0001, slippage: 0, commission: 0, financing: {long: 0, short: 0}},
      ],
    };
    expect(costsFor(p, 'XAUUSD').spread).toBe(0.3);
    expect(costsFor(p, 'audusd').spread).toBe(0.0001);
    expect(() => costsFor(p, 'EURGBP')).toThrow('profile default has no cost row for EURGBP');
  });
});
