// uniqueQuote (S17 R10, R29, D-S17-11): the identified unique's poe.ninja line for a name and a base, the old service's
// `Quote` without the gem path. The query holds no identified state: a unique line is always the identified item's price.
import type { NinjaPriceTable, NinjaUniqueLine } from '@exile-workbench/contracts';

export type UniqueQuote =
  | {
      readonly match: 'exact' | 'name-only';
      readonly line: NinjaUniqueLine;
      readonly others: readonly NinjaUniqueLine[];
    }
  | { readonly match: 'none' };

/**
 * `none` when the name has no line. Else the name's lines of the base (variant null or equal, every line for base ''),
 * or every line of the name when none is of the base, cheapest first (a stable sort): `exact` when one line is of the
 * base, else `name-only`.
 */
export const uniqueQuote = (
  table: NinjaPriceTable,
  query: { readonly name: string; readonly base: string },
): UniqueQuote => {
  const lines = new Map(Object.entries(table.uniques)).get(query.name);
  if (lines === undefined || lines.length === 0) {
    return { match: 'none' };
  }
  const ofBase = lines.filter(
    (l) => query.base === '' || l.variant === null || l.variant === query.base,
  );
  const pool = (ofBase.length > 0 ? ofBase : lines).toSorted((a, b) => a.divines - b.divines);
  const [line, ...others] = pool;
  if (line === undefined) {
    return { match: 'none' };
  }
  return { match: ofBase.length === 1 ? 'exact' : 'name-only', line, others };
};
