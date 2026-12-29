/*
 * How two series move together, each measure over one window of equal-length values with no
 * unknowns. The expression functions (correl, spearman, kendall ...) run them over a rolling
 * window. A measure that has nothing to measure, because a window is flat, is NaN.
 */

type Values = ArrayLike<number>;

export function meanOf(v: Values): number {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i]!;
  return sum / v.length;
}

/** True when every value is the same. Checked directly, because a mean can miss a flat window by a rounding error. */
export function flat(v: Values): boolean {
  for (let i = 1; i < v.length; i++) if (v[i] !== v[0]) return false;
  return true;
}

const clamp1 = (r: number) => Math.min(1, Math.max(-1, r));

/** The sum of the products of each value's distance from its mean: n - 1 times the sample covariance. */
export function comoment(a: Values, b: Values): number {
  const ma = meanOf(a);
  const mb = meanOf(b);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i]! - ma) * (b[i]! - mb);
  return sum;
}

/**
 * The three sums Pearson's needs, {@link comoment} of a with b, of a with itself and of b with
 * itself, gathered together: each series is read twice, once for its mean and once for the
 * sums, where taking the three one by one reads them nine times. Each sum adds the same terms
 * in the same order, so it is the same number to the last digit.
 */
export function comoments(a: Values, b: Values): {ab: number; aa: number; bb: number} {
  return aboutMeans(a, meanOf(a), b, meanOf(b));
}

/** A function of its own, and the means too: with every loop in the one function they ran at a third of the speed. */
export function aboutMeans(a: Values, ma: number, b: Values, mb: number): {ab: number; aa: number; bb: number} {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    const da = a[i]! - ma;
    const db = b[i]! - mb;
    ab += da * db;
    aa += da * da;
    bb += db * db;
  }
  return {ab, aa, bb};
}

/** The sample covariance (divides by n - 1). */
export function covariance(a: Values, b: Values): number {
  return a.length < 2 ? NaN : comoment(a, b) / (a.length - 1);
}

/** Pearson's correlation: how close the pairs lie to a straight line, from -1 to 1. */
export function pearson(a: Values, b: Values): number {
  if (flat(a) || flat(b)) return NaN;
  const {ab, aa, bb} = comoments(a, b);
  return clamp1(ab / Math.sqrt(aa * bb));
}

/** Each value's rank from 1, lowest first; equal values share the average of their ranks. */
export function ranks(values: Values): Float64Array {
  const n = values.length;
  const order = Array.from({length: n}, (_, i) => i).sort((x, y) => values[x]! - values[y]!);
  const out = new Float64Array(n);
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && values[order[j + 1]!] === values[order[i]!]) j++;
    for (let k = i; k <= j; k++) out[order[k]!] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}

/** Spearman's rank correlation: Pearson's on the ranks, so any steady rise or fall scores 1 or -1, straight or not. */
export function spearman(a: Values, b: Values): number {
  return pearson(ranks(a), ranks(b));
}

/** Kendall's tau-b from the pair counts: concordant minus discordant over the pairs not tied, with ties in each series taken out. */
function tauB(score: number, tiesA: number, tiesB: number, n: number): number {
  const pairs = (n * (n - 1)) / 2;
  const scale = (pairs - tiesA) * (pairs - tiesB);
  return scale > 0 ? score / Math.sqrt(scale) : NaN;
}

/** Kendall's tau-b: of every pair of bars, how many move the same way in both series, less how many move opposite ways. */
export function kendall(a: Values, b: Values): number {
  let score = 0;
  let tiesA = 0;
  let tiesB = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      const da = Math.sign(a[j]! - a[i]!);
      const db = Math.sign(b[j]! - b[i]!);
      score += da * db;
      if (da === 0) tiesA++;
      if (db === 0) tiesB++;
    }
  }
  return tauB(score, tiesA, tiesB, a.length);
}

/**
 * Kendall's tau-b over each window of `size` values, the same as {@link kendall} on each window.
 * The pair counts are carried from one window to the next, dropping the oldest value's pairs and
 * adding the newest's, so each step costs `size` comparisons rather than `size` squared. A window
 * holding an unknown value is NaN.
 */
export function rollingKendall(a: Values, b: Values, size: number): Float64Array {
  const n = a.length;
  const out = new Float64Array(n).fill(NaN);
  let score = 0;
  let tiesA = 0;
  let tiesB = 0;
  let carried = false; // the counts describe the window that ended on the bar before
  let known = 0; // the first index after the last unknown value
  const pair = (i: number, j: number, sign: number) => {
    const da = Math.sign(a[j]! - a[i]!);
    const db = Math.sign(b[j]! - b[i]!);
    score += sign * da * db;
    if (da === 0) tiesA += sign;
    if (db === 0) tiesB += sign;
  };
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(a[i]!) || Number.isNaN(b[i]!)) {
      known = i + 1;
      carried = false;
      continue;
    }
    const start = i - size + 1;
    if (start < known) continue;
    if (carried) {
      for (let j = start; j < i; j++) pair(start - 1, j, -1);
      for (let j = start; j < i; j++) pair(j, i, 1);
    } else {
      score = tiesA = tiesB = 0;
      for (let x = start; x <= i; x++) for (let y = x + 1; y <= i; y++) pair(x, y, 1);
      carried = true;
    }
    out[i] = tauB(score, tiesA, tiesB, size);
  }
  return out;
}

/**
 * Distance correlation (Szekely, Rizzo and Bakirov, 2007), from 0 to 1. It is 0 only when the
 * two are independent, so it catches a link that is not a straight line, such as one series
 * moving with the size of the other's moves, which Pearson's can score as 0.
 *
 * Built from the pairwise distances within each series, double-centred; the sums are gathered
 * in one pass using dCov^2 = S/n^2 - 2 R/n^3 + A B/n^4, where S sums the products of the
 * distances, R the products of the row sums, and A and B are the total distances.
 */
export function distanceCorrelation(a: Values, b: Values): number {
  const n = a.length;
  const rowA = new Float64Array(n);
  const rowB = new Float64Array(n);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const da = Math.abs(a[i]! - a[j]!);
      const db = Math.abs(b[i]! - b[j]!);
      rowA[i] += da;
      rowA[j] += da;
      rowB[i] += db;
      rowB[j] += db;
      ab += 2 * da * db;
      aa += 2 * da * da;
      bb += 2 * db * db;
    }
  }
  let rowAB = 0;
  let rowAA = 0;
  let rowBB = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    rowAB += rowA[i]! * rowB[i]!;
    rowAA += rowA[i]! ** 2;
    rowBB += rowB[i]! ** 2;
    sumA += rowA[i]!;
    sumB += rowB[i]!;
  }
  const n2 = n * n;
  const dcov = (s: number, rows: number, x: number, y: number) => s / n2 - (2 * rows) / (n2 * n) + (x * y) / (n2 * n2);
  const scale = dcov(aa, rowAA, sumA, sumA) * dcov(bb, rowBB, sumB, sumB);
  if (!(scale > 0)) return NaN;
  return Math.min(1, Math.sqrt(Math.max(0, dcov(ab, rowAB, sumA, sumB)) / Math.sqrt(scale)));
}

/** The correlation of a and b with c held fixed: what is left of their link once each one's straight-line link to c is taken out. */
export function partialCorrelation(a: Values, b: Values, c: Values): number {
  const ab = pearson(a, b);
  const ac = pearson(a, c);
  const bc = pearson(b, c);
  const scale = (1 - ac * ac) * (1 - bc * bc);
  return scale > 0 ? clamp1((ab - ac * bc) / Math.sqrt(scale)) : NaN;
}

/**
 * The sample autocorrelation at a lag, as in time-series texts: the products of each value's and
 * the value `lag` earlier's distances from the window's one mean, over the sum of squares. It is
 * not quite Pearson's on the series and its lagged copy, which would give each part its own mean.
 */
export function autocorrelation(values: Values, lag: number): number {
  if (flat(values) || lag >= values.length) return NaN;
  const m = meanOf(values);
  let num = 0;
  let den = 0;
  for (let i = 0; i < values.length; i++) {
    den += (values[i]! - m) ** 2;
    if (i >= lag) num += (values[i]! - m) * (values[i - lag]! - m);
  }
  return num / den;
}

/** The straight rising line 0, 1, 2 ... of the length last asked for, kept so a rolling window does not build it again on every bar. */
let line = new Float64Array(0);

/** Pearson's correlation of the values with a straight rising line: 1 for a steady rise, -1 for a steady fall. */
export function trendCorrelation(values: Values): number {
  if (line.length !== values.length) line = Float64Array.from({length: values.length}, (_, i) => i);
  return pearson(values, line);
}

/**
 * The concordance correlation coefficient (Lin, 1989): how close the pairs lie to the line on
 * which the two are equal, where Pearson's asks only for some straight line. Twice the covariance
 * over the two variances plus the squared gap between the means, each dividing by n as the paper
 * has it. It is Pearson's made smaller by any difference in level or in spread, so it is never
 * further from 0, and 1 only when the two series are the same.
 */
export function concordance(a: Values, b: Values): number {
  if (flat(a) && flat(b) && a[0] === b[0]) return NaN;
  const ma = meanOf(a);
  const mb = meanOf(b);
  const {ab, aa, bb} = aboutMeans(a, ma, b, mb);
  return clamp1((2 * ab) / (aa + bb + a.length * (ma - mb) ** 2));
}

/** The middle value, or the mean of the middle two. */
function medianOf(v: Values): number {
  const sorted = Float64Array.from(v).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Quadrant correlation (Blomqvist, 1950): the share of pairs in which both values are on the
 * same side of their medians, less the share on opposite sides. A pair with a value at its
 * median counts as neither, so over an odd number of pairs it cannot reach 1. Only the sides
 * count, so one wild value moves it no more than any other.
 */
export function quadrantCorrelation(a: Values, b: Values): number {
  if (flat(a) || flat(b)) return NaN;
  const ma = medianOf(a);
  const mb = medianOf(b);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.sign(a[i]! - ma) * Math.sign(b[i]! - mb);
  return sum / a.length;
}

/** How many of the sorted values are below v, and how many are at most v. */
function countsIn(sorted: Float64Array, v: number): [below: number, atMost: number] {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  const below = lo;
  hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! <= v) lo = mid + 1;
    else hi = mid;
  }
  return [below, lo];
}

/**
 * The xi coefficient (Chatterjee, 2021): how far b is some function of a, of any shape. The
 * pairs are put in the order of a, and the measure is how little the rank of b then moves from
 * each pair to the next: near 0 when b has nothing to do with a, and towards 1 as b comes to
 * depend on a alone, whether along a line, a curve or a wave. It is not symmetric, and it can
 * fall a little below 0. This is the form for data with ties in b.
 *
 * The paper breaks ties in a at random. Here they keep the order of the bars, so that the same
 * window always gives the same number; with many equal values in a, a b that moves steadily
 * from bar to bar then scores higher than it would with them shuffled. NaN when b is flat, and
 * when a is: all ties, it has no order of its own to put the pairs in.
 */
export function xiCorrelation(a: Values, b: Values): number {
  const n = a.length;
  if (flat(a) || flat(b)) return NaN;
  const order = Array.from({length: n}, (_, i) => i).sort((x, y) => a[x]! - a[y]! || x - y);
  const sorted = Float64Array.from(b).sort();
  let moves = 0;
  let spread = 0;
  let before = 0;
  for (let k = 0; k < n; k++) {
    const [below, atMost] = countsIn(sorted, b[order[k]!]!);
    if (k > 0) moves += Math.abs(atMost - before);
    before = atMost;
    const atLeast = n - below;
    spread += atLeast * (n - atLeast);
  }
  return 1 - (n * moves) / (2 * spread);
}

/**
 * The exponentially weighted covariance and correlation of two series with no unknowns, on
 * every bar: each bar back counts for less, the weight halving every `halfLife` bars, and every
 * bar so far counts for something. The weighted sums are carried from bar to bar about the
 * running weighted means, so the whole series costs one pass whatever the half-life.
 *
 * The covariance divides by the sum of the weights, with no correction for a small sample. No
 * value before `halfLife` bars, and two at least: until then the oldest bars carry most of the
 * weight. The correlation is NaN while either series has been flat on every bar so far.
 */
export function exponentialMoments(a: Values, b: Values, halfLife: number): {covariance: Float64Array; correlation: Float64Array} {
  const n = a.length;
  const covariance = new Float64Array(n).fill(NaN);
  const correlation = new Float64Array(n).fill(NaN);
  const keep = 0.5 ** (1 / halfLife);
  const from = Math.max(2, halfLife) - 1;
  let weight = 0;
  let ma = 0;
  let mb = 0;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    weight = keep * weight + 1;
    const da = a[i]! - ma;
    const db = b[i]! - mb;
    ma += da / weight;
    mb += db / weight;
    ab = keep * ab + da * (b[i]! - mb);
    aa = keep * aa + da * (a[i]! - ma);
    bb = keep * bb + db * (b[i]! - mb);
    if (i < from) continue;
    covariance[i] = ab / weight;
    if (aa > 0 && bb > 0) correlation[i] = clamp1(ab / Math.sqrt(aa * bb));
  }
  return {covariance, correlation};
}

/**
 * The partial autocorrelation at a lag: the correlation of the series with itself that many
 * bars back once what the shorter lags explain is taken out, so that a series which only follows
 * its last value shows at lag 1 and nowhere else. Worked out from the sample autocorrelations
 * of {@link autocorrelation} by the Durbin-Levinson steps, each lag from the ones before it. At
 * lag 1 it is the autocorrelation. NaN for a flat window, and for a lag the window is too short for.
 */
export function partialAutocorrelation(values: Values, lag: number): number {
  const n = values.length;
  if (flat(values) || lag >= n) return NaN;
  const m = meanOf(values);
  let den = 0;
  for (let i = 0; i < n; i++) den += (values[i]! - m) ** 2;
  const r = new Float64Array(lag + 1);
  for (let k = 1; k <= lag; k++) {
    let num = 0;
    for (let i = k; i < n; i++) num += (values[i]! - m) * (values[i - k]! - m);
    r[k] = num / den;
  }
  let phi = new Float64Array(lag + 1);
  let next = new Float64Array(lag + 1);
  let last = r[1]!;
  phi[1] = last;
  for (let k = 2; k <= lag; k++) {
    let num = r[k]!;
    let left = 1;
    for (let j = 1; j < k; j++) {
      num -= phi[j]! * r[k - j]!;
      left -= phi[j]! * r[j]!;
    }
    if (!(left > 0)) return NaN;
    last = num / left;
    for (let j = 1; j < k; j++) next[j] = phi[j]! - last * phi[k - j]!;
    next[k] = last;
    [phi, next] = [next, phi];
  }
  return clamp1(last);
}
