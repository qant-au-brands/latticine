import {betaQuantile} from './numerics.ts';

/**
 * The exact (Clopper-Pearson, 1934) confidence interval for a proportion after `x` successes
 * in `n` trials: the Beta(x, n - x + 1) quantile at (1 - level)/2 and the Beta(x + 1, n - x)
 * quantile at (1 + level)/2, with 0 and 1 at the ends. It covers the true proportion at least
 * `level` of the time, whatever that proportion is.
 */
export function clopperPearson(x: number, n: number, level = 0.95): [number, number] {
  if (!Number.isInteger(x) || !Number.isInteger(n) || n < 1 || x < 0 || x > n) {
    throw new Error(`need whole numbers with 0 <= x <= n and n >= 1; got ${x} of ${n}`);
  }
  const alpha = 1 - level;
  const lower = x === 0 ? 0 : betaQuantile(alpha / 2, x, n - x + 1);
  const upper = x === n ? 1 : betaQuantile(1 - alpha / 2, x + 1, n - x);
  return [lower, upper];
}
