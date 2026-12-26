// The stored prices of uniques by name (S48 R45): the newest pass of the configured PoE2 league that read uniques, from the store as the Economy page reads it, never the view, whose read marks the league of interest and starts downloads (S8 R4).
import type { Game, LeagueId, NinjaPriceTable } from '@exile-workbench/contracts';
import { uniqueQuote } from '@exile-workbench/pricing';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import type { UniquePrice, UniquePrices } from '../../define-module.ts';
import { hasUniques, storedPassOf, type StoredPass } from './start-read.ts';

type UniquePricesDeps = {
  readonly store: Pick<NinjaStore, 'newest'>;
  readonly league: () => LeagueId | null;
  /** S16 A16: a pass downloaded before the league's epoch priced another economy. Null with none. */
  readonly notBeforeMs: () => number | null;
  /** Whether a unique's lines differ from copy to copy: its price is then one for them all, and no copy's own. */
  readonly linesVary: (name: string) => boolean;
};

/** The names asked, and the base their lines are read on: '' = every base (S17 R10). */
type Asked = { readonly names: readonly string[]; readonly base: string };

const priceOf = (table: NinjaPriceTable, name: string, base: string): UniquePrice | null => {
  const quote = uniqueQuote(table, { name, base });
  if (quote.match === 'none') {
    return null;
  }
  const { divines, chaos, listingCount, thin, variant } = quote.line;
  return {
    ...{ divines, chaos, exalted: chaos / table.exaltedChaos },
    ...{ listings: listingCount, thin, bases: quote.others.length + 1 },
    ...(base === '' || variant === null || variant === base ? {} : { offBase: true }),
  };
};

/** A pass that asks every type follows a fill within the hour while the league is of interest; further back is not looked. */
const LOOK_BACK_ROWS = 24;

const newestRows = (
  store: UniquePricesDeps['store'],
  league: LeagueId,
  n: number,
): readonly NinjaPassRow[] => {
  const read = store.newest(league, n);
  if (!read.ok) {
    throw new Error('the stored poe.ninja pass was not read', {
      cause: new Error(read.error.detail),
    });
  }
  return read.value;
};

/** The league's newest pass that read uniques, past the fills over it; null with none, or one from before the epoch. */
const passOf = ({ store, notBeforeMs }: UniquePricesDeps, league: LeagueId): StoredPass | null => {
  const row =
    newestRows(store, league, 1).find(hasUniques) ??
    newestRows(store, league, LOOK_BACK_ROWS).find(hasUniques);
  return row === undefined || row.first_download_ms < (notBeforeMs() ?? -Infinity)
    ? null
    : storedPassOf(row);
};

const pricesIn = (
  league: LeagueId,
  { table, firstDownloadMs }: StoredPass,
  { names, base, linesVary }: Asked & Pick<UniquePricesDeps, 'linesVary'>,
): UniquePrices =>
  table === null
    ? { state: 'unreadable', league }
    : {
        state: 'ready',
        league,
        downloadedAtMs: firstDownloadMs,
        prices: Object.fromEntries(
          names.map((name) => {
            const price = priceOf(table, name, base);
            return [
              name,
              price !== null && linesVary(name) ? { ...price, linesVary: true } : price,
            ];
          }),
        ),
      };

/** PoE2 alone: no PoE1 pass is read for it. With a `base` (S6 R49) a name's line of it is the price, else its cheapest. */
export const uniquePricesOf =
  (deps: UniquePricesDeps) =>
  (game: Game, names: readonly string[], base = ''): UniquePrices => {
    if (game !== 'poe2') {
      return { state: 'off', league: null };
    }
    const league = deps.league();
    if (league === null) {
      return { state: 'no-league', league };
    }
    const pass = passOf(deps, league);
    return pass === null
      ? { state: 'no-pass', league }
      : pricesIn(league, pass, { names, base, linesVary: deps.linesVary });
  };
