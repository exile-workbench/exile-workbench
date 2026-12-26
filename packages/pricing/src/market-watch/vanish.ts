// The market-watch vanish diff (S12b R13, R15): the source run's stranger listings a complete replay of the same
// modVector no longer lists. Pure: the dedupe against stored rows is the store's (market_vanishes).
import type { PriceRun } from '@exile-workbench/contracts';

/** One vanished stranger with its ask in the source run, never a current rate. */
export type VanishCandidate = {
  readonly listingId: string;
  readonly askAmount: number | null;
  readonly askCurrency: string | null;
  readonly askChaos: number | null;
  readonly indexed: string | null;
};

const byCodeUnit = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

/** The `mod_vector` column text: the entries sorted by stat id, then text, each with a fixed key order. */
export const canonicalModVector = (run: Pick<PriceRun, 'modVector'>): string =>
  JSON.stringify(
    run.modVector
      .map((e) => ({ id: e.id, text: e.text, min: e.min }))
      .toSorted((a, b) =>
        byCodeUnit(`${a.id ?? ''}\u0000${a.text}`, `${b.id ?? ''}\u0000${b.text}`),
      ),
  );

export const vanishedOf = (d: {
  readonly source: PriceRun;
  readonly replay: PriceRun;
  readonly search: { readonly result: readonly string[]; readonly total: number | null };
  /** The peer's own listings, gone or not (R15). */
  readonly ownIds: ReadonlySet<string>;
}): VanishCandidate[] => {
  const { total, result } = d.search;
  // A capped or partial page cannot prove an absence (E-S12b-9).
  if (total === null || total > result.length) {
    return [];
  }
  if (canonicalModVector(d.source) !== canonicalModVector(d.replay)) {
    return [];
  }
  const seen = new Set(result);
  return d.source.listings
    .filter((l) => !seen.has(l.id) && !d.ownIds.has(l.id))
    .map((l) => ({
      listingId: l.id,
      askAmount: l.amount,
      askCurrency: l.currency,
      askChaos: l.chaos,
      indexed: l.indexed,
    }));
};
