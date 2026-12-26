// The misc flags of a search body (S4 R5, R6): `Poe2TradeRequest.cs:212-251`, in the order it writes them.
import type { PricingInput } from '../types.ts';

type Filters = PricingInput['filters'];

/** The item state the flags read. */
export type ItemState = Pick<
  Filters,
  'rarity' | 'unidentified' | 'corrupted' | 'mirrored' | 'fractured' | 'neverUnidentified'
>;

type FlagText = 'true' | 'false';

/** `misc_filters.filters`: each member's option, in write order. */
export type MiscMembers = Readonly<Record<string, { readonly option: FlagText }>>;

// `item.rarity` normal, magic or rare, read off the rarity filter (EE2 create-item-filters.ts:324-354).
const NON_UNIQUE_RARITIES: readonly string[] = ['nonunique', 'magic', 'normal'] as const;

/**
 * Written with the filter disabled too (R5, AC8): every search carries the item's own identified state, but that of a
 * kind which cannot be unidentified (R5 amendment 13.12.2026: the site answers nothing to `"true"`, EE2 sends none).
 */
const identifiedEntry = (
  item: Pick<ItemState, 'neverUnidentified' | 'unidentified'>,
): [string, FlagText][] =>
  item.neverUnidentified === true
    ? []
    : [['identified', item.unidentified.value ? 'false' : 'true']];

/**
 * `identified` first, then `corrupted`, `fractured_item`, `mirrored`, `sanctified`. trade2 reads `identified`
 * both ways, `"true"` and `"false"`: verified live 12.10.2026 (`Poe2TradeRequest.cs:212-215`).
 */
export const miscFilters = (item: ItemState): MiscMembers => {
  const { rarity, corrupted, mirrored, fractured } = item;
  const nonUnique = rarity !== null && NON_UNIQUE_RARITIES.includes(rarity);
  const entries: [string, FlagText][] = [];
  entries.push(...identifiedEntry(item));
  // No corrupted filter, no flag (`Poe2TradeRequest.cs:221-225`, D42).
  if (corrupted !== null && (!corrupted.value || corrupted.exact)) {
    entries.push(['corrupted', corrupted.value ? 'true' : 'false']);
  }
  // A once-corrupted item leaves twice-corrupted listings out (EE2 pathofexile-trade.ts:812-822, D44); EE2's
  // sanctified guard always holds here, a sanctified item is refused before a search.
  if (corrupted?.value === true && corrupted.twice === false) {
    entries.push(['twice_corrupted', 'false']);
  }
  // Written only as `false` (EE2 pathofexile-trade.ts:808-814).
  if (fractured === false) {
    entries.push(['fractured_item', 'false']);
  }
  if (mirrored === null ? nonUnique : mirrored.disabled) {
    entries.push(['mirrored', 'false']);
  }
  // Only a corrupted item not searched exactly may be sanctified (EE2 pathofexile-trade.ts:836-857).
  if (!(corrupted !== null && corrupted.value && !corrupted.exact) && nonUnique) {
    entries.push(['sanctified', 'false']);
  }
  return Object.fromEntries(entries.map(([name, option]) => [name, { option }]));
};
