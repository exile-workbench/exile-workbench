// What corrupted copies of a PoE2 unique ask. poe.ninja's line of a unique is of the others, and the site sells the corrupted ones apart and often far cheaper: one search by name and base, the cheapest first.
import type { Game } from '@exile-workbench/contracts';
import type { EquippedItem } from '../../engine/protocol.ts';
import { smallPerDivine } from '../cap.ts';
import { corruptedQueryOf } from '../plan/query.ts';
import type { MarketCaller, MarketPort, RatesAnswer } from '../port.ts';
import type {
  CorruptedCopies,
  FoundListing,
  ItemPrice,
  KnownPrice,
  ListingPrice,
  LookResult,
  SearchEnd,
  StoredListing,
} from '../types.ts';
import type { Asker } from '../waits.ts';
import { corruptedText } from './answer.ts';
import { namesRead } from './names.ts';
import { isUnique } from './read-lines.ts';

/** A unique of PoE2 by its name and base, in the words of whoever wrote it. */
export type AskedUnique = {
  readonly name: string;
  readonly base: string;
  readonly corrupted: boolean;
};

export const uniqueOfItem = (item: EquippedItem, game: Game): AskedUnique | null =>
  game === 'poe2' && isUnique(item)
    ? { name: item.name, base: item.base, corrupted: item.states.includes('corrupted') }
    : null;

/** The game writes the name and the base under the rarity. An unidentified copy has no name there. */
const HEAD = /^Rarity: Unique\r?\n(?<name>[^\r\n]+)\r?\n(?!-{8})(?<base>[^\r\n]+)/mu;
const CORRUPTED = /^(?:Twice )?Corrupted\r?$/mu;

export const uniqueInText = (text: string, game: Game): AskedUnique | null => {
  const { name, base } = HEAD.exec(text)?.groups ?? {};
  return game === 'poe2' && name !== undefined && base !== undefined
    ? { name, base, corrupted: CORRUPTED.test(text) }
    : null;
};

export const uniqueOfListing = ({ game, item }: StoredListing): AskedUnique | null => {
  const { rarity, name, typeLine: base, corrupted } = item;
  return game === 'poe2' &&
    rarity === 'Unique' &&
    typeof name === 'string' &&
    name !== '' &&
    typeof base === 'string'
    ? { name, base, corrupted: corrupted === true }
    : null;
};

type Comparable = Extract<ListingPrice, { readonly kind: 'comparable' }>;

const comparableOf = (listings: readonly FoundListing[]): readonly Comparable[] =>
  listings
    .flatMap(({ price }) => (price.kind === 'comparable' ? [price] : []))
    .toSorted((a, b) => a.divine - b.divine);

const cheapestOf = (listings: readonly FoundListing[]): ListingPrice | undefined =>
  comparableOf(listings)[0] ?? listings[0]?.price;

/** The corrupted ones of a search that took both kinds, the cheapest first. */
export const corruptedAmong = ({ listings }: Pick<LookResult, 'listings'>): CorruptedCopies => {
  const cheapest = cheapestOf(listings.filter(({ item }) => item['corrupted'] === true));
  return cheapest === undefined
    ? { kind: 'none', among: listings.length }
    : { kind: 'listed', cheapest, listed: null };
};

const endText = (end: SearchEnd): string =>
  end.kind === 'refused' ? end.refusal.text : 'the searches ran out before them';

type LookDesk = {
  readonly port: Pick<MarketPort, 'names'>;
  readonly asker: Pick<Asker, 'search'>;
  readonly caller: MarketCaller;
};

type PricingDesk = LookDesk & {
  readonly rates: RatesAnswer | null;
  readonly nowMs: () => number;
};

const lookFor = async (
  { name, base }: Pick<AskedUnique, 'name' | 'base'>,
  { asker, caller, port }: LookDesk,
  signal: AbortSignal,
): Promise<LookResult | SearchEnd> => {
  const { called } = await namesRead(port, caller.game, signal);
  const query = corruptedQueryOf({
    name: called(name, ['unique']).name,
    base: called(base, ['item']).name,
  });
  return asker.search({ ...caller, look: 'corrupted', query }, signal);
};

const NO_PRICE_NAMED = 'the first of them name no price';

/** What they ask, for one search. */
export const corruptedCopies = async (
  unique: Pick<AskedUnique, 'name' | 'base'>,
  desk: LookDesk,
  signal: AbortSignal,
): Promise<CorruptedCopies> => {
  const found = await lookFor(unique, desk, signal);
  if ('kind' in found) {
    return { kind: 'not-known', why: endText(found) };
  }
  const cheapest = cheapestOf(found.listings);
  if (cheapest !== undefined) {
    return { kind: 'listed', cheapest, listed: found.total };
  }
  return found.idsAvailable === 0
    ? { kind: 'none', among: null }
    : { kind: 'not-known', why: NO_PRICE_NAMED };
};

/** A price of the other copies with what the corrupted ones ask beside it. No price of theirs is no reason to hide these. */
export const withCorrupted = (price: ItemPrice, corrupted: CorruptedCopies): ItemPrice => {
  if (price.kind === 'priced') {
    // The price check asks for copies that are not corrupted when the asked one is not.
    const { of } = price.copies ?? { of: 'not-corrupted' };
    return of === 'corrupted' ? price : { ...price, copies: { of, corrupted } };
  }
  return price.code === 'no-market' || price.code === 'too-few-asks'
    ? {
        ...price,
        text: `${price.text}, of copies that are not corrupted; ${corruptedText(corrupted)}`,
      }
    : price;
};

const MINUTE_MS = 60_000;

const noPrice = (text: string): ItemPrice => ({ kind: 'not-priced', code: 'no-market', text });

const smallOf = (divine: number, rates: RatesAnswer | null): KnownPrice['small'] | null => {
  const per = rates === null ? null : smallPerDivine(rates, 'poe2');
  return per === null ? null : { amount: divine * per.amount, currency: per.currency };
};

/** The price of a corrupted copy: the cheapest one listed, for no search knows what the corruption did to it. */
export const corruptedPrice = async (
  unique: AskedUnique,
  { desk, leaveOut }: { readonly desk: PricingDesk; readonly leaveOut?: string },
  signal: AbortSignal,
): Promise<ItemPrice | SearchEnd> => {
  const found = await lookFor(unique, desk, signal);
  if ('kind' in found) {
    return found;
  }
  const asks = comparableOf(found.listings.filter(({ id }) => id !== leaveOut));
  const [cheapest] = asks;
  const small = cheapest === undefined ? null : smallOf(cheapest.divine, desk.rates);
  if (cheapest === undefined || small === null) {
    return noPrice(
      found.idsAvailable === 0
        ? 'no corrupted copy is listed for an instant buyout'
        : 'the first corrupted copies listed have no price that can be compared',
    );
  }
  const { ageMinutes, league } = found;
  return {
    ...{ kind: 'priced', divine: cheapest.divine, small, copies: { of: 'corrupted' } },
    source: {
      kind: ageMinutes > 0 ? 'archive' : 'trade',
      asks: asks.length,
      band: { low: cheapest.divine, high: (asks.at(-1) ?? cheapest).divine },
    },
    certainty: {
      ...{ kind: 'guess', match: 'any-roll' },
      matched: 'the cheapest corrupted copy, its rolls, sockets and corruption not compared',
    },
    ...{ league, atMs: desk.nowMs() - ageMinutes * MINUTE_MS, notSearched: null, warnings: [] },
  };
};
