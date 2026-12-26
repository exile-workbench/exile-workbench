// The exchange record of a copy with no exchange tag (S6 R15, S19 D18) and what the league's newest poe.ninja pass says of
// its name: passRecordOf.
import type { PassLine } from '@exile-workbench/pricing';
import { copyPlateOf, copyRecordOf, type ExchangeRecord } from './exchange.ts';
import { PORTED } from './ported.ts';

// EE2's craftable categories of a cut skill gem and a meta gem: poe.ninja has no overview of either, so neither waits for
// a pass.
const NEVER_LISTED: readonly string[] = ['Active Skill Gem', 'MetaSkillGem'] as const;

type ReadItem = {
  readonly category?: string | undefined;
  readonly info: { readonly craftable?: { readonly category: string } | undefined };
};

export type PassRecord = {
  readonly record: ExchangeRecord;
  readonly line: Exclude<PassLine, 'none'>;
};

/**
 * The copy as an item of the in-game currency exchange with what the pass says of it, null when it has no line. `item` is EE2's read, null for a name it
 * has no record of: that one needs the copy's own word that it is a currency or a gem. A ported base never asks: its price
 * is its own modifiers' search.
 */
export const passRecordOf = (
  itemText: string,
  item: ReadItem | null,
  passLine: (name: string) => PassLine,
): PassRecord | null => {
  const plate = copyPlateOf(itemText);
  if (plate?.name === undefined) {
    return null;
  }
  const { rarity, name } = plate;
  const plain = rarity === 'Currency' || rarity === 'Gem';
  const based =
    (rarity === 'Normal' || rarity === 'Quest') &&
    item !== null &&
    !PORTED.includes(item.category ?? '');
  const line = plain || based ? passLine(name) : 'none';
  const isPriced = line === 'line' || line === 'thin';
  return line === 'none' ||
    (!isPriced && NEVER_LISTED.includes(item?.info.craftable?.category ?? ''))
    ? null
    : { record: copyRecordOf(plate, { refName: name, tradeTag: null }), line };
};
