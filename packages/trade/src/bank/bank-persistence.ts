// The bank's persistence port (R22, R23, R24, R33): the start read and its retry, restore, and every save through the saver.
import type { BankPersistence, BankStateAccess, BankStateRead } from './bank.ts';
import { SNAPSHOT_UNREAD_RETRY_MS } from './constants.ts';
import { restore } from './restore.ts';
import { createSaver, type SaveRow, type Saver } from './saver.ts';
import { encodeSnapshot } from './snapshot.ts';
import type { BankStorePort } from './store-port.ts';
import type {
  BankLog,
  Cancel,
  MonotonicClock,
  RawRows,
  TransportIdentity,
  WallClock,
} from './types.ts';

export type BankPersistenceDeps = {
  readonly store: BankStorePort;
  readonly mono: MonotonicClock;
  readonly wall: WallClock;
  readonly log: BankLog;
  readonly identities: readonly TransportIdentity[];
};

type Encoded = { readonly content: string; readonly json: string };

type SaveOpts = { readonly force: boolean };

const keyOf = (row: SaveRow['row']): string => `${row.kind}:${row.id}`;

const HISTORY_COPY_PREFIX = 'history:';

// The row a rejected copy preserves: `history:<account>` copies the account's history row, any other the identity's snapshot.
const originalOf = (copy: SaveRow['row']): SaveRow['row'] =>
  copy.id.startsWith(HISTORY_COPY_PREFIX)
    ? { kind: 'history', id: copy.id.slice(HISTORY_COPY_PREFIX.length) }
    : { kind: 'snapshot', id: copy.id };

// `savedAtMs` changes on every encode, so the skip compares the row without it (R22 "byte-identical").
const encodeRow = (value: { readonly savedAtMs: number }): Encoded => ({
  content: JSON.stringify({ ...value, savedAtMs: 0 }),
  json: JSON.stringify(value),
});

/** R23: each identity's rows restored; a rejected row shared by identities (a history row) is copied once. */
const restoreAll = (
  deps: BankPersistenceDeps,
  access: BankStateAccess,
  rows: RawRows,
): SaveRow[] => {
  const copies = new Map<string, SaveRow>();
  for (const identity of deps.identities) {
    const restored = restore(
      {
        identity: identity.id,
        account: identity.account,
        snapshot: rows.snapshots[identity.id] ?? null,
        history: identity.account === null ? null : (rows.histories[identity.account] ?? null),
        incidents: rows.incidents[identity.id] ?? null,
      },
      { monoNow: deps.mono.now(), wallNow: deps.wall.now(), log: deps.log },
    );
    access.install(identity.id, restored);
    for (const copy of restored.rejectedCopies) {
      copies.set(keyOf(copy.row), copy);
    }
  }
  return [...copies.values()];
};

type RowEncoder = (state: BankStateRead, opts: SaveOpts) => SaveRow[];

// Snapshot and history rows for the saver. Incidents go through the coalesced put when they changed (R22).
const createRowEncoder = (
  deps: Pick<BankPersistenceDeps, 'store' | 'mono' | 'wall'>,
): RowEncoder => {
  const { store, mono, wall } = deps;
  /** The last row handed to the saver per key: an unchanged row is handed again byte for byte. */
  const lastRows = new Map<string, Encoded>();
  const lastIncidents = new Map<string, string>();

  const rowFor = (
    row: SaveRow['row'],
    value: { readonly savedAtMs: number },
    opts: SaveOpts,
  ): SaveRow => {
    const encoded = encodeRow(value);
    const last = lastRows.get(keyOf(row));
    const json = !opts.force && last?.content === encoded.content ? last.json : encoded.json;
    lastRows.set(keyOf(row), { content: encoded.content, json });
    return { row, json };
  };

  return (state, opts) => {
    const wallNow = wall.now();
    const monoNow = mono.now();
    const rows: SaveRow[] = [];
    const accounts = new Set<string>();
    for (const [id, identity] of state.identities) {
      const encoded = encodeSnapshot(identity, wallNow, monoNow);
      rows.push(rowFor({ kind: 'snapshot', id }, encoded.snapshot, opts));
      const account = identity.history?.account;
      const [history] = encoded.histories;
      if (account !== undefined && history !== undefined && !accounts.has(account)) {
        accounts.add(account);
        rows.push(rowFor({ kind: 'history', id: account }, history, opts));
      }
      const incidents = JSON.stringify(encoded.incidents);
      if (lastIncidents.get(id) !== incidents) {
        lastIncidents.set(id, incidents);
        store.put({ kind: 'incidents', id }, incidents);
      }
    }
    return rows;
  };
};

type CopyKeeper = {
  /** The rejected rows of a read; the first save after it carries them (R23). */
  readonly set: (rows: readonly SaveRow[]) => void;
  /** The copies a save starting at `nowMs` carries: the pending ones, at most once per read retry period. */
  readonly take: (nowMs: number) => readonly SaveRow[];
  /** A save that carried `sent` ended: stored copies are done, failed ones stay pending. */
  readonly settle: (sent: readonly SaveRow[], outcome: { readonly ok: boolean }) => void;
  /** Keys of the rows whose copy is not stored: they are not overwritten meanwhile (R23). */
  readonly held: () => ReadonlySet<string>;
};

const createCopyKeeper = (log: BankLog): CopyKeeper => {
  let copies: readonly SaveRow[] = [];
  let triedAtMs: number | null = null;
  return {
    set: (rows) => {
      copies = rows;
      triedAtMs = null;
    },
    // A dead store fails every copy: retrying it with every save would double each pass (R24's 500 ms).
    take: (nowMs) => {
      if (
        copies.length === 0 ||
        (triedAtMs !== null && nowMs - triedAtMs < SNAPSHOT_UNREAD_RETRY_MS)
      ) {
        return [];
      }
      triedAtMs = nowMs;
      return copies;
    },
    settle: (sent, outcome) => {
      if (sent.length === 0) {
        return;
      }
      if (outcome.ok) {
        copies = copies.filter((c) => !sent.includes(c));
      } else {
        log.warn({ event: 'bank.rejected-copy.failed', pending: copies.length });
      }
    },
    held: () => new Set(copies.map((c) => keyOf(originalOf(c.row)))),
  };
};

// R23: the rejected rows are the saver's first save. One that fails rides a later save, once per retry period.
const saveCopiesFirst = (first: {
  readonly saver: Saver;
  readonly copies: CopyKeeper;
  readonly log: BankLog;
  readonly nowMs: number;
}): void => {
  const sent = first.copies.take(first.nowMs);
  if (sent.length === 0) {
    return;
  }
  first.saver.save(sent, { force: true }).then(
    (outcome) => {
      first.copies.settle(sent, outcome);
    },
    (error: unknown) => {
      first.log.warn({ event: 'bank.rejected-copy.failed', error: String(error) });
    },
  );
};

export const createBankPersistence = (deps: BankPersistenceDeps): BankPersistence => {
  const { store, mono, log } = deps;
  const saver = createSaver({ store, mono, log });
  const rowsOf = createRowEncoder(deps);
  const copies = createCopyKeeper(log);
  let access: BankStateAccess | null = null;
  let unread = false;
  let retry: Cancel | null = null;

  // R24: nothing is saved before the rows were read. Rows encode when the saver starts them (R6), a
  // pending copy rides in the same save, so one save stays within 500 ms.
  const save = async (opts: SaveOpts): Promise<number> => {
    if (access === null || unread) {
      return mono.now();
    }
    const target = access;
    let sent: readonly SaveRow[] = [];
    const outcome = await saver.save(() => {
      sent = copies.take(mono.now());
      const held = copies.held();
      return [...sent, ...rowsOf(target.read(), opts).filter((r) => !held.has(keyOf(r.row)))];
    }, opts);
    copies.settle(sent, outcome);
    return outcome.atMs;
  };

  // R24: a read error refuses `snapshot-unread` and reads again every 5000 ms until it succeeds.
  const read = (target: BankStateAccess): void => {
    retry = null;
    const rows = store.readRows();
    if (!rows.ok) {
      unread = true;
      log.warn({ event: 'bank.snapshot-unread', detail: rows.error.detail });
      retry = mono.setTimer(SNAPSHOT_UNREAD_RETRY_MS, () => {
        read(target);
      });
      return;
    }
    copies.set(restoreAll(deps, target, rows.value));
    unread = false;
    saveCopiesFirst({ saver, copies, log, nowMs: mono.now() });
  };

  return {
    load: async (target) => {
      access = target;
      read(target);
      await Promise.resolve();
    },
    unread: () => unread,
    settle: async () => await save({ force: false }),
    // R22: a gate and stop save even byte-identical rows, a burn only changed ones. Never rejects.
    saveOn: async (point) => {
      try {
        await save({ force: point !== 'burn' });
      } catch (error) {
        log.warn({ event: 'bank.save-on.failed', point, error: String(error) });
      }
    },
    health: () => saver.health(),
    stop: () => {
      retry?.();
      retry = null;
    },
  };
};
