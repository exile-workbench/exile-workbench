// S13 R34, R35: which fill terms a fetched listing fails, and the mod the page names (`CountOracle.cs:268-358`).
import { z } from 'zod';
import {
  bestRolls,
  domainOf,
  HASHED_DOMAINS,
  hashedIds,
  type ListingLike,
  type PseudoReader,
} from './listing-read.ts';

/** One fill term as the vote judges it: its id and the bounds of its wire filter. */
export type FillFilter = {
  readonly id: string;
  readonly min: number | null;
  readonly max: number | null;
};

const WireFilterSchema = z.looseObject({
  id: z.string().catch(''),
  value: z
    .looseObject({
      min: z.number().optional().catch(undefined),
      max: z.number().optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
});

/** The one bridge from a wire filter to the vote's view of it (`FillFilter.Of`, `CountOracle.cs:14-25`). */
export const fillFilterOf = (filter: unknown): FillFilter => {
  const parsed = WireFilterSchema.safeParse(filter);
  const wire = parsed.success ? parsed.data : { id: '', value: undefined };
  return { id: wire.id, min: wire.value?.min ?? null, max: wire.value?.max ?? null };
};

const outOfBounds = (value: number, f: FillFilter): boolean =>
  (f.min !== null && value < f.min) || (f.max !== null && value > f.max);

const isHashed = (id: string): boolean => {
  const domain = domainOf(id);
  return HASHED_DOMAINS.some((hashed) => hashed === domain);
};

/** R34 for one term: a folded pseudo id by its total, a hashed id by presence then its roll, any other never. */
type ListingRead = {
  readonly listing: ListingLike;
  readonly present: ReadonlySet<string>;
  readonly rolls: ReadonlyMap<string, number>;
};

const termMissing = (read: ListingRead, f: FillFilter, reader: PseudoReader | null): boolean => {
  if (reader?.folds.has(f.id) === true) {
    const total = reader.totalOf(read.listing, f.id);
    return total === null || outOfBounds(total, f);
  }
  // An id no payload can echo would be absent from every listing and sweep the vote: never missing.
  if (!isHashed(f.id)) {
    return false;
  }
  if (!read.present.has(f.id)) {
    return true;
  }
  const roll = read.rolls.get(f.id);
  return roll !== undefined && outOfBounds(roll, f);
};

/** R34: the fill terms this listing fails, in fill order. */
export const missingIds = (
  listing: ListingLike,
  fill: readonly FillFilter[],
  reader: PseudoReader | null,
): readonly string[] => {
  const read = { listing, present: hashedIds(listing), rolls: bestRolls(listing, reader) };
  return fill.filter((f) => termMissing(read, f, reader)).map((f) => f.id);
};

type Basis = 'exactly-one-missing' | 'any-missing';

export type DominantMissing = {
  /** The `exact` tally in first-seen order. */
  readonly votes: Readonly<Record<string, number>>;
  readonly basis: Basis | null;
  readonly abstained: number;
  readonly id: string | null;
};

/** Most votes first, a tie broken by the id's code units. */
const top = (tally: ReadonlyMap<string, number>): string | null => {
  let best: { readonly id: string; readonly n: number } | null = null;
  for (const [id, n] of tally) {
    if (best === null || n > best.n || (n === best.n && id < best.id)) {
      best = { id, n };
    }
  }
  return best?.id ?? null;
};

const bump = (tally: Map<string, number>, id: string): void => {
  tally.set(id, (tally.get(id) ?? 0) + 1);
};

const basisOf = (topExact: string | null, winner: string | null): Basis | null => {
  if (topExact !== null) {
    return 'exactly-one-missing';
  }
  return winner === null ? null : 'any-missing';
};

/** R35: the winner of the listings missing exactly one term, else of every missing term. */
export const dominantMissing = (
  listings: readonly ListingLike[],
  fill: readonly FillFilter[],
  reader: PseudoReader | null,
): DominantMissing => {
  const exact = new Map<string, number>();
  const any = new Map<string, number>();
  let abstained = 0;
  for (const listing of listings) {
    const missing = missingIds(listing, fill, reader);
    for (const id of missing) {
      bump(any, id);
    }
    const [only] = missing;
    if (missing.length === 1 && only !== undefined) {
      bump(exact, only);
    } else {
      abstained += 1;
    }
  }
  const topExact = top(exact);
  const id = topExact ?? top(any);
  return { votes: Object.fromEntries(exact), basis: basisOf(topExact, id), abstained, id };
};
