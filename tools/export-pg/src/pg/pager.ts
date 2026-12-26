// The byte-bounded keyset pager (S11 R7): a page closes at PAGE_ROWS rows or at the byte budget, a single larger row goes alone; each row's size is probed once, before the row itself is read.
import type { PlannedTable } from '../map/catalog.ts';
import type { JsonValue } from '../map/encode.ts';
import { keyText } from '../verify/keys.ts';
import type { PgPort, PgRow, RowSize } from './port.ts';
import { PAGE_ROWS } from './sql.ts';

/** How many of `sizes`, in order, make one page: rows while their bytes stay within `budget`, never fewer than one. */
export const rowsWithin = (sizes: readonly Pick<RowSize, 'bytes'>[], budget: number): number => {
  let bytes = 0;
  for (const [i, size] of sizes.entries()) {
    bytes += size.bytes;
    if (bytes > budget) {
      return Math.max(i, 1);
    }
  }
  return sizes.length;
};

/** The next page after `after`, empty at the table's end. */
export type Pager = (after: readonly JsonValue[] | null) => Promise<readonly PgRow[]>;

/** One table's pages: a probe of the next PAGE_ROWS rows' sizes is kept for the pages that follow while they continue it. */
export const createPager = (
  pg: Pick<PgPort, 'page' | 'sizes'>,
  t: PlannedTable,
  budget: number,
): Pager => {
  const probe: { ahead: readonly RowSize[]; from: string | null } = { ahead: [], from: null };
  return async (after) => {
    const from = after === null ? null : keyText(after);
    if (probe.ahead.length === 0 || probe.from !== from) {
      probe.ahead = await pg.sizes(t, after, PAGE_ROWS);
    }
    const n = rowsWithin(probe.ahead, budget);
    if (n === 0) {
      return [];
    }
    const last = probe.ahead[n - 1];
    probe.ahead = probe.ahead.slice(n);
    probe.from = last === undefined ? null : keyText(last.key);
    return pg.page(t, after, n);
  };
};
