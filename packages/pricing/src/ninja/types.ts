// The view S4 reads (S8 interfaces): NinjaView, RateTable, ExchangePart and ExchangeRefusal as the spec's types block.
import type {
  CurrencyId,
  LeagueId,
  NinjaExchangeType,
  NinjaPriceTable,
  RatesFrom,
} from '@exile-workbench/contracts';

export type NinjaView =
  | {
      readonly kind: 'ready';
      readonly league: LeagueId;
      readonly table: NinjaPriceTable;
      readonly from: RatesFrom;
      readonly ageMs: number;
      readonly refreshDue: boolean;
      readonly missingTypes: NinjaExchangeType[];
    }
  | {
      readonly kind: 'missing';
      readonly league: LeagueId | null;
      readonly reason:
        'no-league' | 'no-pass' | 'too-old' | 'unreadable' | 'store-unavailable' | 'disabled';
      /** `unlisted` (amendment 11.12.2026): poe.ninja does not list the league yet, the job asks again every 5 min. */
      readonly fill: 'idle' | 'under-way' | 'standing-down' | 'unlisted';
      readonly fillWaitMs: number | null;
      readonly storeReason: string | null;
    };

/** S4's input: chaos per unit of a currency, `null` when unpriced. */
export type RateTable = {
  readonly rateOf: (currency: CurrencyId) => number | null;
  readonly from: RatesFrom;
};

export type ExchangePart = {
  readonly status: 'ok' | 'no-market';
  readonly price: { readonly amount: number; readonly currency: 'chaos' } | null;
  readonly divine: number | null;
  /** `exalted` absent on a PoE1 pass with no exalted rate. */
  readonly rates: { readonly divine: number; readonly exalted?: number };
  readonly ratesFrom: RatesFrom;
  readonly basis: 'exchange' | null;
  readonly warnings: string[];
  readonly stack?: { readonly size: number; readonly total: number };
  readonly thin?: true;
  readonly spend: { readonly searches: 0; readonly fetches: 0 };
  readonly comparables: 0;
};

/** The three reasons are S1 R17's `PriceRefusalReason` values. */
export type ExchangeRefusal =
  | {
      readonly reason: 'no-rates';
      readonly missing: ('divine' | 'exalted')[];
      readonly text: string;
    }
  | {
      readonly reason: 'no-exchange-prices';
      readonly types: NinjaExchangeType[];
      readonly downloading: boolean;
      readonly text: string;
    }
  | { readonly reason: 'store-unavailable'; readonly text: string };
