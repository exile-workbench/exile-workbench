// The exchange record (S6 R19, S8 inputs): the trade-tagged record the copy's name line names, looked up by the rarity line's namespace, its stack size and the lines its price does not read: exchangeRecordOf, copyPlateOf, copyRecordOf.
import type { CurrencyId } from '@exile-workbench/contracts';
import type { UnknownModifier } from './refusals.ts';
import type { TradeTagRecord } from './trade-tags.ts';
import { MODIFIER_HEADER, plainLineType, unsearchedLines } from './unsearched-lines.ts';

// EE2's English client strings (ITEM_CLASS, RARITY, STACK_SIZE, CANNOT_USE_ITEM) and its section separator.
const SEPARATOR = '--------';
const ITEM_CLASS = 'Item Class: ';
const RARITY = 'Rarity: ';
const STACK_SIZE = 'Stack Size: ';
const CANNOT_USE_ITEM = 'You cannot use this item. Its stats will be ignored';

/** The record a copy trades by on the bulk exchange (S4 PricingInput.exchange). */
export type ExchangeRecord = {
  readonly refName: string;
  /** Null for an item priced by its pass line alone (S19 D18). */
  readonly tradeTag: CurrencyId | null;
  readonly stackSize: number | null;
  /** The lines of the copy its price does not read, named in the answer; absent = none. */
  readonly ignored?: readonly UnknownModifier[];
};

/** EE2's itemTextToSections: lines split on the separator, empty sections dropped. */
const sectionsOf = (text: string): string[][] => {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  const sections: string[][] = [[]];
  for (const line of lines) {
    if (line === SEPARATOR) {
      sections.push([]);
    } else {
      sections.at(-1)?.push(line);
    }
  }
  return sections.filter((s) => s.length > 0);
};

/** The nameplate and the sections after it; the cannot-use line moves the nameplate into the next section, as in EE2's parseClipboard. */
const splitNameplate = (sections: string[][]): { plate: string[]; rest: string[][] } => {
  const [first = [], second, ...after] = sections;
  return first[2] === CANNOT_USE_ITEM && second !== undefined
    ? { plate: [...first.slice(0, -1), ...second], rest: after }
    : { plate: first, rest: second === undefined ? after : [second, ...after] };
};

/** The namespace the rarity line looks the name up in; a normal or quest item with a modifier (a logbook's implicit) has a stat to search, so none. */
const namespaceOf = (rarity: string | undefined, rest: string[][]): string | null => {
  const hasModifierSection = rest.some((s) => s.some((line) => line.startsWith(MODIFIER_HEADER)));
  if (rarity === 'Gem') {
    return 'GEM';
  }
  if (rarity === 'Currency') {
    return 'ITEM';
  }
  return (rarity === 'Normal' || rarity === 'Quest') && !hasModifierSection ? 'ITEM' : null;
};

/** parseStackSize: the digits before the slash of the first `Stack Size:` section, or null with none. */
const stackSizeOf = (rest: string[][]): number | null => {
  const line = rest.map((s) => s[0] ?? '').find((first) => first.startsWith(STACK_SIZE));
  if (line === undefined) {
    return null;
  }
  const digits = line.slice(STACK_SIZE.length).replaceAll(/[^0-9/]/g, '');
  return Number(digits.split('/')[0]);
};

type CopyPlate = {
  readonly rarity: string | undefined;
  readonly name: string | undefined;
  readonly rest: string[][];
};

/** The copy's rarity, its name line and the sections after the nameplate; null for a text that is no item copy. */
export const copyPlateOf = (itemText: string): CopyPlate | null => {
  const { plate, rest } = splitNameplate(sectionsOf(itemText));
  if (plate[0]?.startsWith(ITEM_CLASS) !== true) {
    return null;
  }
  const hasRarity = plate[1]?.startsWith(RARITY) === true;
  const rarity = hasRarity ? plate[1]?.slice(RARITY.length) : undefined;
  return { rarity, name: plate[hasRarity ? 2 : 1], rest };
};

/** The record a copy trades by: the name and tag, the copy's stack size and the lines its price does not read. */
export const copyRecordOf = (
  { rarity, rest }: CopyPlate,
  { refName, tradeTag }: Pick<ExchangeRecord, 'refName' | 'tradeTag'>,
): ExchangeRecord => {
  const ignored = unsearchedLines(rest, plainLineType(rarity));
  return {
    refName,
    tradeTag,
    stackSize: stackSizeOf(rest),
    ...(ignored.length === 0 ? {} : { ignored }),
  };
};

/** The exchange record of a copy, or null: a Gem rarity reads GEM, Currency ITEM, Normal or Quest without a modifier section ITEM; the first record of that namespace and refName with a trade tag. */
export const exchangeRecordOf = (
  itemText: string,
  records: readonly TradeTagRecord[],
): ExchangeRecord | null => {
  const plate = copyPlateOf(itemText);
  if (plate === null) {
    return null;
  }
  const { rarity, name, rest } = plate;
  const ns = namespaceOf(rarity, rest);
  const found =
    ns === null || name === undefined
      ? undefined
      : records.find((r) => r.namespace === ns && r.refName === name);
  return found === undefined ? null : copyRecordOf(plate, found);
};
