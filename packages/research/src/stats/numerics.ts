/**
 * ln Gamma(x) by the Lanczos approximation with g = 7 and nine coefficients; the reflection
 * formula Gamma(x) Gamma(1 - x) = pi / sin(pi x) below 0.5.
 */
const LANCZOS = [
  0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905,
  -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
];
const LN_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);

export function lnGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  x -= 1;
  let a = LANCZOS[0]!;
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i]! / (x + i);
  return LN_SQRT_2PI + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** The continued fraction for the incomplete beta function, evaluated by Lentz's method. */
function betaFraction(x: number, a: number, b: number): number {
  const TINY = 1e-300;
  const EPS = 3e-14;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a - 1 + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + 1 + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** The regularised incomplete beta function I_x(a, b). */
export function incBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - incBeta(1 - x, b, a);
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return (front * betaFraction(x, a, b)) / a;
}

/** The p quantile of the Beta(a, b) distribution, by bisection to 1e-12. */
export function betaQuantile(p: number, a: number, b: number): number {
  let lo = 0;
  let hi = 1;
  while (hi - lo > 1e-12) {
    const mid = 0.5 * (lo + hi);
    if (incBeta(mid, a, b) < p) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** P(X <= k) for X ~ Binomial(n, p). */
export function binomialCdf(k: number, n: number, p: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  return incBeta(1 - p, n - k, k + 1);
}

/** Mean of the finite values. */
export function mean(x: ArrayLike<number>): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i < x.length; i++) {
    if (Number.isFinite(x[i]!)) {
      s += x[i]!;
      n++;
    }
  }
  return n ? s / n : NaN;
}

/** The q quantile of the finite values, by linear interpolation between order statistics. */
export function quantile(x: ArrayLike<number>, q: number): number {
  return sortedQuantile(Array.from(x).filter(Number.isFinite).sort((a, b) => a - b), q);
}

/** `quantile` for values already sorted ascending and all finite, so several can be read from one sort. */
export function sortedQuantile(v: ArrayLike<number>, q: number): number {
  if (v.length === 0) return NaN;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  return v[lo]! + (v[Math.min(lo + 1, v.length - 1)]! - v[lo]!) * (pos - lo);
}

/**
 * The sum of each window of `size` values, carried from one window to the next: the oldest
 * value is taken out and the newest put in, so the cost does not grow with the window. A window
 * holding an unknown value (NaN), or not yet full, is NaN.
 *
 * A plain running total would drift, and would lose for good any small value that had shared a
 * window with a huge one. So what rounding drops from the total is kept beside it and added back
 * (Neumaier's form of Kahan's summation), which keeps a total carried over any number of bars as
 * good as one added afresh. Infinite values are counted, not added, since taking one out again
 * would leave nothing. A total too large to hold is added the plain way, window by window.
 */
export function rollingSum(values: ArrayLike<number>, size: number): Float64Array {
  const n = values.length;
  const out = new Float64Array(n).fill(NaN);
  let total = 0;
  let dropped = 0; // what rounding has dropped from the total
  let up = 0; // how many of the window's values are +Infinity
  let down = 0; // and how many -Infinity
  let known = 0; // the first index after the last unknown value
  let carried = false; // the total describes the window that ended on the bar before
  const put = (v: number, sign: 1 | -1) => {
    if (v === Infinity) up += sign;
    else if (v === -Infinity) down += sign;
    else {
      const term = sign * v;
      const next = total + term;
      dropped += Math.abs(total) >= Math.abs(term) ? total - next + term : term - next + total;
      total = next;
    }
  };
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(values[i]!)) {
      known = i + 1;
      carried = false;
      continue;
    }
    const start = i - size + 1;
    if (start < known) continue;
    if (carried) {
      put(values[start - 1]!, -1);
      put(values[i]!, 1);
    } else {
      total = dropped = up = down = 0;
      for (let j = start; j <= i; j++) put(values[j]!, 1);
      carried = true;
    }
    if (up > 0 || down > 0) out[i] = up > 0 && down > 0 ? NaN : up > 0 ? Infinity : -Infinity;
    else if (Number.isFinite(total)) out[i] = total + dropped;
    else {
      // The finite values overflow: this window, added from its start as it always was.
      let plain = 0;
      for (let j = start; j <= i; j++) plain += values[j]!;
      out[i] = plain;
      carried = false;
    }
  }
  return out;
}
