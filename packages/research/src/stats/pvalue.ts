import {binomialCdf} from './numerics.ts';

/**
 * The permutation p-value from `m` random rearrangements, `atLeast` of which gave a statistic
 * at least as extreme as the one observed: (atLeast + 1) / (m + 1). It counts the observed
 * arrangement as one of the possibilities, so it is never zero and never understates the
 * evidence (Phipson and Smyth, 2010).
 */
export function permutationP(atLeast: number, m: number): number {
  if (!Number.isInteger(atLeast) || !Number.isInteger(m) || atLeast < 0 || atLeast > m) {
    throw new Error(`need 0 <= atLeast <= m, whole numbers; got ${atLeast} of ${m}`);
  }
  return (atLeast + 1) / (m + 1);
}

/**
 * The permutation p-value for an observed statistic against the statistics from the
 * rearrangements. An observed value that is not a number has no p-value (NaN), and a
 * rearrangement that gave none is not counted, on either side of the fraction.
 */
export function permutationPFrom(observed: number, nulls: ArrayLike<number>, side: 'greater' | 'less' | 'both' = 'greater'): number {
  if (Number.isNaN(observed)) return NaN;
  let count = 0;
  let m = 0;
  for (let i = 0; i < nulls.length; i++) {
    const v = nulls[i]!;
    if (Number.isNaN(v)) continue;
    m++;
    if (side === 'greater' ? v >= observed : side === 'less' ? v <= observed : Math.abs(v) >= Math.abs(observed)) count++;
  }
  return permutationP(count, m);
}

/**
 * The two-sided permutation p-value by equal tails: twice the smaller of the two one-sided
 * values (each counted as `permutationP` counts it), capped at 1. Unlike comparing sizes, it
 * needs no assumption that the simulated statistics centre on zero, so it suits a null that
 * expects an effect of its own. Its smallest value is 2 / (m + 1). As in `permutationPFrom`, an
 * observed value that is not a number has no p-value and a simulation that gave none is not
 * counted.
 */
export function twoSidedP(observed: number, nulls: ArrayLike<number>): number {
  if (Number.isNaN(observed)) return NaN;
  let above = 0;
  let below = 0;
  let m = 0;
  for (let i = 0; i < nulls.length; i++) {
    const v = nulls[i]!;
    if (Number.isNaN(v)) continue;
    m++;
    if (v >= observed) above++;
    if (v <= observed) below++;
  }
  return Math.min(1, 2 * Math.min(permutationP(above, m), permutationP(below, m)));
}

/**
 * The exact p-value when the `m` rearrangements are drawn with replacement from `mt + 1`
 * equally likely ones (Phipson and Smyth, 2010, equation 1):
 * pe = 1/(mt + 1) * sum over bt = 0..mt of F(b; m, (bt + 1)/(mt + 1)), F the binomial CDF.
 */
export function exactPermutationP(atLeast: number, m: number, mt: number): number {
  let s = 0;
  for (let bt = 0; bt <= mt; bt++) s += binomialCdf(atLeast, m, (bt + 1) / (mt + 1));
  return s / (mt + 1);
}
