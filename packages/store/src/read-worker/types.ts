// Heavy-read types (S9 R17, R18, R23): a read is defined with its params schema and a sample, then registered under one erased shape.
import type Database from 'better-sqlite3';
import type { z } from 'zod';
import type { Result } from '@exile-workbench/contracts';
import type { HeavyReadError } from '../errors.ts';

/** One heavy read in its owner's store folder. `sample` is the params the registry test runs it with. */
export type HeavyRead<P, R> = {
  readonly name: string;
  readonly sample: P;
  readonly params: z.ZodType<P>;
  readonly run: (db: Database.Database, params: P) => R;
};

/** A heavy read as the registry holds it: its params are checked by its own schema before `run`. */
export type RegisteredRead = {
  readonly name: string;
  readonly sample: unknown;
  readonly run: (db: Database.Database, params: unknown) => unknown;
};

/** `deadlineMs` defaults to 10,000 ms of monotonic time. */
export type ReadOpts = {
  readonly signal?: AbortSignal;
  readonly deadlineMs?: number;
};

/** The explicit map of every heavy read by name (E19). */
export type HeavyReadRegistry = Readonly<Record<string, RegisteredRead>>;

/** The caller parses the value with the read's own result schema. */
export type Reads = {
  readonly run: (
    name: string,
    params: unknown,
    opts?: ReadOpts,
  ) => Promise<Result<unknown, HeavyReadError>>;
};

/** Erases `read` to a RegisteredRead whose `run` parses the params first: a refused parse throws naming the read. */
export const defineHeavyRead = <P, R>(read: HeavyRead<P, R>): RegisteredRead => ({
  name: read.name,
  sample: read.sample,
  run: (db, params) => {
    const parsed = read.params.safeParse(params);
    if (!parsed.success) {
      throw new Error(`heavy read ${read.name}: params refused: ${parsed.error.message}`, {
        cause: parsed.error,
      });
    }
    return read.run(db, parsed.data);
  },
});
