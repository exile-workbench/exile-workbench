// isThinLine (S8 R12): a line poe.ninja saw trade less than one unit's price of volume is thin. The three core ids never are.
// isThinUniqueLine (S17 R8): a unique line with fewer than 10 listings is thin.
import type { NinjaExchangeOverview, NinjaExchangeType } from '@exile-workbench/contracts';

type OverviewLine = NinjaExchangeOverview['lines'][number];

const isCoreId = (type: NinjaExchangeType, id: string): boolean =>
  type === 'Currency' && (id === 'chaos' || id === 'divine' || id === 'exalted');

/** Thin when `volumePrimaryValue` is absent, not finite, <= 0 or below its `primaryValue`. */
export const isThinLine = (type: NinjaExchangeType, line: OverviewLine): boolean => {
  if (isCoreId(type, line.id)) {
    return false;
  }
  const volume = line.volumePrimaryValue;
  if (volume === undefined || !Number.isFinite(volume) || volume <= 0) {
    return true;
  }
  return line.primaryValue !== undefined && volume < line.primaryValue;
};

/** S17 R8: a unique line under the old service's `MinListings` (`PR:96-104`). */
const MIN_LISTINGS = 10;

/** S17 R8: thin when its listing count is known and below 10, an unknown count is not thin. */
export const isThinUniqueLine = (listingCount: number | null): boolean =>
  listingCount !== null && listingCount < MIN_LISTINGS;
