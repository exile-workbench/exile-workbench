// The deriver registry (S9 R24, E19): every table derived from archive lines, an explicit list.
import { myListingAsksDeriver } from '../shop-watch/derive.ts';
import { listingSnapshotsDeriver } from '../trade/deriver.ts';
import type { Deriver, DerivedRow } from './deriver.ts';

export const DERIVERS: readonly Deriver<DerivedRow>[] = [
  listingSnapshotsDeriver,
  myListingAsksDeriver,
] as const;
