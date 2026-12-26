// The stash store's types (S29 R9, R10, R15): the tabs GGG listed, the walks over them, each walk's items.
import type { LeagueId, Result, StashSnapshotsAnswer } from '@exile-workbench/contracts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';

/** A tab as GGG's list names it. */
export type StashTabDraft = {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly tabIndex: number;
  /** `#rrggbb`. */
  readonly colour: string | null;
};

export type StashTabRow = StashTabDraft & {
  readonly tracked: boolean;
  readonly firstSeenAtMs: number;
  readonly lastSeenAtMs: number;
};

/** TS-MOD-27: the answer's one member, both counts or neither. */
type StashItemCounts = NonNullable<StashSnapshotsAnswer['snapshots'][number]['itemCounts']>;

export type StashSnapshotRow = {
  readonly id: number;
  readonly takenAtMs: number;
  /** Null = open; the other close members are null with it. */
  readonly closedAtMs: number | null;
  readonly complete: boolean | null;
  /** Over the priced items, of a complete walk with a poe.ninja pass only. */
  readonly totalChaos: number | null;
  readonly divineChaos: number | null;
  /** The download of the poe.ninja pass the items are priced by, null with none. */
  readonly passAtMs: number | null;
  readonly tabsWalked: number | null;
  readonly error: string | null;
  /** The items priced of those walked, of a complete walk closed since the counts were kept; absent otherwise. */
  readonly itemCounts?: StashItemCounts;
};

/** An item of a walked tab, before its price. */
export type StashItemDraft = {
  readonly itemId: string;
  readonly typeLine: string;
  readonly baseType: string;
  readonly name: string;
  readonly frameType: number;
  readonly stackSize: number | null;
  readonly ilvl: number | null;
};

export type StashItemRow = StashItemDraft & {
  readonly tabId: string;
  /** Null exactly when `matchKind` is `none`: unpriced, never zero. */
  readonly unitChaos: number | null;
  /** `approx`: the cheapest of several lines nothing tells apart. */
  readonly matchKind: 'exact' | 'approx' | 'none';
};

/** R10: how a walk ended. */
export type SnapshotClose = {
  readonly tabsWalked: number;
  readonly closedAtMs: number;
  readonly passAtMs: number | null;
} & (
  | {
      readonly complete: true;
      readonly totalChaos: number | null;
      readonly divineChaos: number | null;
      readonly itemCounts?: StashItemCounts;
    }
  | { readonly complete: false; readonly error: string }
);

/** R16: a closed snapshot whose items are held. `pruning`: marked, its delete not finished. */
export type HeldSnapshot = {
  readonly id: number;
  readonly league: LeagueId;
  readonly takenAtMs: number;
  readonly complete: boolean;
  readonly pruning: boolean;
};

/** The items page's key (R15): rows strictly after it. */
export type StashItemCursor = { readonly tabId: string; readonly itemId: string };

/** `ctx.store.stash`: the stash module only. */
export type StashStore = {
  /** One statement for the whole list. A new tab is tracked unless its type is `NormalStash`; a known one keeps its choice. */
  readonly upsertTabs: (
    league: LeagueId,
    tabs: readonly StashTabDraft[],
    nowMs: number,
  ) => Promise<Result<void, StoreWriteError>>;
  readonly setTracked: (
    league: LeagueId,
    id: string,
    tracked: StashTabRow['tracked'],
  ) => Promise<Result<'changed' | 'same', 'not-found' | StoreWriteError>>;
  readonly openSnapshot: (
    league: LeagueId,
    nowMs: number,
  ) => Promise<Result<number, StoreWriteError>>;
  /** The tab's items in one transaction, all or none. */
  readonly writeTabItems: (
    snapshotId: number,
    tabId: string,
    items: readonly Omit<StashItemRow, 'tabId'>[],
  ) => Promise<Result<void, StoreWriteError>>;
  readonly closeSnapshot: (
    id: number,
    close: SnapshotClose,
  ) => Promise<Result<'closed', 'already-closed' | StoreWriteError>>;
  /** Closes every open snapshot incomplete, `interrupted`; answers how many. */
  readonly closeInterrupted: (nowMs: number) => Promise<Result<number, StoreWriteError>>;
  readonly tabs: (league: LeagueId) => Result<readonly StashTabRow[], StoreReadError>;
  /** Newest first, strictly older than snapshot `before`. */
  readonly snapshots: (
    league: LeagueId,
    before: number | null,
    limit: number,
  ) => Result<readonly StashSnapshotRow[], StoreReadError>;
  readonly items: (
    snapshotId: number,
    after: StashItemCursor | null,
    limit: number,
  ) => Result<readonly StashItemRow[], StoreReadError>;
  readonly newestComplete: (league: LeagueId) => Result<StashSnapshotRow | null, StoreReadError>;
  /** R16: by id. */
  readonly heldSnapshots: () => Result<readonly HeldSnapshot[], StoreReadError>;
  /** Marks the closed snapshot and deletes at most `limit` of its items, one transaction; answers how many. */
  readonly pruneItems: (
    snapshotId: number,
    nowMs: number,
    limit: number,
  ) => Promise<Result<number, StoreWriteError>>;
  /** True once the snapshot's items are no longer kept, the delete finished or not. */
  readonly itemsPruned: (snapshotId: number) => Result<boolean, StoreReadError>;
};
