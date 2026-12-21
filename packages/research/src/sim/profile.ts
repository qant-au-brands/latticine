/**
 * An execution profile: how the simulator fills orders. Written as data
 * (`profiles/*.json`, schema `schemas/profile.schema.json`), so a run's assumptions can be
 * read, compared and changed without touching code.
 */

export const PRICE_BASES = ['bid', 'mid'] as const;
export type PriceBasis = (typeof PRICE_BASES)[number];

export const AMBIGUITY_RULES = ['pessimistic', 'optimistic', 'shortest', 'nearest', 'random'] as const;
export type AmbiguityRule = (typeof AMBIGUITY_RULES)[number];

export const FLAT_POINTS = ['never', 'weekEnd', 'dayEnd', 'everyStop'] as const;
export type FlatPoint = (typeof FLAT_POINTS)[number];

/** One instrument's costs, each in its price units per unit of size. */
export interface CostRow {
  /** A regular expression matched against the symbol, ignoring case. */
  symbols: string;
  /** The ask less the bid. */
  spread: number;
  /** Lost on each market, stop and forced fill. */
  slippage: number;
  /** Charged on each fill. */
  commission: number;
  /** Per calendar day held over a trading day's end; negative is paid to the position. */
  financing: {long: number; short: number};
}

export interface Profile {
  id: string;
  name: string;
  description?: string;
  prices: PriceBasis;
  ambiguity: AmbiguityRule;
  finerBars: boolean;
  flat: FlatPoint;
  flatMinutesBefore: number;
  costs: CostRow[];
}

const ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const FIELDS = new Set(['$schema', 'id', 'name', 'description', 'prices', 'ambiguity', 'finerBars', 'flat', 'flatMinutesBefore', 'costs']);
const COST_FIELDS = new Set(['symbols', 'spread', 'slippage', 'commission', 'financing']);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The schema's rules, checked by hand so no validator library is needed. Returns the faults found. */
export function profileFaults(p: unknown, where = 'profile'): string[] {
  const faults: string[] = [];
  const fault = (path: string, message: string) => faults.push(`${where}${path}: ${message}`);
  if (!isObject(p)) return [`${where}: not an object`];

  for (const k of Object.keys(p)) if (!FIELDS.has(k)) fault(`.${k}`, 'is not a known field');
  if (p.$schema !== undefined && typeof p.$schema !== 'string') fault('.$schema', 'must be text');
  if (typeof p.id !== 'string' || !ID.test(p.id)) fault('.id', 'must be lower case words joined by hyphens');
  if (typeof p.name !== 'string' || !p.name) fault('.name', 'must be a name');
  if (p.description !== undefined && typeof p.description !== 'string') fault('.description', 'must be text');
  if (!PRICE_BASES.includes(p.prices as PriceBasis)) fault('.prices', `must be one of ${PRICE_BASES.join(', ')}`);
  if (!AMBIGUITY_RULES.includes(p.ambiguity as AmbiguityRule)) fault('.ambiguity', `must be one of ${AMBIGUITY_RULES.join(', ')}`);
  if (typeof p.finerBars !== 'boolean') fault('.finerBars', 'must be true or false');
  if (!FLAT_POINTS.includes(p.flat as FlatPoint)) fault('.flat', `must be one of ${FLAT_POINTS.join(', ')}`);
  if (!Number.isInteger(p.flatMinutesBefore) || (p.flatMinutesBefore as number) < 0 || (p.flatMinutesBefore as number) > 1440) {
    fault('.flatMinutesBefore', 'must be a whole number from 0 to 1440');
  }

  if (!Array.isArray(p.costs) || p.costs.length === 0) fault('.costs', 'must list at least one row');
  else
    p.costs.forEach((row: unknown, i) => {
      const at = `.costs[${i}]`;
      if (!isObject(row)) return fault(at, 'must be an object');
      for (const k of Object.keys(row)) if (!COST_FIELDS.has(k)) fault(`${at}.${k}`, 'is not a known field');
      if (typeof row.symbols !== 'string' || !row.symbols) fault(`${at}.symbols`, 'must be a pattern');
      else {
        try {
          new RegExp(row.symbols, 'i');
        } catch {
          fault(`${at}.symbols`, `${row.symbols} is not a regular expression`);
        }
      }
      for (const k of ['spread', 'slippage', 'commission'] as const) {
        if (!isNumber(row[k]) || row[k] < 0) fault(`${at}.${k}`, 'must be a number at least 0');
      }
      const f = row.financing;
      if (!isObject(f)) fault(`${at}.financing`, 'must give long and short');
      else {
        for (const k of Object.keys(f)) if (k !== 'long' && k !== 'short') fault(`${at}.financing.${k}`, 'is not a known field');
        if (!isNumber(f.long)) fault(`${at}.financing.long`, 'must be a number');
        if (!isNumber(f.short)) fault(`${at}.financing.short`, 'must be a number');
      }
    });
  return faults;
}

/** A profile from parsed JSON, or an error listing every fault. */
export function parseProfile(json: unknown): Profile {
  const faults = profileFaults(json);
  if (faults.length) throw new Error(faults.join('\n'));
  const {$schema: _, ...profile} = json as Profile & {$schema?: string};
  return profile;
}

/** The first cost row whose pattern matches the symbol. */
export function costsFor(profile: Profile, symbol: string): CostRow {
  const row = profile.costs.find(r => new RegExp(r.symbols, 'i').test(symbol));
  if (!row) throw new Error(`profile ${profile.id} has no cost row for ${symbol}`);
  return row;
}
