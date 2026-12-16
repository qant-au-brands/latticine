import {autocovariance} from './bootstrap.ts';

/** An autoregression x_t - mean = sum over k of phi_k (x_{t-k} - mean) + e_t. */
export interface ARFit {
  /** The order chosen, the number of coefficients. */
  order: number;
  mean: number;
  /** phi_1 to phi_order. */
  coefficients: number[];
  /** The variance of e_t the fit implies. */
  variance: number;
  /** The criterion for each order tried, from 0. */
  aic: number[];
}

/**
 * Fits an autoregression by the Yule-Walker equations, solved order by order with the
 * Levinson-Durbin recursion on the sample autocovariances (divided by n, so the fit is always
 * stationary). The order is the one from 0 to `maxOrder` with the smallest
 * AIC = n ln(variance) + 2 order (Akaike, 1974), unless `order` fixes it.
 */
export function fitAR(x: ArrayLike<number>, maxOrder = 10, order?: number): ARFit {
  const n = x.length;
  if (n < 2 * maxOrder + 2) throw new Error(`too few values (${n}) for an autoregression up to order ${maxOrder}`);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i]!;
  mean /= n;
  const r: number[] = [];
  for (let k = 0; k <= maxOrder; k++) r.push(autocovariance(x, k));
  if (!(r[0]! > 0)) return {order: 0, mean, coefficients: [], variance: 0, aic: [-Infinity]};

  // phi[p] holds the order-p coefficients; v[p] the order-p variance.
  const phi: number[][] = [[]];
  const v: number[] = [r[0]!];
  for (let p = 1; p <= maxOrder; p++) {
    const prev = phi[p - 1]!;
    let num = r[p]!;
    for (let k = 1; k < p; k++) num -= prev[k - 1]! * r[p - k]!;
    const reflection = num / v[p - 1]!;
    const next = prev.map((c, k) => c - reflection * prev[p - 2 - k]!);
    next.push(reflection);
    phi.push(next);
    v.push(v[p - 1]! * (1 - reflection * reflection));
  }
  const aic = v.map((variance, p) => n * Math.log(variance) + 2 * p);
  let chosen = 0;
  if (order !== undefined) {
    if (!Number.isInteger(order) || order < 0 || order > maxOrder) throw new Error(`the order must be a whole number from 0 to ${maxOrder}`);
    chosen = order;
  } else for (let p = 1; p <= maxOrder; p++) if (aic[p]! < aic[chosen]!) chosen = p;
  return {order: chosen, mean, coefficients: phi[chosen]!, variance: v[chosen]!, aic};
}

/**
 * The fitted shocks: e_t = x_t - mean - sum over k of phi_k (x_{t-k} - mean), with the sum cut
 * short at the start of the series, so that `arRebuild` with every sign kept gives x back.
 */
export function arResiduals(x: ArrayLike<number>, fit: ARFit): Float64Array {
  const out = new Float64Array(x.length);
  const {mean, coefficients: phi} = fit;
  for (let t = 0; t < x.length; t++) {
    let e = x[t]! - mean;
    for (let k = 1; k <= phi.length && k <= t; k++) e -= phi[k - 1]! * (x[t - k]! - mean);
    out[t] = e;
  }
  return out;
}

/**
 * A series from the fitted model with each shock in its own place and its sign set by
 * `sign(t)`, +1 or -1: x*_t = mean + sum over k of phi_k (x*_{t-k} - mean) + sign(t) e_t.
 * Keeping each shock's size and place keeps the series' changing volatility; only the
 * direction of each shock is redrawn (the wild bootstrap of Wu, 1986, and Liu, 1988).
 */
export function arRebuild(residuals: ArrayLike<number>, fit: ARFit, sign: (t: number) => number): Float64Array {
  const out = new Float64Array(residuals.length);
  const {mean, coefficients: phi} = fit;
  for (let t = 0; t < residuals.length; t++) {
    let x = mean + sign(t) * residuals[t]!;
    for (let k = 1; k <= phi.length && k <= t; k++) x += phi[k - 1]! * (out[t - k]! - mean);
    out[t] = x;
  }
  return out;
}
