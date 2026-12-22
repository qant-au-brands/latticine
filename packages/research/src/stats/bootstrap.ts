import type {Rng} from './rng.ts';

/**
 * Block bootstraps for series where neighbouring values depend on each other. Each returns
 * the indices of a resampled series of the same length; gather the values with `take`.
 */

/**
 * The stationary bootstrap (Politis and Romano, 1994). Blocks of random, geometrically
 * distributed length with mean `meanBlock`, each from a random start, wrapping round the end.
 */
export function stationaryIndices(n: number, meanBlock: number, rng: Rng): Int32Array {
  if (n < 1) throw new Error('nothing to resample');
  if (!(meanBlock >= 1)) throw new Error(`the mean block length must be at least 1, not ${meanBlock}`);
  const p = 1 / meanBlock;
  const out = new Int32Array(n);
  out[0] = rng.below(n);
  for (let i = 1; i < n; i++) out[i] = rng.nextF64() < p ? rng.below(n) : (out[i - 1]! + 1) % n;
  return out;
}

/**
 * The circular block bootstrap (Politis and Romano, 1992). Blocks of fixed length `block`,
 * each from a random start, wrapping round the end; the last block is cut to fit.
 */
export function circularIndices(n: number, block: number, rng: Rng): Int32Array {
  if (n < 1) throw new Error('nothing to resample');
  if (!Number.isInteger(block) || block < 1) throw new Error(`the block length must be a whole number of at least 1, not ${block}`);
  const out = new Int32Array(n);
  for (let i = 0; i < n; i += block) {
    const start = rng.below(n);
    for (let j = 0; j < block && i + j < n; j++) out[i + j] = (start + j) % n;
  }
  return out;
}

export function take(x: ArrayLike<number>, index: Int32Array): Float64Array {
  const out = new Float64Array(index.length);
  for (let i = 0; i < index.length; i++) out[i] = x[index[i]!]!;
  return out;
}

/** Sample autocovariance at lag k, divided by n, about the sample mean. */
export function autocovariance(x: ArrayLike<number>, k: number): number {
  const n = x.length;
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i]!;
  m /= n;
  let s = 0;
  for (let t = 0; t + k < n; t++) s += (x[t]! - m) * (x[t + k]! - m);
  return s / n;
}

/**
 * The exact variance of the mean of a circular block bootstrap sample, when `block` divides
 * n: each of the n/block blocks is an independent draw of one of the n circular block means,
 * whose average is the sample mean, so the variance is var(block means) / (n / block).
 */
export function circularMeanVariance(x: ArrayLike<number>, block: number): number {
  const n = x.length;
  if (n % block !== 0) throw new Error('the block length must divide the series length');
  let total = 0;
  for (let i = 0; i < n; i++) total += x[i]!;
  const xbar = total / n;
  let s = 0;
  for (let start = 0; start < n; start++) {
    let b = 0;
    for (let j = 0; j < block; j++) b += x[(start + j) % n]!;
    s += (b / block - xbar) ** 2;
  }
  return s / n / (n / block);
}

/**
 * The same variance by the Bartlett-weighted sum of circular autocovariances,
 * (1/n) * sum over |k| < block of (1 - |k|/block) * C(k), with C(k) = (1/n) sum_t
 * (x_t - xbar)(x_{t+k mod n} - xbar). The two agree exactly (Kunsch, 1989; Lahiri, 2003).
 */
export function circularMeanVarianceBartlett(x: ArrayLike<number>, block: number): number {
  const n = x.length;
  let total = 0;
  for (let i = 0; i < n; i++) total += x[i]!;
  const xbar = total / n;
  let s = 0;
  for (let k = -(block - 1); k <= block - 1; k++) {
    let c = 0;
    for (let t = 0; t < n; t++) c += (x[t]! - xbar) * (x[(((t + k) % n) + n) % n]! - xbar);
    s += (1 - Math.abs(k) / block) * (c / n);
  }
  return s / n;
}

/**
 * The variance of the mean of a stationary bootstrap sample (Politis and Romano, 1994,
 * Lemma 1): (1/n) [R(0) + 2 sum over i = 1..n-1 of c(i) R(i)], with
 * c(i) = (1 - i/n) q^i + (i/n) q^(n-i), q = 1 - 1/meanBlock, and R the sample autocovariance.
 */
export function stationaryMeanVariance(x: ArrayLike<number>, meanBlock: number): number {
  const n = x.length;
  const q = 1 - 1 / meanBlock;
  let s = autocovariance(x, 0);
  for (let i = 1; i < n; i++) {
    const c = (1 - i / n) * q ** i + (i / n) * q ** (n - i);
    if (c < 1e-15) continue;
    s += 2 * c * autocovariance(x, i);
  }
  return s / n;
}

export interface BlockLength {
  /** Mean block length for the stationary bootstrap. */
  stationary: number;
  /** Block length for the circular block bootstrap. */
  circular: number;
  /** The bandwidth M the estimate used. */
  bandwidth: number;
}

/**
 * The block length that minimises the mean squared error of the bootstrap variance of the
 * mean (Politis and White, 2004, with the correction of Patton, Politis and White, 2009).
 *
 * The bandwidth M is twice the smallest lag m of 1 or more after which K = max(5, sqrt(log10 n))
 * autocorrelations in a row are all smaller than 2 sqrt(log10 n / n) in size; it is at most
 * ceil(sqrt(n)) + K. The search starts at lag 1 and not at lag 0: from lag 0, a series with no
 * dependence got a bandwidth of 1, where the window gives lag 1 no weight, and so a block of
 * exactly 1 whatever its first autocorrelation was. With the flat-top window w(t) = 1 for |t| <= 1/2 and 2(1 - |t|) up to 1,
 * G = sum over |k| <= M of w(k/M) |k| R(k) and g = sum over |k| <= M of w(k/M) R(k); then
 * b = (2 G^2 / D)^(1/3) n^(1/3) with D = 2 g^2 (stationary) or (4/3) g^2 (circular),
 * each at most min(3 sqrt(n), n / 3).
 */
export function optimalBlockLength(x: ArrayLike<number>): BlockLength {
  const n = x.length;
  if (n < 10) throw new Error('too few values to choose a block length');
  const K = Math.max(5, Math.ceil(Math.sqrt(Math.log10(n))));
  const mMax = Math.ceil(Math.sqrt(n)) + K;
  const bMax = Math.ceil(Math.min(3 * Math.sqrt(n), n / 3));
  const critical = 2 * Math.sqrt(Math.log10(n) / n);
  const R: number[] = [];
  for (let k = 0; k <= mMax + K; k++) R.push(autocovariance(x, k));

  let mHat = -1;
  for (let m = 1; m <= mMax && mHat < 0; m++) {
    let quiet = true;
    for (let j = 1; j <= K && quiet; j++) if (Math.abs(R[m + j]! / R[0]!) >= critical) quiet = false;
    if (quiet) mHat = m;
  }
  const M = mHat < 0 ? mMax : Math.min(2 * mHat, mMax);

  let G = 0;
  let g = R[0]!;
  for (let k = 1; k <= M; k++) {
    const t = k / M;
    const w = t <= 0.5 ? 1 : 2 * (1 - t);
    G += 2 * w * k * R[k]!;
    g += 2 * w * R[k]!;
  }
  const scale = Math.cbrt(n);
  const stationary = Math.min(Math.cbrt((2 * G * G) / (2 * g * g)) * scale, bMax);
  const circular = Math.min(Math.cbrt((2 * G * G) / ((4 / 3) * g * g)) * scale, bMax);
  return {stationary: Math.max(1, stationary), circular: Math.max(1, circular), bandwidth: M};
}
