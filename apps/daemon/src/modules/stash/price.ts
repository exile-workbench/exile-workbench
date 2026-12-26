// The stash items' price (S29 R14, R14a, Q1, D18): over the raw blocks of the stored PoE1 poe.ninja pass, a unique by its
// name and base, a Viscera by its name and the variant its modifier reads as, any other item by its type line. What does
// not match is `none` with no price, never zero.
import {
  NinjaPoe1DenseSchema,
  parseJsonText,
  type NinjaPoe1Line,
} from '@exile-workbench/contracts';
import type { StashItemDraft, StashItemRow } from '@exile-workbench/store';
import { z } from 'zod';

type Prices = {
  /** A unique's lines over every unique block. */
  readonly unique: ReadonlyMap<string, readonly NinjaPoe1Line[]>;
  /** Type line to price: the lines that name no variant. */
  readonly stackable: ReadonlyMap<string, number>;
  /** R14a: a Viscera's lines by name, each variant a modifier's template (`#` for every number). */
  readonly byMod: ReadonlyMap<string, readonly NinjaPoe1Line[]>;
};

export type StashPass = {
  readonly prices: Prices;
  /** The pass's divine rate in chaos. */
  readonly divine: number | null;
  /** Wall ms of the download. */
  readonly atMs: number;
};

/** An item to price: the draft and the modifier lines GGG listed for it (none = no line), never stored. */
export type StashItemToPrice = StashItemDraft & { readonly mods?: readonly string[] };

type PricedItem = Omit<StashItemRow, 'tabId'>;

type Priced = {
  readonly items: readonly PricedItem[];
  /** Over the priced items only, null with no pass. */
  readonly totalChaos: number | null;
  readonly divineChaos: number | null;
};

type Price = Pick<PricedItem, 'unitChaos' | 'matchKind'>;

const NONE: Price = { unitChaos: null, matchKind: 'none' } as const;

const MAGIC = 1;
const RARE = 2;
const UNIQUE = 3;
const RELIC = 9;

/** The block whose variant names the item's modifier (3.30 Viscera: a name and one mod, poe.ninja 09.12.2026). */
const VISCERA_BLOCK = 'Viscera';

const NUMBER = /\d+(?:\.\d+)?/g;

const OverviewsSchema = z.looseObject({
  currencyOverviews: z.unknown().optional(),
  itemOverviews: z.unknown().optional(),
});

/** Every block of the body, currency first: the first line of a type line wins (`old: StashPricer.cs` From). */
const blocksOf = (body: string) => {
  const json = parseJsonText(body);
  const root = OverviewsSchema.safeParse(json.ok ? json.value : null);
  if (!root.success) {
    return [];
  }
  return [root.data.currencyOverviews, root.data.itemOverviews].flatMap((itemOverviews) => {
    const blocks = NinjaPoe1DenseSchema.safeParse({ itemOverviews });
    return blocks.success ? blocks.data.itemOverviews : [];
  });
};

const isUniqueBlock = (type: string): boolean =>
  type.startsWith('Unique') || type === 'ForbiddenJewel';

const hasNoVariant = ({ variant }: NinjaPoe1Line): boolean => (variant ?? '') === '';

/** The body's prices, null when it holds no readable block. Raw blocks: APT's split leaves relics out. */
export const stashPricesOf = (body: string): Prices | null => {
  const blocks = blocksOf(body);
  if (blocks.length === 0) {
    return null;
  }
  const lines = (keep: (type: string) => boolean): NinjaPoe1Line[] =>
    blocks.filter((block) => keep(block.type)).flatMap((block) => block.lines);
  const plain = lines((type) => !isUniqueBlock(type)).filter(hasNoVariant);
  const byMod = lines((type) => type === VISCERA_BLOCK).filter((line) => !hasNoVariant(line));
  return {
    unique: Map.groupBy(lines(isUniqueBlock), (line) => line.name),
    // Reversed: of a name's lines the first one is set last.
    stackable: new Map(plain.toReversed().map((line) => [line.name, line.chaos])),
    byMod: Map.groupBy(byMod, (line) => line.name),
  };
};

const tokensOf = ({ variant }: NinjaPoe1Line): readonly string[] => (variant ?? '').split(', ');

const isLinked = (line: NinjaPoe1Line): boolean =>
  tokensOf(line).some((token) => token === '5L' || token === '6L');

/**
 * D18 (`old: StashPricer.cs` CheapestUnique): the lines naming the item's base, else all; never a 5L or 6L one, the stash
 * row holds no links. Several left are rolls this side cannot tell apart: the cheapest, as `approx`.
 */
const uniquePrice = (lines: readonly NinjaPoe1Line[], item: StashItemDraft): Price => {
  const ofBase = lines.filter((line) => tokensOf(line).includes(item.baseType));
  const pool = (ofBase.length > 0 ? ofBase : lines).filter((line) => !isLinked(line));
  return pool.length === 0
    ? NONE
    : {
        unitChaos: Math.min(...pool.map((line) => line.chaos)),
        matchKind: pool.length === 1 ? 'exact' : 'approx',
      };
};

/**
 * R14a: the lines whose variant one of the item's modifiers reads as once its numbers are `#`; exactly one variant
 * matched prices at its lines (one price `exact`, differing prices the cheapest as `approx`, as a unique), none or
 * several leave it unpriced, never a guess.
 */
const modPrice = (lines: readonly NinjaPoe1Line[], mods: readonly string[]): Price => {
  const templates = new Set(mods.map((mod) => mod.replaceAll(NUMBER, '#')));
  const hits = lines.filter((line) => templates.has(line.variant ?? ''));
  const variants = new Set(hits.map((line) => line.variant));
  const prices = new Set(hits.map((line) => line.chaos));
  return variants.size === 1
    ? { unitChaos: Math.min(...prices), matchKind: prices.size === 1 ? 'exact' : 'approx' }
    : NONE;
};

const priceOf = (prices: Prices, item: StashItemDraft, mods: readonly string[]): Price => {
  if (item.frameType === UNIQUE || item.frameType === RELIC) {
    return uniquePrice(prices.unique.get(item.name) ?? [], item);
  }
  const byMod = prices.byMod.get(item.typeLine);
  if (byMod !== undefined) {
    return modPrice(byMod, mods);
  }
  // A magic or rare item is worth its mods, not its type line.
  const isRolled = item.frameType === MAGIC || item.frameType === RARE;
  const unitChaos = isRolled ? undefined : prices.stackable.get(item.typeLine);
  return unitChaos === undefined ? NONE : { unitChaos, matchKind: 'exact' };
};

/** The items with their unit prices (their modifier lines dropped), and what the priced ones are worth together. */
export const priceItems = (items: readonly StashItemToPrice[], pass: StashPass | null): Priced => {
  const priced = items.map(({ mods, ...item }) => ({
    ...item,
    ...(pass === null ? NONE : priceOf(pass.prices, item, mods ?? [])),
  }));
  if (pass === null) {
    return { items: priced, totalChaos: null, divineChaos: null };
  }
  const totalChaos = priced.reduce(
    (sum, item) => sum + (item.unitChaos ?? 0) * Math.max(item.stackSize ?? 1, 1),
    0,
  );
  return { items: priced, totalChaos, divineChaos: pass.divine };
};
