/*
 * The least squares line of one series on another over one window: a = alpha + beta * b, the
 * straight line that leaves the smallest sum of squared distances, measured in a. The two
 * windows are of equal length with no unknowns. With b flat there is no line to fit, and every
 * measure here is NaN. The orthogonal line, which measures at right angles to itself, is last.
 */
import {aboutMeans, flat, meanOf} from './correlation.ts';

type Values = ArrayLike<number>;

/** The slope of the line and the two means it passes through, or null when b is flat. */
function fit(a: Values, b: Values): {beta: number; ma: number; mb: number} | null {
  if (flat(b)) return null;
  const ma = meanOf(a);
  const mb = meanOf(b);
  const {ab, bb} = aboutMeans(a, ma, b, mb);
  return {beta: ab / bb, ma, mb};
}

/** The slope, beta: how far a moves for each unit b moves, the covariance of the two over the variance of b. */
export function lineSlope(a: Values, b: Values): number {
  return fit(a, b)?.beta ?? NaN;
}

/** The intercept, alpha: where the line puts a when b is 0, the mean of a less the slope times the mean of b. */
export function lineIntercept(a: Values, b: Values): number {
  const line = fit(a, b);
  return line ? line.ma - line.beta * line.mb : NaN;
}

/** The residual of the last pair: how far the last a is above the line, in the units of a. */
export function lastResidual(a: Values, b: Values): number {
  const line = fit(a, b);
  const last = a.length - 1;
  return line ? a[last]! - line.ma - line.beta * (b[last]! - line.mb) : NaN;
}

/**
 * The standard error of the line: the root of the sum of the squared residuals over n - 2, the
 * line itself using up two of the n. It needs three pairs. The residuals are summed one by one:
 * taken from the three sums of the fit, as aa - ab * ab / bb, a close fit loses its digits, and
 * a line that fitted 50 prices exactly came out near 1e-10 where this gives 3e-16.
 */
export function standardError(a: Values, b: Values): number {
  const line = fit(a, b);
  if (!line || a.length < 3) return NaN;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i]! - line.ma - line.beta * (b[i]! - line.mb)) ** 2;
  return Math.sqrt(sum / (a.length - 2));
}

/**
 * The slope of the orthogonal line, also called total least squares: the straight line that
 * leaves the smallest sum of squared distances measured at right angles to it, so that neither
 * series is the one explained. It lies between the slope of a on b and one over the slope of b
 * on a, and turned round it is exactly one over itself. It depends on the units of both.
 *
 * NaN when both are flat, and when the line stands upright: b flat, or the two unrelated with a
 * the wider. Of the two forms of the root, each is used where it does not subtract like from like.
 */
export function orthogonalSlope(a: Values, b: Values): number {
  if (flat(b)) return NaN;
  if (flat(a)) return 0;
  const {ab, aa, bb} = aboutMeans(a, meanOf(a), b, meanOf(b));
  const wider = aa - bb;
  if (ab === 0) return wider < 0 ? 0 : NaN;
  const root = Math.sqrt(wider * wider + 4 * ab * ab);
  return wider >= 0 ? (wider + root) / (2 * ab) : (2 * ab) / (root - wider);
}
