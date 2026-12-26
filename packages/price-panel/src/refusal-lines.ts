// What the panel says for each refusal (S20 R20): one plain sentence per reason, what happened and what to do, and whether a second try can fix it. From the reason alone (S1 R17), so a sentence holds for every cause of its reason; the daemon's own text stays under it as a small copyable detail. Exports refusalLineOf.
import type { PriceRefusalReason } from '@exile-workbench/contracts';

export type RefusalLine = {
  readonly text: string;
  /** A second ask can answer: the card offers "Try again" once no wait is left. */
  readonly retry: boolean;
  /** The longer check, as a title. */
  readonly title?: string;
};

const LINES: Readonly<Record<PriceRefusalReason, RefusalLine>> = {
  'bad-request': {
    text: 'This copy of the item could not be used: press the price key on the item again.',
    retry: false,
  },
  'not-advanced': {
    text: 'The copy has no modifier details: press the price key on the item again.',
    retry: false,
  },
  'not-ported': {
    text: 'Price checks do not cover this kind of item yet: search the trade site instead.',
    retry: false,
  },
  'not-tradeable': {
    text: 'This item cannot be traded, so there is nothing to price.',
    retry: false,
  },
  'line-not-read': {
    text: 'One line of this item is not known yet: search the trade site without it.',
    retry: false,
  },
  'unmapped-lines': {
    text: 'Some lines of this item are not known yet: search the trade site without them.',
    retry: false,
  },
  'no-trade-id': {
    text: 'The trade site cannot search for a line of this item: search without it.',
    retry: false,
  },
  'unidentified-rare': {
    text: 'This item is not identified: identify it, then check its price.',
    retry: false,
  },
  'no-searchable-stat': {
    text: 'Nothing on this item can be compared: search the trade site for its base.',
    retry: false,
  },
  budget: {
    text: 'Too many price checks in a short time: try again after a short wait.',
    retry: true,
  },
  'rate-limited': {
    text: 'The trade site asked for a pause: try again after a short wait.',
    retry: true,
  },
  'trade-error': {
    text: 'The trade site refused this search: try again, or search there yourself.',
    retry: true,
  },
  upstream: {
    text: 'The price check broke off: try again in a moment.',
    retry: true,
  },
  'no-league': {
    text: 'No running league is chosen: choose one in Configure, from the tray icon.',
    retry: true,
  },
  'no-rates': {
    text: 'Currency rates are not loaded yet: try again in a minute.',
    retry: true,
  },
  'no-exchange-prices': {
    text: 'The currency exchange has no price for this item yet: try again later.',
    retry: true,
  },
  'session-refused': {
    text: 'The trade site is under maintenance, your login there has ended, or trade is switched off: check Configure, from the tray icon.',
    retry: true,
    title:
      'Open the trade site in your browser: if a search works there, log in again in Configure, Trade session; if it does not, it is maintenance, so wait.',
  },
  'store-unavailable': {
    text: 'Saved prices cannot be opened: restart Exile Workbench, then try again.',
    retry: true,
  },
  'no-game-data': {
    text: 'Game data could not be loaded: restart Exile Workbench, then try again.',
    retry: true,
  },
  stopping: {
    text: 'Price checks are restarting: try again in a moment.',
    retry: true,
  },
  'one-sender': {
    text: 'The connection to the trade site is not ready: try again in a moment.',
    retry: true,
  },
} as const;

/** A reason this build does not know (a newer daemon's), or a refusal with none. */
const UNKNOWN = {
  text: 'This item could not be priced: try again, or search the trade site.',
  retry: true,
} as const satisfies RefusalLine;

export const refusalLineOf = (reason: PriceRefusalReason | null): RefusalLine =>
  reason === null ? UNKNOWN : LINES[reason];
