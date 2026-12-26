// The builds folder's compile-only Kysely and read guard (S35 R11-R15): no driver runs a query, the compiled SQL runs on
// better-sqlite3 (pricing/queries.ts), and every read answers Err(store.read) on any failure, never an empty answer (S5 R14).
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type CompiledQuery,
} from 'kysely';
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';

type BuildsDb = Pick<DB, ModuleTables['builds']>;

export const buildsDb = (): Kysely<BuildsDb> =>
  new Kysely<BuildsDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

export const allOf = (db: Database.Database, q: CompiledQuery): unknown[] =>
  db.prepare(q.sql).all(...q.parameters);

const readError = (error: unknown): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail: error instanceof Error ? error.message : String(error) },
});

/** Runs `read`, answering Err(store.read) on any failure. */
export const attempt = <T>(read: () => T): Result<T, StoreReadError> => {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return readError(error);
  }
};
