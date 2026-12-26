// S19 R7 (E4): a Wombgift's exact filters game-data builds, since EE2 parses it with no rarity and makes no preset: wombgiftFilters, levelAfter.
import type { Result } from '@exile-workbench/contracts';
import type { PricingInput } from '@exile-workbench/pricing';
import type { ItemRefusal } from './refusals.ts';
import { pricingFilters } from './search-filters.ts';

type Filters = PricingInput['filters'];

const ITEM_LEVEL = 'Item Level: ';
const NO_LEVEL = 'item kind not ported: Wombgifts without an item level';

// The behaviour of build-input.ts's private `lineAfter`: the first line with the prefix, the rest of it.
const lineAfter = (text: string, prefix: string): string | null => {
  const line = text.split(/\r?\n/).find((l) => l.startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length);
};

/** The positive whole number after the first line with the prefix, or null. */
export const levelAfter = (text: string, prefix: string): number | null => {
  const level = lineAfter(text, prefix)?.trim() ?? '';
  return /^[1-9]\d*$/.test(level) ? Number(level) : null;
};

/** The record's base as type, the copy's item level as minimum (never relaxed), no rarity, no category; a copy with no positive item level refuses. */
export const wombgiftFilters = (
  refName: string,
  itemText: string,
): Result<Filters, ItemRefusal> => {
  const level = levelAfter(itemText, ITEM_LEVEL);
  if (level === null) {
    return { ok: false, error: { reason: 'not-ported', error: NO_LEVEL } };
  }
  return {
    ok: true,
    value: pricingFilters({
      searchExact: { baseType: refName, baseTypeTrade: refName },
      itemLevel: { value: level, disabled: false },
    }),
  };
};
