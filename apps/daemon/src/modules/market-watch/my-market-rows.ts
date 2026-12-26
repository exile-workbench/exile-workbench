// The My market rows (S12b R21): one row per listed own listing in R1's order, its newest run's band in the ask's own
// currency, the reprice verdict and the next cut. Pure: the route reads the ports and hands the rows in.
import {
  parseJson,
  PRICE_RUN_VERSION,
  PriceRunSchema,
  type MyMarketRow,
  type PriceRun,
} from '@exile-workbench/contracts';
import { inAskCurrency, nextCut, repriceVerdict } from '@exile-workbench/pricing';
import type { CheckRow, OwnListing, QueueView, RunLink, Sold } from '@exile-workbench/store';
import { isStaleRefusal, refusedText } from './refused.ts';
import type { MarketWatchSettings } from './settings.ts';
import { underLowSinceOf } from './under-low.ts';

export type RowsLog = {
  readonly warn: (
    obj: { readonly listingId: string; readonly checkId: number },
    msg: string,
  ) => void;
};

const runOf = (row: CheckRow | undefined): PriceRun | null => {
  if (row === undefined || row.answer === null || row.answerV !== PRICE_RUN_VERSION) {
    return null;
  }
  const parsed = parseJson(row.answer, PriceRunSchema, 'PriceRun');
  return parsed.ok ? parsed.value : null;
};

/** R21 (13.12.2026): the reason of a newest check that was refused, in place of R19's run-less 'not priced yet'. */
const refusedVerdict = (row: CheckRow | undefined): MyMarketRow['verdict'] | null =>
  row === undefined || row.refusal === null
    ? null
    : { action: 'silent', reason: refusedText(row.refusal), target: null };

const bandOf = (run: PriceRun | null, currency: string): MyMarketRow['band'] => {
  if (run === null || run.band === null) {
    return null;
  }
  const low = inAskCurrency(run.band.low, currency, run.rates);
  const high = inAskCurrency(run.band.high, currency, run.rates);
  return low === null || high === null ? null : { low, high, currency };
};

const pricedOf = (kind: 'cold-start' | 'replay' | undefined): MyMarketRow['priced'] =>
  kind ?? 'never';

/** S12c R17: the row's sale from soldMap, null when unsold. */
const soldOf = (sold: Sold | undefined): MyMarketRow['sold'] =>
  sold === undefined ? null : { at: sold.soldAt, amount: sold.amount, currency: sold.currency };

/** The listing's newest run and its stored row; a refusal an older version wrote is no run (R3). */
const newestOf = (
  d: { readonly view: QueueView; readonly rows: ReadonlyMap<number, CheckRow> },
  listing: OwnListing,
): { readonly newest: RunLink | null; readonly row: CheckRow | undefined } => {
  const newest = d.view.newestRun(listing.listingId);
  const row = newest === null ? undefined : d.rows.get(newest.checkId);
  return isStaleRefusal(row) ? { newest: null, row: undefined } : { newest, row };
};

/** R21. `rows` are the price_checks rows of every listing's newest run, by id. */
export const myMarketRows = (d: {
  readonly listings: readonly OwnListing[];
  readonly view: QueueView;
  readonly rows: ReadonlyMap<number, CheckRow>;
  /** S12c R17: soldMap's answer, read once per page. */
  readonly sold: ReadonlyMap<string, Sold>;
  readonly settings: Pick<MarketWatchSettings, 'cutPercent' | 'cutHours'>;
  readonly nowMs: number;
  readonly log: RowsLog;
}): MyMarketRow[] =>
  d.listings
    .filter((l) => l.goneAtMs === null)
    .flatMap((l): MyMarketRow[] => {
      const { newest, row } = newestOf(d, l);
      const run = runOf(row);
      if (newest !== null && row !== undefined && row.answer !== null && run === null) {
        // A stored answer that does not parse is skipped and logged, never shown.
        d.log.warn({ listingId: l.listingId, checkId: newest.checkId }, 'my-market row unreadable');
        return [];
      }
      const ask =
        l.ask === null
          ? null
          : { amount: l.ask.amount, currency: l.ask.currency, priceType: l.ask.priceType };
      const underLowSinceMs = underLowSinceOf(d.view.runs(l.listingId), l.ask?.indexedAtMs ?? null);
      const verdict =
        refusedVerdict(row) ?? repriceVerdict({ run, ask, underLowSinceMs, nowMs: d.nowMs });
      const cut = nextCut({
        ask: ask?.amount ?? null,
        firstSeenMs: l.firstSeenMs,
        nowMs: d.nowMs,
        cutPercent: d.settings.cutPercent,
        cutHours: d.settings.cutHours,
      });
      const deferral = d.view.deferral(l.listingId);
      return [
        {
          listingId: l.listingId,
          firstSeenMs: l.firstSeenMs,
          ask,
          band: bandOf(run, ask?.currency ?? 'chaos'),
          status: newest?.status ?? null,
          checkTs: newest?.ts ?? null,
          comparablesN: run?.comparables ?? null,
          verdict: { action: verdict.action, reason: verdict.reason, target: verdict.target },
          nextCut: cut,
          deferredUntil:
            deferral === null || deferral.deferredUntil === 0 ? null : deferral.deferredUntil,
          priced: pricedOf(newest?.kind),
          sold: soldOf(d.sold.get(l.listingId)),
        },
      ];
    });
