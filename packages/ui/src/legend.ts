/**
 * The bar the legend of a chart reads: the bar under the pointer, when the pointer was last
 * over these bars, held to the bars there are; the latest bar otherwise; none when there are no
 * bars. `of` is the bars the pointer index was an index into: new bars can be fewer, and the
 * old chart stays live while they load.
 */
export function legendBar<T>(pointer: {of: T; i: number} | null, bars: T, n: number): number | null {
  if (n === 0) return null;
  return pointer && pointer.of === bars ? Math.min(Math.max(pointer.i, 0), n - 1) : n - 1;
}
