export type RowRange = { /** Rows left out just before this range. */ blankBefore: number; start: number; end: number };

const OVERSCAN = 16;

/**
 * Choose which rows of a long list to draw: those around the visible ones, plus each kept row
 * and its neighbors. A last empty range stands for the rows left out at the end.
 */
export function renderedRowRanges(total: number, visibleStart: number, visibleSize: number, kept: readonly number[] = []): RowRange[] {
  const wanted = [[visibleStart - OVERSCAN, visibleStart + visibleSize + OVERSCAN],
    ...kept.filter(index => index >= 0 && index < total).map(index => [index - 1, index + 2])]
    .map(([start, end]) => [Math.max(0, start), Math.min(total, end)]).filter(([start, end]) => start < end).sort((a, b) => a[0] - b[0]);
  const ranges: RowRange[] = [];
  let drawn = 0;
  for (const [start, end] of wanted) {
    const last = ranges.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ blankBefore: start - drawn, start, end });
    drawn = ranges.at(-1)!.end;
  }
  if (drawn < total) ranges.push({ blankBefore: total - drawn, start: total, end: total });
  return ranges;
}

/** Select the visible edge first. On the next page keep one row as a landmark. */
export function pageSelection(index: number, direction: 1 | -1, visible: readonly number[], total: number): number {
  const edge = visible.at(direction === 1 ? -1 : 0) ?? index;
  const target = edge === index ? index + direction * Math.max(1, visible.length - 1) : edge;
  return Math.max(0, Math.min(total - 1, target));
}
