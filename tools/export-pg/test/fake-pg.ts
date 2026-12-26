// The fake PostgreSQL (S11 AC2, AC3, AC8): a PgClient over a tables object answering each Query by its plan, recording every text the adapter sent. openPgPort over it is the real adapter path.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PgClient, PgClientFactory } from '../src/pg/client.ts';
import oldPoe2 from './fixtures/old-poe2/tables.json' with { type: 'json' };
import type { Query } from '../src/pg/port.ts';
import { pngColumns } from '../src/pg/sql.ts';

type Cell = string | number | boolean | null | readonly unknown[];

/** One fake table: catalog columns and rows as the driver hands them, a png as base64. */
type FakeTable = {
  readonly partitionOf?: string | null | undefined;
  readonly columns: readonly {
    readonly name: string;
    readonly type: string;
    readonly dims: number;
  }[];
  readonly rows: readonly Readonly<Record<string, Cell>>[];
};

export type FakeTables = { readonly tables: Readonly<Record<string, FakeTable>> };

export type FakePgOptions = {
  /** The pg_stat_activity count R2 reads. Default 0. */
  readonly busy?: number;
  /** The connect rejects with this SQLSTATE and message. */
  readonly connectError?: { readonly code: string; readonly message: string };
  /** The connect never settles. */
  readonly hang?: boolean;
  /** Answers of census SELECTs by text. */
  readonly selects?: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;
};

export type FakePg = {
  readonly factory: PgClientFactory;
  /** Every text sent, in order. */
  readonly sent: string[];
  readonly connects: () => number;
  readonly ended: () => boolean;
};

// The export loop's watermark-ahead read (R8), the one select the fake answers from its rows.
const MAX_ID = /^SELECT max\("id"\) AS max_id FROM "([a-z_]+)"$/u;

const compare = (a: unknown, b: unknown): number => {
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  return Buffer.compare(Buffer.from(String(a)), Buffer.from(String(b)));
};

const compareKeys = (a: readonly unknown[], b: readonly unknown[]): number => {
  for (let i = 0; i < a.length; i += 1) {
    const c = compare(a[i], b[i]);
    if (c !== 0) {
      return c;
    }
  }
  return 0;
};

const pngOf = (cell: Cell): Buffer | null =>
  typeof cell === 'string' ? Buffer.from(cell, 'base64') : null;

const tableOf = (tables: FakeTables, name: string): FakeTable => {
  const table = tables.tables[name];
  if (table === undefined) {
    throw Object.assign(new Error(`relation "${name}" does not exist`), { code: '42P01' });
  }
  return table;
};

/** A page row as the driver hands it: the png as its hash and length. */
const driverRow = (
  table: FakeTable,
  row: Readonly<Record<string, Cell>>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const column of table.columns) {
    const cell = row[column.name] ?? null;
    if (column.type === 'bytea') {
      const bytes = pngOf(cell);
      const as = pngColumns(column.name);
      out[as.sha256] = bytes === null ? null : createHash('sha256').update(bytes).digest('hex');
      out[as.bytes] = bytes?.length ?? null;
    } else {
      out[column.name] = cell;
    }
  }
  return out;
};

type Rows = readonly Record<string, unknown>[];
type PlanOf<K extends Query['plan']['kind']> = Extract<Query['plan'], { kind: K }>;

const catalogRows = (tables: FakeTables): Rows =>
  Object.entries(tables.tables).flatMap(([name, table]) =>
    table.columns.map((column) => ({
      table_name: name,
      partition_of: table.partitionOf ?? null,
      column_name: column.name,
      type_name: column.type,
      dims: column.dims,
    })),
  );

/** The keyset page's rows of the table, as stored. */
const keysetRows = (
  table: FakeTable,
  plan: PlanOf<'page'> | PlanOf<'sizes'>,
): readonly Readonly<Record<string, Cell>>[] => {
  const keyOf = (row: Readonly<Record<string, Cell>>): readonly unknown[] =>
    plan.key.map((k) => row[k]);
  return table.rows
    .filter((row) => plan.after === null || compareKeys(keyOf(row), plan.after) > 0)
    .toSorted((a, b) => compareKeys(keyOf(a), keyOf(b)))
    .slice(0, plan.limit);
};

const pageRows = (tables: FakeTables, plan: PlanOf<'page'>): Rows => {
  const table = tableOf(tables, plan.table);
  return keysetRows(table, plan).map((row) => driverRow(table, row));
};

/** `octet_length(to_json(<value>)::text)` of a cell: its JSON text's UTF-8 bytes (a string escaped and quoted), null 0. */
const jsonBytes = (cell: Cell | undefined, as: 'string' | 'value'): number => {
  if (cell === null || cell === undefined) {
    return 0;
  }
  return Buffer.byteLength(JSON.stringify(as === 'string' ? String(cell) : cell), 'utf8');
};

/** The sizes probe: each row's key and the text bytes of its non-image columns. */
const sizeRows = (tables: FakeTables, plan: PlanOf<'sizes'>): Rows => {
  const table = tableOf(tables, plan.table);
  const columns = table.columns.filter((column) => column.type !== 'bytea');
  return keysetRows(table, plan).map((row) => ({
    ...Object.fromEntries(plan.key.map((k) => [k, row[k] ?? null])),
    row_bytes: String(
      columns.reduce(
        (n, column) =>
          n + jsonBytes(row[column.name], plan.strings.includes(column.name) ? 'string' : 'value'),
        0,
      ),
    ),
  }));
};

const countRows = (tables: FakeTables, plan: PlanOf<'count'>): Rows => {
  const table = tableOf(tables, plan.table);
  const column = plan.time;
  const times =
    column === null ? [] : table.rows.map((row) => row[column] ?? null).filter((t) => t !== null);
  const sorted = times.toSorted(compare);
  return [
    {
      count: String(table.rows.length),
      min_time: sorted[0] ?? null,
      max_time: sorted.at(-1) ?? null,
    },
  ];
};

const pngRows = (tables: FakeTables, plan: PlanOf<'png'>): Rows => {
  const table = tableOf(tables, plan.table);
  const row = table.rows.find((r) => r['id'] === plan.id);
  const column = table.columns.find((c) => c.type === 'bytea')?.name ?? 'png';
  return row === undefined ? [] : [{ png: pngOf(row[column] ?? null) }];
};

const selectRows = (tables: FakeTables, opts: FakePgOptions, text: string): Rows => {
  const max = MAX_ID.exec(text);
  if (max?.[1] !== undefined) {
    const ids = tableOf(tables, max[1]).rows.map((row) => Number(row['id']));
    return [{ max_id: ids.length === 0 ? null : String(Math.max(...ids)) }];
  }
  return opts.selects?.[text] ?? [];
};

const answer = (tables: FakeTables, opts: FakePgOptions, q: Query): Rows => {
  const plan = q.plan;
  switch (plan.kind) {
    case 'session':
      return [];
    case 'busy':
      return [{ count: String(opts.busy ?? 0) }];
    case 'catalog':
      return catalogRows(tables);
    case 'page':
      return pageRows(tables, plan);
    case 'sizes':
      return sizeRows(tables, plan);
    case 'count':
      return countRows(tables, plan);
    case 'png':
      return pngRows(tables, plan);
    case 'select':
      return selectRows(tables, opts, q.text);
  }
};

const CellSchema: z.ZodType<Cell> = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.unknown()).readonly(),
]);

const FakeTablesSchema: z.ZodType<FakeTables> = z.object({
  tables: z.record(
    z.string(),
    z.object({
      partitionOf: z.string().nullable().optional(),
      columns: z.array(z.object({ name: z.string(), type: z.string(), dims: z.number() })),
      rows: z.array(z.record(z.string(), CellSchema)),
    }),
  ),
});

/** The `old-poe2` fixture (SOURCE.md beside it). */
export const oldPoe2Tables = (): FakeTables => FakeTablesSchema.parse(oldPoe2);

/** One factory per run: each call is one connect attempt. */
export const createFakePg = (tables: FakeTables, opts: FakePgOptions = {}): FakePg => {
  const sent: string[] = [];
  const state = { connects: 0, ended: false };
  const client = (): PgClient => ({
    connect: async () => {
      state.connects += 1;
      if (opts.hang === true) {
        return new Promise<void>(() => undefined);
      }
      if (opts.connectError !== undefined) {
        throw Object.assign(new Error(opts.connectError.message), { code: opts.connectError.code });
      }
      return Promise.resolve();
    },
    query: async (q) => {
      sent.push(q.text);
      return Promise.resolve(answer(tables, opts, q));
    },
    end: async () => {
      state.ended = true;
      return Promise.resolve();
    },
  });
  return { factory: client, sent, connects: () => state.connects, ended: () => state.ended };
};
