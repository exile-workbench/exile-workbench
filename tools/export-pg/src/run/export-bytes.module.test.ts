// @layer module. S11 R7, R7a, R8: pages bounded by bytes as well as rows, rows of several MB each through the real page path under a small budget, and a run killed between a page's lines and its op re-run to a clean verify.
import { describe, expect, it } from 'vitest';
import type { ExportLine, ExportPgStore } from '@exile-workbench/store';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import { createFakeMono } from '../../test/fake-mono.ts';
import { createFakePg, type FakeTables } from '../../test/fake-pg.ts';
import { settleOn as settle } from '../../test/poe1-world.ts';
import { createMemoryImageFs } from '../images/png.ts';
import { checkCatalog, type PlannedTable } from '../map/catalog.ts';
import { openPgPort } from '../pg/client.ts';
import type { PgPort } from '../pg/port.ts';
import { verifyAll } from '../verify/verify.ts';
import { exportTables, type ExportDeps, type ExportResult } from './export.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const TABLE = 'poeninja_snapshots';
const STREAM = `export-pg/${TABLE}`;
/** The small budget of these tests: 4 MiB, so two 2 MB rows fit a page and a third does not. */
const BUDGET = 4_194_304;
/** Row payload sizes in bytes: the 5 MB row is over the budget and goes alone. */
const PAYLOADS = [
  2_000_000, 2_000_000, 2_000_000, 5_000_000, 1_000_000, 1_000_000, 3_000_000,
] as const;
/** The pages the budget cuts PAYLOADS into, by row count. */
const PAGES = [2, 1, 1, 2, 1] as const;

/** A jsonb body of `bytes` characters with no character JSON escapes. */
const plain = (bytes: number): string => `{"d":"${'x'.repeat(bytes - 8)}"}`;

/** A jsonb body of about `bytes` characters, two in three of them quotes: its line escapes each one. */
const quoted = (bytes: number): string => `[${'"",'.repeat(Math.floor(bytes / 3))}""]`;

const ninja = (payload: (bytes: number) => string = plain): FakeTables => ({
  tables: {
    [TABLE]: {
      columns: [
        { name: 'id', type: 'int8', dims: 0 },
        { name: 'ts', type: 'int8', dims: 0 },
        { name: 'league', type: 'text', dims: 0 },
        { name: 'payload', type: 'jsonb', dims: 0 },
      ],
      rows: PAYLOADS.map((bytes, i) => ({
        id: i + 1,
        ts: NOON + i,
        league: 'Standard',
        // jsonb as its server text.
        payload: payload(bytes),
      })),
    },
  },
});

const openFake = async (
  sent: string[] = [],
  tables: FakeTables = ninja(),
): Promise<{
  readonly pg: PgPort;
  readonly plan: readonly PlannedTable[];
}> => {
  const fake = createFakePg(tables);
  const opened = await openPgPort({
    client: () => {
      const client = fake.factory();
      return {
        ...client,
        query: async (q) => {
          sent.push(q.text);
          return client.query(q);
        },
      };
    },
    clocks: createFakeMono(),
    connectTimeoutMs: 10_000,
  });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const checked = checkCatalog(await opened.value.catalog());
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  return { pg: opened.value, plan: checked.plan };
};

/** The bytes of a page of lines as the archive holds them. */
const bytesOf = (lines: readonly ExportLine[]): number =>
  lines.reduce((n, line) => n + line.ref.length + 1, 0);

type Seen = { readonly ops: (readonly ExportLine[])[]; readonly pages: number[] };

/** The store's own facade, each op's lines recorded, and `kill` thrown in place of the op it names (1-based). */
const recording = (own: ExportPgStore, seen: Seen, kill: number | null = null): ExportPgStore => ({
  ...own,
  importPage: async (page) => {
    seen.ops.push(page.lines);
    if (seen.ops.length === kill) {
      throw new Error('killed between the lines and the op');
    }
    return own.importPage(page);
  },
});

const runExport = async (
  h: TestStore,
  opts: {
    readonly pageBytes: number;
    readonly seen: Seen;
    readonly kill?: number;
    readonly tables?: FakeTables;
    /** The store's line read, its own when absent. */
    readonly readLine?: ExportPgStore['readLine'];
  },
): Promise<ExportResult> => {
  const { pg, plan } = await openFake([], opts.tables);
  const counted: PgPort = {
    ...pg,
    page: async (t, after, limit) => {
      const rows = await pg.page(t, after, limit);
      if (t.table === TABLE) {
        opts.seen.pages.push(rows.length);
      }
      return rows;
    },
  };
  const deps: ExportDeps = {
    pg: counted,
    store: recording(
      { ...h.store.exportPg, readLine: opts.readLine ?? h.store.exportPg.readLine },
      opts.seen,
      opts.kill ?? null,
    ),
    plan,
    game: 'poe1',
    images: { fs: createMemoryImageFs(), dir: 'vision/poe1' },
    pacer: { take: async () => Promise.resolve() },
    clocks: { nowMs: () => h.wall.nowMs() },
    yieldMacrotask: async () => Promise.resolve(),
    signal: new AbortController().signal,
    pageBytes: opts.pageBytes,
  };
  try {
    return await settle(h, exportTables(deps));
  } finally {
    await pg.close();
  }
};

const verifyTable = async (h: TestStore, sent: string[] = []): Promise<unknown> => {
  const { pg, plan } = await openFake(sent);
  const verified = await settle(
    h,
    verifyAll({
      pg,
      store: h.store.exportPg,
      plan,
      images: { fs: createMemoryImageFs(), dir: 'vision/poe1' },
      pacer: { take: async () => Promise.resolve() },
      yieldMacrotask: async () => Promise.resolve(),
      addedStamps: [],
      game: 'poe1',
    }),
  );
  await pg.close();
  return verified.tables.find((t) => t.table === TABLE);
};

const streamLines = async (h: TestStore): Promise<number> => {
  let lines = 0;
  const scanned = await settle(
    h,
    h.store.exportPg.scanStream(STREAM, () => {
      lines += 1;
    }),
  );
  expect(scanned.ok).toBe(true);
  return lines;
};

describe('byte-bounded pages', () => {
  it('rows of several MB each are read, appended and stored in pages of at most the byte budget, a row over the budget alone, and the table verifies ok', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const seen: Seen = { ops: [], pages: [] };
    const result = await runExport(h, { pageBytes: BUDGET, seen });
    expect(result.stopped).toBeNull();
    expect(result.tables.find((t) => t.table === TABLE)).toMatchObject({
      read: 7,
      appended: 7,
      watermark: { id: 7, ts: NOON + 6 },
    });
    expect(seen.pages).toEqual(PAGES);
    expect(seen.ops.map((lines) => lines.length)).toEqual(PAGES);
    // Every op within the budget, or one row alone.
    expect(seen.ops.filter((lines) => lines.length > 1 && bytesOf(lines) > BUDGET)).toEqual([]);
    const sent: string[] = [];
    expect(await verifyTable(h, sent)).toMatchObject({ state: 'ok', source: { count: 7 } });
    // R18 reads this table's keys only: no statement of the verify selects the payload column.
    expect(sent.filter((text) => text.includes('"payload"'))).toEqual([]);
    expect(
      sent.filter((text) => text.startsWith('SELECT "id", "ts" FROM "poeninja_snapshots"')),
    ).toHaveLength(1);
    await h.store.close();
  });
});

describe('the byte budget counts the line', () => {
  it('quote-heavy jsonb rows, each quote escaped in the line, stay within the budget plus one line per op', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const seen: Seen = { ops: [], pages: [] };
    const result = await runExport(h, {
      pageBytes: BUDGET,
      seen,
      tables: ninja(() => quoted(1_000_000)),
    });
    expect(result.stopped).toBeNull();
    expect(seen.ops.flat()).toHaveLength(7);
    // An op of several lines holds at most the budget plus each line's envelope (table name, column names, ids).
    const over = seen.ops.filter(
      (lines) => lines.length > 1 && bytesOf(lines) > BUDGET + lines.length * 256,
    );
    expect(over.map(bytesOf)).toEqual([]);
    await h.store.close();
  });
});

describe('restart after a crash', () => {
  it('a run killed after its one 16 MB page of lines and before the op stores nothing, and the re-run imports those lines by their refs in budget-sized ops, appends none again and verifies ok with 7 lines', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    // The live run's state: one unbounded page (the old 500-row page) written to the stream, its op never stored.
    const killed: Seen = { ops: [], pages: [] };
    await expect(
      runExport(h, { pageBytes: Number.MAX_SAFE_INTEGER, seen: killed, kill: 1 }),
    ).rejects.toThrow('killed between the lines and the op');
    expect(killed.ops.map((lines) => lines.length)).toEqual([7]);
    expect(h.store.exportPg.watermark(TABLE)).toStrictEqual({ ok: true, value: null });
    expect(await streamLines(h)).toBe(7);

    const again: Seen = { ops: [], pages: [] };
    const result = await runExport(h, { pageBytes: BUDGET, seen: again });
    expect(result.stopped).toBeNull();
    // The 7 lines come back from the stream in the budget's pieces; PostgreSQL is read only past id 7.
    expect(again.ops.map((lines) => lines.length)).toEqual(PAGES);
    expect(again.ops.flat().map((line) => line.row['id'])).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(again.pages).toEqual([]);
    expect(result.tables.find((t) => t.table === TABLE)).toMatchObject({
      read: 0,
      appended: 0,
      watermark: { id: 7, ts: NOON + 6 },
    });
    expect(await streamLines(h)).toBe(7);
    expect(await verifyTable(h)).toMatchObject({
      state: 'ok',
      source: { count: 7 },
      target: { count: 7 },
    });
    await h.store.close();
  });

  it('a run killed between the lines and the op of its third page keeps the first two pages stored and their watermark, and the re-run finishes with every line once', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const killed: Seen = { ops: [], pages: [] };
    await expect(runExport(h, { pageBytes: BUDGET, seen: killed, kill: 3 })).rejects.toThrow(
      'killed',
    );
    // Pages 1-2 (ids 1-3) stored; page 3 (the 5 MB row, id 4) on the stream only.
    expect(h.store.exportPg.watermark(TABLE)).toStrictEqual({
      ok: true,
      value: { id: 3, ts: NOON + 2 },
    });
    expect(await streamLines(h)).toBe(4);

    const again: Seen = { ops: [], pages: [] };
    const result = await runExport(h, { pageBytes: BUDGET, seen: again });
    expect(result.stopped).toBeNull();
    expect(again.ops.map((lines) => lines.map((line) => line.row['id']))).toEqual([
      [4],
      [5, 6],
      [7],
    ]);
    expect(await streamLines(h)).toBe(7);
    expect(await verifyTable(h)).toMatchObject({ state: 'ok', target: { count: 7 } });
    await h.store.close();
  });

  it('a run killed inside the replay keeps the pieces the store took, and the next run replays the rest from there', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const first: Seen = { ops: [], pages: [] };
    await expect(
      runExport(h, { pageBytes: Number.MAX_SAFE_INTEGER, seen: first, kill: 1 }),
    ).rejects.toThrow('killed');
    // The replay's second piece (id 3) killed: its first piece (ids 1-2) stored.
    const second: Seen = { ops: [], pages: [] };
    await expect(runExport(h, { pageBytes: BUDGET, seen: second, kill: 2 })).rejects.toThrow(
      'killed',
    );
    expect(h.store.exportPg.watermark(TABLE)).toStrictEqual({
      ok: true,
      value: { id: 2, ts: NOON + 1 },
    });
    const third: Seen = { ops: [], pages: [] };
    const result = await runExport(h, { pageBytes: BUDGET, seen: third });
    expect(result.stopped).toBeNull();
    expect(third.ops.map((lines) => lines.map((line) => line.row['id']))).toEqual([
      [3],
      [4],
      [5, 6],
      [7],
    ]);
    expect(await streamLines(h)).toBe(7);
    expect(await verifyTable(h)).toMatchObject({ state: 'ok', target: { count: 7 } });
    await h.store.close();
  });

  it('a line read back under another id stops the table as an archive failure with its code, importing nothing under the wrong id', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    await expect(
      runExport(h, {
        pageBytes: Number.MAX_SAFE_INTEGER,
        seen: { ops: [], pages: [] },
        kill: 1,
      }),
    ).rejects.toThrow('killed');
    const own = h.store.exportPg;
    // Every ref answers the text of the stream's first line (id 1).
    const swapped: Seen = { ops: [], pages: [] };
    let firstRef: Parameters<ExportPgStore['readLine']>[0] | null = null;
    const result = await runExport(h, {
      pageBytes: BUDGET,
      seen: swapped,
      readLine: async (ref) => {
        firstRef ??= ref;
        return own.readLine(firstRef);
      },
    });
    expect(result.stopped).toBe('archive');
    expect(result.detail).toContain('holds id 1, scanned as id 2');
    expect(swapped.ops).toEqual([]);
    expect(own.watermark(TABLE)).toStrictEqual({ ok: true, value: null });

    // A refused read keeps its code in the stop's detail.
    const refused = await runExport(h, {
      pageBytes: BUDGET,
      seen: { ops: [], pages: [] },
      readLine: async () =>
        Promise.resolve({ ok: false, error: { code: 'archive.unreadable', detail: 'torn' } }),
    });
    expect(refused.stopped).toBe('archive');
    expect(refused.detail).toContain('archive.unreadable: torn');
    await h.store.close();
  });
});
