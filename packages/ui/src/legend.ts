/**
 * The bar the legend of a chart reads: the bar under the pointer, when the pointer was last
 * over these bars, held to the bars there are; the latest bar otherwise; none when there are no
 * bars. `of` is the bars the pointer index was an index into: new bars can be fewer, and the
 * old chart stays live while they load. A chart with a line drawn ahead of its bars has `ahead`
 * empty places after the last of them, and the pointer can be over one of those: the legend
 * then reads what the lines have there.
 */
export function legendBar<T>(pointer: {of: T; i: number} | null, bars: T, n: number, ahead = 0): number | null {
  if (n === 0) return null;
  return pointer && pointer.of === bars ? Math.min(Math.max(pointer.i, 0), n - 1 + ahead) : n - 1;
}

/** What the legend says in place of a time at place `i`, which is after the last of `n` bars: no bar is there, so it has no time. */
export function afterLast(i: number, n: number): string {
  const by = i - n + 1;
  return `${by} ${by === 1 ? 'bar' : 'bars'} after the last`;
}
