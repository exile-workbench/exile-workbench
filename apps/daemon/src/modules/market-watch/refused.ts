// A refused cold start (S12b R3, R5, R21): the reason its row stores, the words the user reads, and whether the row is this version's.
import {
  LISTING_INPUT_VERSION,
  type ItemRefusal,
  type ListingRefusal,
} from '@exile-workbench/game-data';
import type { PricingInput } from '@exile-workbench/pricing';
import type { CheckRow, QueueView, RunLink } from '@exile-workbench/store';
import type { MarketWatchPorts } from './store-adapter.ts';

/** What the `refusal` column of a refused cold start holds. */
export type RefusedReason =
  | ItemRefusal['reason']
  | NonNullable<ListingRefusal['cause']>
  | 'unique-candidates'
  | 'exchange-kind'
  | 'stack-ask';

const WORDS = {
  'bad-request': 'the listing could not be read',
  'exchange-kind': "sold in the game's currency exchange: see its price there",
  'line-not-read': 'the price check cannot read a line of this item',
  'no-trade-id': 'the trade site cannot search a line of this item',
  'not-advanced': 'the listing shows too little of this item',
  'not-ported': 'the price check does not price this kind of item',
  'not-tradeable': 'this item does not trade',
  'stack-ask': 'a stack: not known yet if its ask is for one piece or for all',
  'unidentified-rare': 'unidentified: nothing to price yet',
  'unique-candidates': 'unidentified: it can be one of several uniques',
  'unmapped-lines': 'the trade site cannot search a line of this item',
  'unreadable-listing': 'the listing holds a part this version cannot read',
  'unrevealed-modifier': 'unrevealed modifier: reveal it to get a price',
} as const satisfies Readonly<Record<RefusedReason, string>>;

const isReason = (stored: string): stored is RefusedReason => Object.hasOwn(WORDS, stored);

export type Refused = { readonly reason: RefusedReason; readonly error: string };

/** R5: a PoE2 input whose price could not judge the ask, or null. */
export const unjudgedOf = ({ game, mode, item }: PricingInput): Refused | null => {
  if (game !== 'poe2') {
    return null;
  }
  // The exchange answers one price and no band; PoE2 lists no such item.
  if (mode === 'exchange') {
    return { reason: 'exchange-kind', error: 'an item of the currency exchange' };
  }
  // yagni: whether an ask is for the piece or the stack is in no recorded row; price it once one tells.
  return (item.stackSize ?? 1) > 1
    ? { reason: 'stack-ask', error: `a stack of ${String(item.stackSize)}` }
    : null;
};

/** The words of a stored reason; one no table row names (a later build's) reads plainly. */
export const refusedText = (stored: string): string =>
  isReason(stored) ? WORDS[stored] : 'the price check refused this item';

/** A refusal an older version wrote: this one may price the item, so the row counts as no run. */
export const isStaleRefusal = (row: CheckRow | undefined): boolean =>
  row?.kind === 'refused' && row.rulesV !== LISTING_INPUT_VERSION;

/** R3's newest run of a listing, a stale refusal left out. */
export const currentRunOf =
  (view: QueueView, ports: Pick<MarketWatchPorts, 'sourceRows'>): QueueView['newestRun'] =>
  (id): RunLink | null => {
    const newest = view.newestRun(id);
    if (newest === null || newest.status !== null) {
      return newest;
    }
    const rows = ports.sourceRows(view, id);
    const row = rows.ok ? rows.value.find((r) => r.id === newest.checkId) : undefined;
    return isStaleRefusal(row) ? null : newest;
  };
