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

/** How many adjusted p-values are at most q. */
export function rejected(adjusted: readonly number[], q: number): number {
  return adjusted.filter(x => x <= q).length;
}
