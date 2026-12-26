// The saved rows (spec `data`, R22, R33): the bank's plain-data state in monotonic instants and its wall-clock encoding.
import type { BankIncidentV1, Family } from '@exile-workbench/contracts';
import type { WindowSpec } from './window.ts';

/** Wire rows, wall epoch ms (spec `data`). */
type WindowRowV1 = WindowSpec & { readonly releasesMs: readonly number[] };
type ForeignBurnV1 = { readonly atMs: number; readonly requests: number };
type FamilyRowV1 = {
  readonly name: Family;
  readonly gateUntilMs: number;
  readonly windows: readonly WindowRowV1[];
  readonly foreignBurns: readonly ForeignBurnV1[];
};
type BankSnapshotV1 = {
  readonly v: 1;
  readonly savedAtMs: number;
  readonly families: readonly FamilyRowV1[];
  readonly backgroundSearchesMs: readonly number[];
};
type BankHistoryV1 = {
  readonly v: 1;
  readonly savedAtMs: number;
  readonly family: FamilyRowV1;
};

/** In-memory state, monotonic instants (R33). Task 20 maps the limiters to and from it. */
export type WindowState = WindowSpec & { readonly releasesMs: readonly number[] };
export type ForeignBurnState = { readonly atMs: number; readonly requests: number };
/** `gateUntilMs` 0 = no gate. */
export type FamilyState = {
  readonly gateUntilMs: number;
  readonly windows: readonly WindowState[];
  readonly foreignBurns: readonly ForeignBurnState[];
};
/** One ring entry: `BankIncidentV1` with the monotonic `atMs` in place of the wall `tsMs`. */
export type IncidentState = Omit<BankIncidentV1, 'tsMs'> & { readonly atMs: number };
type HistoryState = { readonly account: string; readonly family: FamilyState };
/** One identity's state. `families` never holds `history`: that row is the account's (R9). */
export type BankStateV = {
  readonly families: ReadonlyMap<Family, FamilyState>;
  readonly history: HistoryState | null;
  readonly backgroundSearchesMs: readonly number[];
  readonly incidents: readonly IncidentState[];
};

export type EncodedRows = {
  readonly snapshot: BankSnapshotV1;
  readonly histories: readonly BankHistoryV1[];
  readonly incidents: readonly BankIncidentV1[];
};

// R33: mono -> wall at save. Rounded up, so a restored release or gate never frees early.
const wallOf =
  (wallNow: number, monoNow: number) =>
  (monoMs: number): number =>
    Math.ceil(wallNow - monoNow + monoMs);

const encodeFamily = (
  name: Family,
  family: FamilyState,
  clock: { readonly toWall: (monoMs: number) => number; readonly monoNow: number },
): FamilyRowV1 => {
  const { toWall, monoNow } = clock;
  return {
    name,
    gateUntilMs: family.gateUntilMs > monoNow ? toWall(family.gateUntilMs) : 0,
    windows: family.windows.map((w) => ({
      rule: w.rule,
      max: w.max,
      periodMs: w.periodMs,
      timeoutMs: w.timeoutMs,
      releasesMs: w.releasesMs.map(toWall),
    })),
    foreignBurns: family.foreignBurns.map((b) => ({ atMs: toWall(b.atMs), requests: b.requests })),
  };
};

const byName = (a: FamilyRowV1, b: FamilyRowV1): number => {
  if (a.name === b.name) {
    return 0;
  }
  return a.name < b.name ? -1 : 1;
};

/** The rows of one identity at `wallNow` (R22): families sorted by name, so equal state encodes to equal bytes. */
export const encodeSnapshot = (
  state: BankStateV,
  wallNow: number,
  monoNow: number,
): EncodedRows => {
  const toWall = wallOf(wallNow, monoNow);
  const clock = { toWall, monoNow };
  const families = [...state.families.entries()]
    .filter(([name]) => name !== 'history')
    .map(([name, family]) => encodeFamily(name, family, clock))
    .sort(byName);
  const history = state.history;
  return {
    snapshot: {
      v: 1,
      savedAtMs: wallNow,
      families,
      backgroundSearchesMs: state.backgroundSearchesMs.map(toWall),
    },
    histories:
      history === null
        ? []
        : [
            {
              v: 1,
              savedAtMs: wallNow,
              family: encodeFamily('history', history.family, clock),
            },
          ],
    incidents: state.incidents.map(({ atMs, ...rest }) => ({ ...rest, tsMs: toWall(atMs) })),
  };
};
