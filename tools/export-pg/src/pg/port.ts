// The PG port (S11 R1, R2, R7, R9): what the export reads from the old database, met by the pg adapter (client.ts) and the fake (test/fake-pg.ts).
import type { CatalogTable, PlannedTable } from '../map/catalog.ts';
import type { JsonValue } from '../map/encode.ts';

/** One encoded old row with its key, its time and its image reference. */
export type PgRow = {
  readonly row: Readonly<Record<string, JsonValue>>;
  readonly key: readonly JsonValue[];
  readonly time: JsonValue | null;
  readonly png: { readonly sha256: string; readonly bytes: number } | null;
};

export type KeyRow = { readonly key: readonly JsonValue[]; readonly time: JsonValue | null };

/** One row's key and the text bytes of its columns, as the server counts them. */
export type RowSize = { readonly key: readonly JsonValue[]; readonly bytes: number };

type TableCount = {
  readonly count: number;
  readonly minTime: JsonValue | null;
  readonly maxTime: JsonValue | null;
};

/** Task 14's census object. */
export type CensusAnswer = Readonly<Record<string, JsonValue>>;

export type PgRefusal = {
  readonly code:
    'pg.auth' | 'pg.connect' | 'pg.timeout' | 'pg.busy' | 'pg.refused-statement' | 'pg.query';
  readonly detail: string;
};

/** A thrown refusal: the port's methods throw it, main turns it into exit 2. */
export class PgRefused extends Error {
  public readonly refusal: PgRefusal;

  public constructor(refusal: PgRefusal) {
    super(`${refusal.code}: ${refusal.detail}`);
    this.name = 'PgRefused';
    this.refusal = refusal;
  }
}

/** One statement, with what a fake needs to answer it without parsing SQL. */
export type Query = {
  readonly text: string;
  readonly values: readonly JsonValue[];
  readonly plan: QueryPlan;
};

type QueryPlan =
  | { readonly kind: 'session' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'catalog' }
  | {
      readonly kind: 'page';
      readonly table: string;
      readonly key: readonly string[];
      readonly after: readonly JsonValue[] | null;
      readonly limit: number;
    }
  | {
      readonly kind: 'sizes';
      readonly table: string;
      readonly key: readonly string[];
      readonly after: readonly JsonValue[] | null;
      readonly limit: number;
      /** The columns measured as the JSON string of their text (`to_json(<column>::text)`), the rest as `to_json(<column>)`. */
      readonly strings: readonly string[];
    }
  | { readonly kind: 'count'; readonly table: string; readonly time: string | null }
  | { readonly kind: 'png'; readonly table: string; readonly id: number }
  | { readonly kind: 'select' };

export type PgPort = {
  readonly catalog: () => Promise<readonly CatalogTable[]>;
  /** R7: at most `limit` rows after `after` in key order (keyset), all from the start when `after` is null. */
  readonly page: (
    t: PlannedTable,
    after: readonly JsonValue[] | null,
    limit: number,
  ) => Promise<readonly PgRow[]>;
  /** The byte bound's probe: the next `limit` rows' keys and text bytes after `after`, in key order, no row read. */
  readonly sizes: (
    t: PlannedTable,
    after: readonly JsonValue[] | null,
    limit: number,
  ) => Promise<readonly RowSize[]>;
  /** R18: every key and time of the table, in key order, no other column read. */
  readonly keys: (t: PlannedTable) => AsyncIterable<KeyRow>;
  readonly stats: (t: PlannedTable) => Promise<TableCount>;
  /** R9: one row's image bytes by id. */
  readonly png: (t: PlannedTable, id: number) => Promise<Buffer>;
  /** A guarded SELECT whose rows come back as the driver gave them (Task 14's census queries). */
  readonly select: (text: string) => Promise<readonly Readonly<Record<string, unknown>>[]>;
  /** ROLLBACK, then the connection closed. */
  readonly close: () => Promise<void>;
};
