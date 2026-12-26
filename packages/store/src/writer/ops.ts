// One queued write: run synchronously inside the writer's transaction.
import type Database from 'better-sqlite3';

export type SqlOp = {
  readonly kind: string;
  /** Its share of the queue's 64 MB bound. */
  readonly bytes: number;
  /** What its `store-rejected` line carries when the database refuses it. */
  readonly row: Readonly<Record<string, unknown>>;
  /** Runs inside the open transaction: no `await`, no promise. */
  readonly run: (db: Database.Database) => void;
  readonly onFirstFailure?: (error: unknown) => void;
  /** A `putDurable` op. */
  readonly durable?: true;
};
