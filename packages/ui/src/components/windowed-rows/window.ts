// windowOf: the rows a scrolled box shows, plus overscan on each side, clamped to the list.
export const windowOf = (
  scrollTop: number,
  height: number,
  rowHeight: number,
  count: number,
  overscan: number,
  // eslint-disable-next-line @typescript-eslint/max-params -- four plain numbers the caller has at hand
): { first: number; last: number } => ({
  first: Math.max(0, Math.floor(scrollTop / rowHeight) - overscan),
  last: Math.min(count, Math.ceil((scrollTop + height) / rowHeight) + overscan),
});

/** The classes of a head over the rows: while the rows scroll it reserves their scrollbar's width, so the columns line up. */
export const headGutter = (count: number, rowHeight: number, height: number): string =>
  count * rowHeight > height ? 'overflow-hidden [scrollbar-gutter:stable]' : '';
