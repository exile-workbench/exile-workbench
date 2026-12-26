// The meta store (S5 R17, R18, R20, R27): get, coalesced put, putDurable and the close flush. This module holds the store's only UPDATE (an upsert).
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
} from 'kysely';
import { z } from 'zod';
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { Writer, WriteResult } from '../writer/writer.ts';
import { createCoalescer, type Pending } from './coalesce.ts';

type MetaDb = Pick<DB, ModuleTables['store']>;

export type MetaDeps = {
  /** The writer's connection: every write runs on it through `writer`. */
  readonly db: Database.Database;
  /** The connection reads run on. */
  readonly reader: Database.Database;
  readonly writer: Pick<Writer, 'submit' | 'submitDurable'>;
  /** R18: the ungated writer the follow-up ops of values handed before close use once `beginClose` ran. */
  readonly closeWriter?: Pick<Writer, 'submit'>;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
};

/** `health().meta` (R17): `bank_snapshot:*` writes only. */
export type MetaCounters = {
  readonly stored: number;
  readonly failed: number;
  readonly lastError: string | null;
};

export type Meta = {
  readonly get: (key: string) => Result<string | null, StoreReadError>;
  readonly put: (key: string, value: string) => void;
  readonly putDurable: (key: string, value: string) => Promise<void>;
  /** R18 step 1: every later put is dropped and counted, the follow-up ops of values handed before go through `closeWriter`. */
  readonly beginClose: () => void;
  /** R18: writes every value already handed to `put`, resolves when each committed or failed. */
  readonly closeFlush: () => Promise<void>;
  /** Failure matrix: close gives up the values still queued in an outage, each `bank_snapshot:*` key counted failed. Answers how many keys. */
  readonly abandonPending: () => number;
  readonly counters: () => MetaCounters;
};

/** A putDurable rejection carries the store error (X13: S2 retries once). */
export class MetaWriteError extends Error {
  public readonly storeError: StoreWriteError;

  public constructor(storeError: StoreWriteError) {
    super(`${storeError.code}: ${storeError.detail}`);
    this.name = 'MetaWriteError';
    this.storeError = storeError;
  }
}

const COUNTED_PREFIX = 'bank_snapshot:';
/** A queued op's fixed share of the queue bound beside its text bytes (R20). */
const OP_OVERHEAD_BYTES = 64;
/** R17: a failed put is written once more with no delay, then given up. */
const PUT_ATTEMPTS = 2;

// A compile-only Kysely: the compiled SQL runs synchronously on better-sqlite3 (R6).
const metaDb = (): Kysely<MetaDb> =>
  new Kysely<MetaDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

const SELECT_VALUE = metaDb()
  .selectFrom('meta')
  .select('value')
  .where('key', '=', '')
  .compile().sql;

const ValueRowSchema = z.object({ value: z.string() });

type MetaRow = { readonly key: string; readonly value: string };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readError = (detail: string): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail },
});

const describeWrite = (error: StoreWriteError): string => `${error.code}: ${error.detail}`;

/** Insert, or UPDATE the existing row (R27: meta is the only table a store write may update). Runs inside the caller's transaction (S11 R17). */
export const metaUpsert = (db: Database.Database, row: MetaRow, nowMs: number): void => {
  const compiled = metaDb()
    .insertInto('meta')
    .values({ key: row.key, value: row.value, updated_at: nowMs })
    .onConflict((oc) =>
      oc.column('key').doUpdateSet((eb) => ({
        value: eb.ref('excluded.value'),
        updated_at: eb.ref('excluded.updated_at'),
      })),
    )
    .compile();
  db.prepare(compiled.sql).run(...compiled.parameters);
};

const bytesOf = (row: MetaRow): number =>
  Buffer.byteLength(row.key, 'utf8') + Buffer.byteLength(row.value, 'utf8') + OP_OVERHEAD_BYTES;

/** R17: `null` for an absent key, `Err` for any read failure, never "absent". */
const readValue = (
  reader: Database.Database,
  key: string,
): Result<string | null, StoreReadError> => {
  let found: unknown;
  try {
    found = reader.prepare(SELECT_VALUE).get(key);
  } catch (error) {
    return readError(messageOf(error));
  }
  if (found === undefined) {
    return { ok: true, value: null };
  }
  const parsed = ValueRowSchema.safeParse(found);
  if (!parsed.success) {
    return readError(`meta row unreadable: ${parsed.error.message}`);
  }
  return { ok: true, value: parsed.data.value };
};

type Counters = {
  readonly stored: (key: string) => void;
  readonly failed: (key: string, detail: string) => void;
  readonly snapshot: () => MetaCounters;
};

const createCounters = (): Counters => {
  let stored = 0;
  let failed = 0;
  let lastError: string | null = null;
  const counted = (key: string): boolean => key.startsWith(COUNTED_PREFIX);
  return {
    stored: (key) => {
      if (counted(key)) {
        stored += 1;
      }
    },
    failed: (key, detail) => {
      if (counted(key)) {
        failed += 1;
        lastError = detail;
      }
    },
    snapshot: () => ({ stored, failed, lastError }),
  };
};

type PutDeps = Pick<MetaDeps, 'writer' | 'closeWriter' | 'clocks' | 'logger'> & {
  readonly counters: Counters;
};

type PutQueue = {
  readonly put: (key: string, value: string) => void;
  readonly beginClose: () => void;
  readonly closeFlush: () => Promise<void>;
  readonly abandonPending: () => number;
};

const ABANDONED = 'meta put lost with the process: the store closed during a write outage';

/** R17: a key's last write, committed or failed after its retry. */
const countOutcome = (deps: PutDeps, key: string, result: WriteResult): void => {
  if (result.ok) {
    deps.counters.stored(key);
    return;
  }
  const detail = describeWrite(result.error);
  deps.logger.error({ key, error: detail }, 'meta put failed after its retry');
  deps.counters.failed(key, detail);
};

/** Each key close gave up counts failed (`bank_snapshot:*` only), answering how many keys. */
const countAbandoned = (counters: Counters, keys: readonly string[]): number => {
  for (const key of keys) {
    counters.failed(key, ABANDONED);
  }
  return keys.length;
};

/** One put op: it writes the key's newest value at the moment it runs, `covered` is that value's seq. */
const putOp = (
  key: string,
  newest: () => Pending | undefined,
  clocks: StoreClocks,
): { readonly op: SqlOp; readonly covered: () => number } | null => {
  const first = newest();
  if (first === undefined) {
    return null;
  }
  let covered = first.seq;
  const row: Record<string, unknown> = { key, value: first.value };
  const op: SqlOp = {
    kind: 'meta.put',
    bytes: bytesOf({ key, value: first.value }),
    row,
    run: (db) => {
      const now = newest() ?? first;
      covered = now.seq;
      row['value'] = now.value;
      metaUpsert(db, { key, value: now.value }, clocks.nowMs());
    },
  };
  return { op, covered: () => covered };
};

/** The coalesced `put` path: one queued op per key writes the newest value at the moment it runs. */
const createPutQueue = (deps: PutDeps): PutQueue => {
  const { writer, clocks, logger, counters } = deps;
  const pending = createCoalescer();
  const chains = new Set<Promise<void>>();
  let closing = false;
  let abandoned = false;

  const send = (key: string, attempt: number): void => {
    const built = putOp(key, () => pending.current(key), clocks);
    if (built === null) {
      return;
    }
    const { op, covered } = built;
    // R18: once close began, a value handed before it goes on past the refuse gate.
    const chain = (closing ? (deps.closeWriter ?? writer) : writer)
      .submit(op)
      .then((result) => {
        if (abandoned) {
          // Counted when close gave it up.
          return;
        }
        if (!result.ok && attempt < PUT_ATTEMPTS) {
          send(key, attempt + 1);
          return;
        }
        countOutcome(deps, key, result);
        // A value handed after this op ran gets one more op.
        if (pending.finish(key, covered())) {
          send(key, 1);
        }
      })
      .catch((error: unknown) => {
        logger.error({ key, error: messageOf(error) }, 'meta put chain failed');
      })
      .finally(() => chains.delete(chain));
    chains.add(chain);
  };

  return {
    put: (key, value) => {
      // Edges: a put after close() is dropped and counted, on a pending key too. R18 flushes only
      // the values handed before close, their follow-up ops going through `closeWriter`.
      if (closing) {
        logger.warn({ key }, 'meta put after close dropped');
        counters.failed(key, 'meta put after close dropped');
        return;
      }
      if (pending.offer(key, value)) {
        send(key, 1);
      }
    },
    beginClose: () => {
      closing = true;
    },
    closeFlush: async () => {
      closing = true;
      // A finished write can queue one more for a newer value: wait until no chain is left.
      while (chains.size > 0) {
        await Promise.all([...chains]);
      }
    },
    abandonPending: () => {
      abandoned = true;
      return countAbandoned(counters, pending.keys());
    },
  };
};

/** R17, R20: its own transaction ahead of the queue, no coalescing, no retry. */
const writeDurable = async (deps: PutDeps, row: MetaRow): Promise<void> => {
  const { writer, clocks, logger, counters } = deps;
  const op: SqlOp = {
    kind: 'meta.putDurable',
    bytes: bytesOf(row),
    row,
    durable: true,
    run: (db) => {
      metaUpsert(db, row, clocks.nowMs());
    },
  };
  const result = await writer.submitDurable(op);
  if (result.ok) {
    counters.stored(row.key);
    return;
  }
  logger.error({ key: row.key, error: describeWrite(result.error) }, 'meta putDurable failed');
  counters.failed(row.key, describeWrite(result.error));
  throw new MetaWriteError(result.error);
};

export const createMeta = (deps: MetaDeps): Meta => {
  const counters = createCounters();
  const putDeps: PutDeps = {
    writer: deps.writer,
    ...(deps.closeWriter === undefined ? {} : { closeWriter: deps.closeWriter }),
    clocks: deps.clocks,
    logger: deps.logger,
    counters,
  };
  const queue = createPutQueue(putDeps);
  return {
    get: (key) => readValue(deps.reader, key),
    put: queue.put,
    putDurable: async (key, value) => writeDurable(putDeps, { key, value }),
    beginClose: queue.beginClose,
    closeFlush: queue.closeFlush,
    abandonPending: queue.abandonPending,
    counters: counters.snapshot,
  };
};
