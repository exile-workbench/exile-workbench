// The kinds S6 R15 refuses, by the nameplate and by the base (moved out of build-input.ts to keep it under its line budget): refusedKind, refused.
import { GEARED_RARITIES, ITEM_CLASS, lineAfter, MAP, RARITY, type Item } from './parsed-item.ts';
import { PORTED } from './ported.ts';
import type { ItemRefusal } from './refusals.ts';

const KIND_RARITIES: readonly string[] = ['Currency', 'Gem', 'Divination Card'] as const;
const QUEST_ITEMS = 'Quest Items';
const TABLET = 'TowerAugment';
const UNIDENTIFIED_TIER_FILTERED = 5;

type Kind = { readonly kind: string; readonly tradeable: boolean };

export const refused = (k: Kind): ItemRefusal => ({
  reason: k.tradeable ? 'not-ported' : 'not-tradeable',
  error: `item kind not ${k.tradeable ? 'ported' : 'tradeable'}: ${k.kind}`,
});

/** The nameplate's kind refusals, then the base's (old `RefuseByNameplate`, `RefuseByKind`, `RefusedState`); an unidentified unique its base did not resolve is left to the candidates. */
export const refusedKind = (text: string, item: Item): Kind | null => {
  const itemClass = lineAfter(text, ITEM_CLASS) ?? '';
  return refusedByNameplate(text, itemClass) ?? refusedByBase(item, itemClass);
};

/** A rarity line naming a kind is that kind by its item class; a quest item with no exchange record does not trade. */
const refusedByNameplate = (text: string, itemClass: string): Kind | null => {
  const rarityLine = lineAfter(text, RARITY);
  if (rarityLine !== null && KIND_RARITIES.includes(rarityLine)) {
    return { kind: itemClass, tradeable: true };
  }
  return rarityLine === 'Quest' && itemClass === QUEST_ITEMS
    ? { kind: itemClass, tradeable: false }
    : null;
};

const refusedByBase = (item: Item, itemClass: string): Kind | null => {
  const { rarity, category, info } = item;
  if (category === undefined || !PORTED.includes(category)) {
    return { kind: category ?? itemClass, tradeable: true };
  }
  if (rarity === undefined || !GEARED_RARITIES.includes(rarity)) {
    return { kind: `${rarity ?? 'Unknown-rarity'} ${category}`, tradeable: true };
  }
  const identifiedUnique = rarity === 'Unique' && !item.isUnidentified;
  // S19 R5: an unidentified rare or magic copy is priced; EE2's parse refuses one whose base it does not know.
  if (item.isUnidentified && rarity === 'Normal') {
    return { kind: `Unidentified ${rarity} ${category}`, tradeable: true };
  }
  const byName = [
    identifiedUnique && info.refName === 'Mageblood' ? 'Mageblood' : null,
    info.refName === 'Grasping Ring' ? 'Grasping Ring' : null,
  ].find((k) => k !== null);
  if (byName !== undefined) {
    return { kind: byName, tradeable: true };
  }
  return refusedState(item, category);
};

const refusedState = (item: Item, category: string): Kind | null => {
  const states: readonly [boolean, string][] = [
    [category === MAP && (item.mapTier ?? 0) === 0, `${category} without a tier`],
    [
      item.rarity === 'Normal' && item.isCorrupted && category !== MAP && category !== TABLET,
      `Corrupted Normal ${category}`,
    ],
    [item.isSanctified === true, `Sanctified ${category}`],
    [item.isVeiled === true, `Veiled ${category}`],
    [
      (item.unidentifiedTier ?? 0) >= UNIDENTIFIED_TIER_FILTERED,
      `Unidentified Tier ${String(item.unidentifiedTier)} ${category}`,
    ],
    [item.isUnidentified && item.isFractured === true, `Unidentified Fractured ${category}`],
  ];
  const hit = states.find(([when]) => when);
  return hit === undefined ? null : { kind: hit[1], tradeable: true };
};
