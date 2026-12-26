// buildNinjaView (S8 R15, R29): ready from the newest servable stored pass, else from held Currency rates, else missing with its reason.
import {
  NINJA_EXCHANGE_TYPES,
  type LeagueId,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import type { NinjaView } from './types.ts';

/** A pass is served while its age (wall) is below this (R15). */
const MAX_SERVABLE_AGE_MS = 10800000;

/** From this age a servable pass is due a refresh (R8). */
const REFRESH_DUE_AGE_MS = 3600000;

/** A stamp further ahead of the wall clock than this is not servable (R8). */
const MAX_FUTURE_MS = 60000;

type Missing = Extract<NinjaView, { kind: 'missing' }>;

/** The newest stored row, its `prices` parsed by the caller once per row: `null` when it does not read (R30). */
type StoredPass = {
  readonly id: number;
  readonly firstDownloadMs: number;
  readonly table: NinjaPriceTable | null;
};

/** The pass under way's Currency body, derived alone (R15, R31). */
type HeldCurrency = { readonly downloadedMs: number; readonly table: NinjaPriceTable };

type ViewInput = {
  readonly league: LeagueId | null;
  readonly newestRow: StoredPass | null;
  readonly heldCurrency: HeldCurrency | null;
  readonly enabled: boolean;
  /** The store read's error text, `null` when the last read succeeded. */
  readonly storeReason: string | null;
  readonly fill: { readonly state: Missing['fill']; readonly waitMs: number | null };
  readonly wallMs: number;
  /**
   * S16 A16: the game's league epoch, null or absent with none: a pass or held Currency downloaded before it priced
   * another economy under the same league name and is not servable.
   */
  readonly notBeforeMs?: number | null;
};

const ageOf = (stampMs: number, wallMs: number): number | null => {
  const ageMs = wallMs - stampMs;
  return ageMs < MAX_SERVABLE_AGE_MS && -ageMs <= MAX_FUTURE_MS ? ageMs : null;
};

/** A16: the stamp's age while servable: under MAX_SERVABLE_AGE_MS, not far ahead, not before the league epoch. */
const servableAge = (stampMs: number, input: ViewInput): number | null =>
  stampMs < (input.notBeforeMs ?? -Infinity) ? null : ageOf(stampMs, input.wallMs);

/** R15, A16: a row past its age or from before the league epoch. */
const tooOld = (firstDownloadMs: number, input: ViewInput): boolean =>
  input.wallMs - firstDownloadMs >= MAX_SERVABLE_AGE_MS ||
  firstDownloadMs < (input.notBeforeMs ?? -Infinity);

const missingReason = (input: ViewInput): Missing['reason'] => {
  const { league, newestRow, enabled, storeReason } = input;
  if (league === null) {
    return 'no-league';
  }
  if (storeReason !== null) {
    return 'store-unavailable';
  }
  if (!enabled) {
    return 'disabled';
  }
  if (newestRow === null) {
    return 'no-pass';
  }
  if (newestRow.table === null) {
    return 'unreadable';
  }
  return tooOld(newestRow.firstDownloadMs, input) ? 'too-old' : 'no-pass';
};

export const buildNinjaView = (input: ViewInput): NinjaView => {
  const { league, newestRow, heldCurrency, fill, storeReason } = input;
  if (league !== null) {
    const rowAge = newestRow === null ? null : servableAge(newestRow.firstDownloadMs, input);
    if (newestRow?.table && rowAge !== null) {
      const { table } = newestRow;
      return {
        kind: 'ready',
        league,
        table,
        from: {
          source: 'archived',
          downloadedMs: newestRow.firstDownloadMs,
          bodySha256: table.currencySha256,
          overviewId: newestRow.id,
        },
        ageMs: rowAge,
        refreshDue: rowAge >= REFRESH_DUE_AGE_MS,
        missingTypes: NINJA_EXCHANGE_TYPES.filter((t) => !table.readTypes.includes(t)),
      };
    }
    const heldAge = heldCurrency === null ? null : servableAge(heldCurrency.downloadedMs, input);
    if (heldCurrency !== null && heldAge !== null) {
      return {
        kind: 'ready',
        league,
        table: heldCurrency.table,
        from: {
          source: 'held',
          downloadedMs: heldCurrency.downloadedMs,
          bodySha256: heldCurrency.table.currencySha256,
        },
        ageMs: heldAge,
        refreshDue: heldAge >= REFRESH_DUE_AGE_MS,
        missingTypes: NINJA_EXCHANGE_TYPES.filter((t) => t !== 'Currency'),
      };
    }
  }
  return {
    kind: 'missing',
    league,
    reason: missingReason(input),
    fill: fill.state,
    fillWaitMs: fill.waitMs,
    storeReason,
  };
};
