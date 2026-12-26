// The deriver registry: every table derived from archive lines, an explicit list.
import { myListingAsksDeriver } from '../shop-watch/derive.ts';
import { listingSnapshotsDeriver } from '../trade/deriver.ts';
import type { Deriver, DerivedRow } from './deriver.ts';

export const DERIVERS: readonly Deriver<DerivedRow>[] = [
  listingSnapshotsDeriver,
  myListingAsksDeriver,
] as const;
