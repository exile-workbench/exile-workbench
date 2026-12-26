// The Sales view (S15b R19, R21): pure cells of the ledger rows and the three KPI totals, no vue (D-S15bP-1).
import { itemSummaryOf, type HubGame, type SalesRow } from '@exile-workbench/contracts';
import { fmtAgo, fmtDateTime, hasTime } from '../../shell/time.ts';
import { groupedAmount, MISSING, priceAmount } from '../shared/text.ts';

const DAY_MS = 86_400_000;

/** The table's columns in paint order: the ledger price before the last-seen ask (R19). */
export const SALES_COLUMNS = ['Item', 'Sold for', 'Ask then', 'Link', 'When'] as const;

/** The window ToggleGroup (R20), default `30 d`. */
export const WINDOWS = [
  { label: '7 d', ms: 7 * DAY_MS, none: 'no sales in the last 7 days' },
  { label: '30 d', ms: 30 * DAY_MS, none: 'no sales in the last 30 days' },
  { label: 'All', ms: null, none: 'no sales yet' },
] as const satisfies readonly {
  readonly label: string;
  readonly ms: number | null;
  /** What an empty ledger reads. */
  readonly none: string;
}[];

const LINK_TIPS = {
  listed: 'shop-watch saw this listing: Ask then is its last-seen ask',
  ledger: 'a sale the shop never listed: no ask is known',
} as const;

export type SaleCells = {
  /** `<listingId>:<soldAt>`, unique per sale (a relist sells again at another time). */
  readonly key: string;
  readonly label: string;
  readonly sub: string | null;
  readonly soldText: string;
  readonly askText: string;
  readonly link: 'listed' | 'ledger';
  readonly linkTip: string;
  readonly whenText: string;
  readonly whenTip: string;
};

const askText = (ask: SalesRow['ask']): string =>
  ask === null || ask.amount === null
    ? MISSING
    : `${priceAmount(ask.amount)} ${ask.currency ?? ''}`.trim();

/** One row's cells, in the rows' order. */
export const saleRows = (rows: readonly SalesRow[], nowMs: number): readonly SaleCells[] =>
  rows.map((row) => {
    const summary = itemSummaryOf(row.item, row.listingId);
    const link = row.stamped ? 'listed' : 'ledger';
    return {
      key: `${row.listingId}:${String(row.soldAt)}`,
      label: summary.label,
      sub: summary.sub,
      soldText: `${priceAmount(row.price.amount)} ${row.price.currency}`,
      askText: askText(row.ask),
      link,
      linkTip: LINK_TIPS[link],
      whenText: hasTime(row.soldAt) ? fmtAgo(row.soldAt, nowMs) : MISSING,
      whenTip: hasTime(row.soldAt) ? fmtDateTime(row.soldAt) : MISSING,
    };
  });

/** A sale is in a window when it is at most windowMs old; a sale after now is in every window, null is All. */
export const inWindow = (soldAt: number, windowMs: number | null, nowMs: number): boolean =>
  windowMs === null || nowMs - soldAt <= windowMs;

export type SalesTotal = {
  readonly count: number;
  /** null when a priced row of the window has no divine rate: a partial sum would understate (D-S15b-9). */
  readonly divine: number | null;
  readonly exalted: number;
  /** Rows with no chaos value or no exalted rate: counted, adding nothing. */
  readonly unpriced: number;
};

const totalOf = (rows: readonly SalesRow[]): SalesTotal => {
  let divine: number | null = 0;
  let exalted = 0;
  let unpriced = 0;
  for (const { chaosValue, rates } of rows) {
    if (chaosValue === null || rates.exalted === null) {
      unpriced += 1;
      continue;
    }
    exalted += chaosValue / rates.exalted;
    divine = rates.divine === null || divine === null ? null : divine + chaosValue / rates.divine;
  }
  return { count: rows.length, divine, exalted, unpriced };
};

type Windows<T> = { readonly h24: T; readonly d7: T; readonly d30: T };

const windowed =
  <T>(total: (rows: readonly SalesRow[]) => T) =>
  (rows: readonly SalesRow[], nowMs: number): Windows<T> => {
    const within = (ms: number): T => total(rows.filter((row) => inWindow(row.soldAt, ms, nowMs)));
    return { h24: within(DAY_MS), d7: within(7 * DAY_MS), d30: within(30 * DAY_MS) };
  };

/** The KPI cells `24 h`, `7 d`, `30 d` over the rows on screen, each row at its own rates (R21). */
export const salesTotals = (rows: readonly SalesRow[], nowMs: number): Windows<SalesTotal> =>
  windowed(totalOf)(rows, nowMs);

/** One KPI cell as painted: the divine total, the second total, and why an amount is missing. */
export type SalesKpi = {
  readonly count: number;
  /** Null paints no divine total. */
  readonly divine: string | null;
  /** The missing mark: nothing in the window has a price. */
  readonly second: string;
  readonly noDivineRate: boolean;
  readonly unpriced: number;
};

const kpiOf = ({ count, divine, exalted, unpriced }: SalesTotal): SalesKpi => {
  const nothing = count > 0 && unpriced === count;
  return {
    count,
    divine: nothing || divine === null ? null : `${groupedAmount(roundTotal(divine))} divine`,
    second: nothing ? MISSING : `${groupedAmount(roundTotal(exalted))} exalted`,
    noDivineRate: divine === null,
    unpriced,
  };
};

// PoE1 counts in chaos: its poe.ninja pass carries no exalted rate, so totalOf would read every sale unpriced.
const kpiPoe1 = (rows: readonly SalesRow[]): SalesKpi => {
  const priced = rows.flatMap(({ chaosValue, rates }) =>
    chaosValue === null ? [] : [{ chaosValue, divine: rates.divine }],
  );
  const noDivineRate = priced.some((row) => row.divine === null);
  const nothing = priced.length === 0 && rows.length > 0;
  const sum = (of: (row: (typeof priced)[number]) => number): number =>
    priced.reduce((total, row) => total + of(row), 0);
  return {
    count: rows.length,
    divine:
      nothing || noDivineRate
        ? null
        : `${groupedAmount(sum((r) => r.chaosValue / (r.divine ?? 1)))} divine`,
    second: nothing ? MISSING : `${groupedAmount(sum((r) => r.chaosValue))} chaos`,
    noDivineRate,
    unpriced: rows.length - priced.length,
  };
};

const kpiOfGame = (game: HubGame): ((rows: readonly SalesRow[]) => SalesKpi) =>
  game === 'poe1' ? kpiPoe1 : (rows) => kpiOf(totalOf(rows));

/** The three KPI cells of a game. */
export const salesKpis = (
  game: HubGame,
  rows: readonly SalesRow[],
  nowMs: number,
): Windows<SalesKpi> => windowed(kpiOfGame(game))(rows, nowMs);

/** The All cell, shown while the window is All: every held sale (hub live check 10.12.2026; R21 names three cells). */
export const salesKpiAll = (game: HubGame, rows: readonly SalesRow[]): SalesKpi =>
  kpiOfGame(game)(rows);

/** R11's rule for a shown total: one decimal under 10, an integer from 10, a positive total at least 0.1, zero stays 0. */
export const roundTotal = (amount: number): number => {
  if (amount <= 0) {
    return 0;
  }
  return Math.max(0.1, amount >= 10 ? Math.round(amount) : Math.round(amount * 10) / 10);
};
