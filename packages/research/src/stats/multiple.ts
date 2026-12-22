/**
 * Corrections for testing many things at once. Each takes raw p-values in any order and
 * returns adjusted p-values in the same order; a hypothesis is rejected at level q when its
 * adjusted value is at most q.
 */

function check(p: readonly number[]): void {
  for (const x of p) if (!(x >= 0 && x <= 1)) throw new Error(`not a p-value: ${x}`);
}

/** Bonferroni: each p-value times the number of tests, capped at 1. Controls the family-wise error rate. */
export function bonferroni(p: readonly number[]): number[] {
  check(p);
  return p.map(x => Math.min(1, x * p.length));
}

/**
 * Benjamini-Hochberg (1995): with the p-values sorted, the adjusted value of the k-th smallest
 * is the minimum over j >= k of (m / j) p_(j), capped at 1. Controls the false discovery rate.
 */
export function benjaminiHochberg(p: readonly number[]): number[] {
  check(p);
  const m = p.length;
  const order = p.map((_, i) => i).sort((a, b) => p[a]! - p[b]! || a - b);
  const out = new Array<number>(m);
  let running = 1;
  for (let rank = m; rank >= 1; rank--) {
    const i = order[rank - 1]!;
    running = Math.min(running, (p[i]! * m) / rank);
    out[i] = Math.min(1, running);
  }
  return out;
}

/**
 * Single-step max-T (Westfall and Young, 1993, "Resampling-Based Multiple Testing"): family-wise
 * adjusted p-values from simulated statistics. `nulls[k]` holds figure k's statistic in each
 * simulation, and entry b of every figure comes from the same simulation, so the adjustment
 * keeps whatever correlation the figures have. Each figure is standardised by its own simulated
 * mean and spread; the adjusted value of figure k is the share of simulations whose largest
 * |z| over the family is at least figure k's observed |z|, counted as `permutationP` counts.
 * Standardising lets a figure with a narrow null pass beside figures with wide ones. Simulated
 * values that are not finite are skipped, and a simulation with no finite value for any figure
 * is not counted. A figure whose observed value is not a number has no adjusted value (NaN).
 */
export function maxTAdjusted(observed: readonly number[], nulls: readonly ArrayLike<number>[]): number[] {
  const m = observed.length;
  if (nulls.length !== m) throw new Error(`${m} figures but ${nulls.length} sets of simulated values`);
  if (m === 0) return [];
  const sims = nulls[0]!.length;
  if (sims < 1) throw new Error('no simulations');
  const centre = new Float64Array(m);
  const spread = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const x = nulls[k]!;
    if (x.length !== sims) throw new Error('every figure needs the same number of simulations');
    let n = 0;
    let s = 0;
    for (let b = 0; b < sims; b++) {
      if (Number.isFinite(x[b]!)) {
        s += x[b]!;
        n++;
      }
    }
    const mu = n ? s / n : 0;
    let ss = 0;
    for (let b = 0; b < sims; b++) if (Number.isFinite(x[b]!)) ss += (x[b]! - mu) ** 2;
    centre[k] = mu;
    spread[k] = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
  }
  const z = (k: number, v: number) => {
    const d = Math.abs(v - centre[k]!);
    return spread[k]! > 0 ? d / spread[k]! : d === 0 ? 0 : Infinity;
  };
  const largest = new Float64Array(sims).fill(-Infinity);
  for (let k = 0; k < m; k++) {
    const x = nulls[k]!;
    for (let b = 0; b < sims; b++) {
      if (!Number.isFinite(x[b]!)) continue;
      const v = z(k, x[b]!);
      if (v > largest[b]!) largest[b] = v;
    }
  }
  largest.sort();
  // Simulations that gave no figure a value sort first, at minus infinity, and leave the count.
  let empty = 0;
  while (empty < sims && largest[empty] === -Infinity) empty++;
  return observed.map((o, k) => {
    if (Number.isNaN(o)) return NaN;
    const t = z(k, o);
    // How many simulated maxima are at least t: everything from the first index holding >= t.
    let lo = 0;
    let hi = sims;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (largest[mid]! >= t) hi = mid;
      else lo = mid + 1;
    }
    return (sims - lo + 1) / (sims - empty + 1);
  });
}

/** How many adjusted p-values are at most q. */
export function rejected(adjusted: readonly number[], q: number): number {
  return adjusted.filter(x => x <= q).length;
}
