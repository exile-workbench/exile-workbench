// The pg adapter (S11 R1, R2, R3, Adapter pattern): the one file importing `pg`. openPgPort connects under a monotonic deadline, sets the session, refuses a busy database, opens the snapshot and answers the port over the guard.
import pg from 'pg';
import type { Result } from '@exile-workbench/contracts';
import type { CatalogColumn, CatalogTable, PlannedTable } from '../map/catalog.ts';
import { encodeValue, type JsonValue } from '../map/encode.ts';
import type { MonoClocks } from '../pace.ts';
import { judgeStatement } from './guard.ts';
import {
  PgRefused,
  type KeyRow,
  type PgPort,
  type PgRefusal,
  type PgRow,
  type Query,
  type RowSize,
} from './port.ts';
import {
  beginSnapshot,
  busyCount,
  catalogQuery,
  countQuery,
  pageQuery,
  pngColumns,
  pngQuery,
  rollback,
  selectQuery,
  sessionSettings,
  sizesQuery,
} from './sql.ts';

type DriverRow = Record<string, unknown>;

/** What the adapter needs of a connection. */
export type PgClient = {
  readonly connect: () => Promise<void>;
  readonly query: (q: Query) => Promise<readonly DriverRow[]>;
  readonly end: () => Promise<void>;
};

export type PgClientFactory = () => PgClient;

type PgConnectOptions = {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly database: string;
  readonly password: string;
};

/** R18's key iteration reads this many rows per keyset page. */
const KEY_PAGE_ROWS = 5000;

/** The real connection: `new pg.Client`, its own connect timeout off, the deadline is openPgPort's (R1). */
export const createPgClientFactory =
  (opts: PgConnectOptions): PgClientFactory =>
  () => {
    const client = new pg.Client({
      host: opts.host,
      port: opts.port,
      user: opts.user,
      database: opts.database,
      password: opts.password,
    });
    // A connection error after connect would otherwise kill the process (no 'error' listener).
    client.on('error', () => undefined);
    return {
      connect: async () => {
        await client.connect();
      },
      query: async (q) => {
        const result = await client.query<DriverRow>({ text: q.text, values: [...q.values] });
        return result.rows;
      },
      end: async () => client.end(),
    };
  };

const codeOf = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** R1: a class 28 SQLSTATE is an authentication failure, quoted with its code and message. */
const connectRefusal = (error: unknown): PgRefusal => {
  const code = codeOf(error);
  return code.startsWith('28')
    ? { code: 'pg.auth', detail: `${code}: ${messageOf(error)}` }
    : { code: 'pg.connect', detail: `${code} ${messageOf(error)}`.trim() };
};

type Connected = { readonly ok: true } | { readonly ok: false; readonly refusal: PgRefusal };

/** R1: the connect races `timeoutMs` of monotonic time. */
const connectWithin = async (
  client: PgClient,
  clocks: MonoClocks,
  timeoutMs: number,
): Promise<Connected> =>
  new Promise<Connected>((resolve) => {
    const cancel = clocks.setTimeout(() => {
      resolve({
        ok: false,
        refusal: { code: 'pg.timeout', detail: `no connect within ${String(timeoutMs)} ms` },
      });
    }, timeoutMs);
    client.connect().then(
      () => {
        cancel();
        resolve({ ok: true });
      },
      (error: unknown) => {
        cancel();
        resolve({ ok: false, refusal: connectRefusal(error) });
      },
    );
  });

/** R2: judged before sending, a driver failure a `pg.query` refusal. */
const createExec =
  (client: PgClient) =>
  async (q: Query): Promise<readonly DriverRow[]> => {
    const verdict = judgeStatement(q.text);
    if (!verdict.ok) {
      throw new PgRefused({
        code: 'pg.refused-statement',
        detail: `a statement opening with ${JSON.stringify(verdict.keyword)} is not sent`,
      });
    }
    try {
      return await client.query(q);
    } catch (error) {
      throw new PgRefused({
        code: 'pg.query',
        detail: `${codeOf(error)} ${messageOf(error)}`.trim(),
      });
    }
  };

const text = (value: unknown): string => (typeof value === 'string' ? value : String(value));

const catalogOf = (rows: readonly DriverRow[]): readonly CatalogTable[] => {
  const tables = new Map<string, { partitionOf: string | null; columns: CatalogColumn[] }>();
  for (const row of rows) {
    const name = text(row['table_name']);
    const parent = row['partition_of'];
    const entry = tables.get(name) ?? {
      partitionOf: typeof parent === 'string' ? parent : null,
      columns: [],
    };
    entry.columns.push({
      name: text(row['column_name']),
      type: text(row['type_name']),
      dims: Number(row['dims'] ?? 0),
    });
    tables.set(name, entry);
  }
  return [...tables].map(([table, entry]) => ({ table, ...entry }));
};

/** R5 over one driver row, the image as its hash and length (R9). */
const rowOf = (t: PlannedTable, raw: DriverRow): PgRow => {
  const row: Record<string, JsonValue> = {};
  let png: PgRow['png'] = null;
  for (const column of t.columns) {
    if (column.name === t.png) {
      const as = pngColumns(column.name);
      const sha256 = raw[as.sha256];
      png = typeof sha256 === 'string' ? { sha256, bytes: Number(raw[as.bytes]) } : null;
      row[column.name] = png;
    } else {
      row[column.name] = encodeValue(column.type, column.dims, raw[column.name]).value;
    }
  }
  return {
    row,
    key: t.key.map((column) => row[column] ?? null),
    time: t.time === null ? null : (row[t.time] ?? null),
    png,
  };
};

const timeOf = (t: PlannedTable, value: unknown): JsonValue | null => {
  const column = t.columns.find((c) => c.name === t.time);
  return column === undefined || value === null || value === undefined
    ? null
    : encodeValue(column.type, column.dims, value).value;
};

/** The table narrowed to its key and time columns: R18's key pages of 5000 rows read no other column. */
const keysOnly = (t: PlannedTable): PlannedTable => ({
  ...t,
  png: null,
  columns: t.columns.filter((column) => t.key.includes(column.name) || column.name === t.time),
});

const sizeOf = (t: PlannedTable, raw: DriverRow): RowSize => ({
  key: t.key.map((name) => {
    const column = t.columns.find((c) => c.name === name);
    return column === undefined ? null : encodeValue(column.type, column.dims, raw[name]).value;
  }),
  bytes: Number(raw['row_bytes'] ?? 0),
});

const createPort = (client: PgClient): PgPort => {
  const exec = createExec(client);
  const page: PgPort['page'] = async (t, after, limit) =>
    (await exec(pageQuery(t, after, limit))).map((raw) => rowOf(t, raw));
  return {
    catalog: async () => catalogOf(await exec(catalogQuery())),
    page,
    sizes: async (t, after, limit) =>
      (await exec(sizesQuery(t, after, limit))).map((raw) => sizeOf(t, raw)),
    keys: async function* (whole): AsyncIterable<KeyRow> {
      const t = keysOnly(whole);
      let after: readonly JsonValue[] | null = null;
      for (;;) {
        const rows = await page(t, after, KEY_PAGE_ROWS);
        for (const row of rows) {
          yield { key: row.key, time: row.time };
        }
        const last = rows.at(-1);
        if (last === undefined || rows.length < KEY_PAGE_ROWS) {
          return;
        }
        after = last.key;
      }
    },
    stats: async (t) => {
      const [first] = await exec(countQuery(t));
      return {
        count: Number(first?.['count'] ?? 0),
        minTime: timeOf(t, first?.['min_time']),
        maxTime: timeOf(t, first?.['max_time']),
      };
    },
    png: async (t, id) => {
      const [first] = await exec(pngQuery(t, id));
      const bytes = first?.['png'];
      if (!Buffer.isBuffer(bytes)) {
        throw new PgRefused({
          code: 'pg.query',
          detail: `${t.table} id ${String(id)} holds no png`,
        });
      }
      return bytes;
    },
    select: async (sql) => exec(selectQuery(sql)),
    close: async () => {
      try {
        await exec(rollback());
      } finally {
        await client.end();
      }
    },
  };
};

const endQuietly = async (client: PgClient): Promise<void> => {
  try {
    await client.end();
  } catch {
    // The refusal already answers the run, a failed end adds nothing to it.
  }
};

const refusalOf = (error: unknown): PgRefusal =>
  error instanceof PgRefused ? error.refusal : { code: 'pg.query', detail: messageOf(error) };

/** R2's preamble: the settings, the busy count, the snapshot. */
const preamble = async (client: PgClient): Promise<PgRefusal | null> => {
  const exec = createExec(client);
  try {
    for (const setting of sessionSettings()) {
      await exec(setting);
    }
    const [busy] = await exec(busyCount());
    const others = Number(busy?.['count'] ?? 0);
    if (others > 0) {
      return {
        code: 'pg.busy',
        detail: `${String(others)} other client backend(s) on the database`,
      };
    }
    await exec(beginSnapshot());
    return null;
  } catch (error) {
    return refusalOf(error);
  }
};

/** R1, R2: one connect, never retried, the port only once the snapshot is open. */
export const openPgPort = async (opts: {
  readonly client: PgClientFactory;
  readonly clocks: MonoClocks;
  readonly connectTimeoutMs: number;
}): Promise<Result<PgPort, PgRefusal>> => {
  const client = opts.client();
  const connected = await connectWithin(client, opts.clocks, opts.connectTimeoutMs);
  if (!connected.ok) {
    await endQuietly(client);
    return { ok: false, error: connected.refusal };
  }
  const refused = await preamble(client);
  if (refused !== null) {
    await endQuietly(client);
    return { ok: false, error: refused };
  }
  return { ok: true, value: createPort(client) };
};
