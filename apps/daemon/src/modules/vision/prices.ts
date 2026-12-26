// The price of a name read from the screen (S39 R15-R17): poe.ninja's held pass only, no trade request and no bank grant (a gem it has no line of is the overlay's to ask, R26): createPriceByName.
import { ChaosSchema, DivineSchema, type Game, type LeagueId } from '@exile-workbench/contracts';
import type { VisionNamed, VisionPrice } from '@exile-workbench/contracts/vision';
import type { ItemName } from '@exile-workbench/game-data';
import {
  priceExchangePoe1,
  uniqueQuote,
  type ExchangeRefusal,
  type NinjaView,
} from '@exile-workbench/pricing';
import type { Peers } from '../../define-module.ts';

/** R16: a unique's price is its name's, never this item's. */
const BY_NAME = 'by name: its rolls were not read';
const NO_PRICE = 'no price known';

type Asked = {
  /** The records of the read name: several when two items share it. */
  readonly names: readonly ItemName[];
  /** The unique's base the screen showed, null when it showed none. */
  readonly base: string | null;
};

type Priced = Pick<VisionNamed, 'price' | 'why' | 'warnings'>;
export type PriceByName = (game: Game, asked: Asked) => Priced;

type PriceDeps = {
  readonly peers: Pick<Peers, 'ninja' | 'ninjaPoe1'>;
  readonly league: (game: Game) => LeagueId | null;
  readonly nowMs: () => number;
};

type Ready = Extract<NinjaView, { readonly kind: 'ready' }>;

const unpriced = (why: string): Priced => ({ price: null, why, warnings: [] });

/** A label has room for a few words: the price window's sentences stay there. */
const refusalWords = (error: ExchangeRefusal, view: NinjaView | null): string => {
  if (view?.kind === 'missing' && view.fill === 'under-way') {
    return 'poe.ninja prices are downloading';
  }
  switch (error.reason) {
    case 'no-exchange-prices':
      return error.downloading
        ? 'poe.ninja prices are downloading'
        : 'poe.ninja prices are incomplete';
    case 'no-rates':
      return 'no fresh poe.ninja prices';
    case 'store-unavailable':
      return 'the stored prices cannot be read';
  }
};

const priceOf = (chaos: number, divine: number): VisionPrice => ({
  chaos: ChaosSchema.parse(chaos),
  divine: DivineSchema.parse(divine),
});

type Part = Extract<ReturnType<typeof priceExchangePoe1>, { readonly ok: true }>['value'];

const fromPart = (part: Part, notes: readonly string[]): Priced =>
  part.price === null || part.divine === null
    ? unpriced(NO_PRICE)
    : { price: priceOf(part.price.amount, part.divine), why: null, warnings: notes };

/** What a player weighs a PoE2 price by: it barely trades, or it stands at its dearest before a jump (S8 R26). */
const poe2Notes = (name: string, part: Part, view: NinjaView): readonly string[] => {
  const line =
    view.kind === 'ready' ? new Map(Object.entries(view.table.lines)).get(name) : undefined;
  return [
    ...(part.thin === true ? ['thin market'] : []),
    ...(line?.spike === undefined ? [] : ['after a spike']),
  ];
};

const recordOf = (item: ItemName) => ({
  refName: item.refName,
  tradeTag: item.tradeTag,
  // The count of a row is no stack of a copy: its total is the answer's own.
  stackSize: null,
});

const poe2Unique = (item: ItemName, base: string | null, { table }: Ready): Priced => {
  const quote = uniqueQuote(table, { name: item.refName, base: base ?? '' });
  if (quote.match === 'none') {
    return unpriced(NO_PRICE);
  }
  const { variant } = quote.line;
  // With no line of the base on the glass the quote is another base's: another item's price.
  if (base !== null && variant !== null && variant !== base) {
    return unpriced(`poe.ninja prices it on ${variant} only`);
  }
  return {
    price: priceOf(quote.line.chaos, quote.line.divines),
    why: null,
    warnings: [
      BY_NAME,
      ...(quote.others.length === 0 ? [] : ['the cheapest of several poe.ninja lines']),
      ...(quote.line.thin ? ['poe.ninja saw few listings of it'] : []),
    ],
  };
};

/** The price with its worth in exalted, the price window's unit of PoE2 (S25 R10). */
const withExalted = (priced: Priced, view: NinjaView): Priced => {
  const exaltedChaos = view.kind === 'ready' ? view.table.exaltedChaos : 0;
  return priced.price === null || exaltedChaos <= 0
    ? priced
    : { ...priced, price: { ...priced.price, exalted: priced.price.chaos / exaltedChaos } };
};

const poe2Price = (
  deps: PriceDeps,
  league: LeagueId,
  asked: Asked & { item: ItemName },
): Priced => {
  const { ninja } = deps.peers;
  if (ninja === undefined) {
    return unpriced('poe.ninja prices are not running');
  }
  const view = ninja.view(league);
  if (asked.item.kind === 'unique' && view.kind === 'ready') {
    return withExalted(poe2Unique(asked.item, asked.base, view), view);
  }
  const part = ninja.priceExchange(recordOf(asked.item), view);
  return part.ok
    ? withExalted(fromPart(part.value, poe2Notes(asked.item.refName, part.value, view)), view)
    : unpriced(refusalWords(part.error, view));
};

const poe1Price = (deps: PriceDeps, league: LeagueId, item: ItemName): Priced => {
  const pass = deps.peers.ninjaPoe1?.asked(league)?.pass ?? null;
  const part = priceExchangePoe1(recordOf(item), pass, { nowMs: deps.nowMs(), league });
  if (!part.ok) {
    return unpriced(refusalWords(part.error, null));
  }
  // A priced PoE1 line warns of one thing: the age of the pass.
  const priced = fromPart(part.value, part.value.warnings.length === 0 ? [] : ['old prices']);
  return item.kind === 'unique' && priced.price !== null
    ? { ...priced, warnings: [BY_NAME, ...priced.warnings] }
    : priced;
};

/** The one record the screen can mean: a unique where its base was read, else the only record of the name. */
const meant = ({ names, base }: Asked): ItemName | null => {
  const fitting = base === null ? names : names.filter(({ kind }) => kind === 'unique');
  return fitting.length === 1 ? (fitting[0] ?? null) : null;
};

export const createPriceByName =
  (deps: PriceDeps): PriceByName =>
  (game, asked) => {
    const item = meant(asked);
    if (item === null) {
      return unpriced('two items share this name');
    }
    const league = deps.league(game);
    if (league === null) {
      return unpriced(`no ${game} league is set`);
    }
    return game === 'poe1'
      ? poe1Price(deps, league, item)
      : poe2Price(deps, league, { ...asked, item });
  };
