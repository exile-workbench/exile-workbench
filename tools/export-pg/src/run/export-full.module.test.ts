// @layer module. S11 R7 amended 10.12.2026 (D-S11-16): a full table's re-run appends only the rows whose newest line differs, imports the held lines by their refs, and a run stopped mid-table never makes the next one skip a row.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import { createFakePg, type FakeTables } from '../../test/fake-pg.ts';
import { createFakeMono } from '../../test/fake-mono.ts';
import { settleOn as settle } from '../../test/poe1-world.ts';
import { createMemoryImageFs } from '../images/png.ts';
import { checkCatalog, type PlannedTable } from '../map/catalog.ts';
import { openPgPort } from '../pg/client.ts';
import type { PgPort } from '../pg/port.ts';
import { verdictOf, verifyAll } from '../verify/verify.ts';
import { exportTables, type ExportDeps, type ExportResult } from './export.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const LEAGUE = 'Rise of the Abyssal';

type Cells = Readonly<Record<string, string | number | boolean | null | readonly string[]>>;

const LineSchema = z.looseObject({
  row: z.looseObject({ listing_id: z.string(), last_seen: z.number() }),
});

const column = (
  name: string,
  type: string,
  dims = 0,
): { name: string; type: string; dims: number } => ({
  name,
  type,
  dims,
});

const listing = (id: string): Cells => ({
  listing_id: id,
  league: LEAGUE,
  account: 'Me#0001',
  first_seen: 1,
  last_seen: 2,
  sold_at: null,
  delisted_at: null,
});

/** Review W6: every value kind R5 encodes, so one that hashed differently on each run would re-append the row. */
const comparable = (id: string, lastSeen = 5): Cells => ({
  league: LEAGUE,
  listing_id: id,
  last_seen: lastSeen,
  price: 1.25,
  ratio: 'NaN',
  big: '9007199254740993',
  amount: '12.50',
  raw: '{"mods": [1, 2.5, null], "name": "Z\u00fcrich \u2013 \u03a9"}',
  note: '\u00c9clat \u2726 \u65e5\u672c \ud83d\ude00',
  gone: null,
  pinned: true,
  tags: ['a', '\u00fc'],
});

/** my_listings (a SQLite target) and comparables (raw only), both full tables. */
const oldDb = (comparables: readonly Cells[], listings: readonly Cells[] = []): FakeTables => ({
  tables: {
    my_listings: {
      columns: [
        column('listing_id', 'text'),
        column('league', 'text'),
        column('account', 'text'),
        column('first_seen', 'int8'),
        column('last_seen', 'int8'),
        column('sold_at', 'int8'),
        column('delisted_at', 'int8'),
      ],
      rows: listings,
    },
    comparables: {
      columns: [
        column('league', 'text'),
        column('listing_id', 'text'),
        column('last_seen', 'int8'),
        column('price', 'float8'),
        column('ratio', 'float8'),
        column('big', 'int8'),
        column('amount', 'numeric'),
        column('raw', 'jsonb'),
        column('note', 'text'),
        column('gone', 'int8'),
        column('pinned', 'bool'),
        column('tags', '_text', 1),
      ],
      rows: comparables,
    },
  },
});

const manyComparables = (n: number): Cells[] =>
  Array.from({ length: n }, (_, i) => comparable(`C${String(i + 1).padStart(4, '0')}`));

/** The loop's per-page yield; settleOn's poll runs the real macrotask hops between fake advances. */
const yieldNow = async (): Promise<void> => Promise.resolve();

const openFake = async (
  tables: FakeTables,
): Promise<{ readonly pg: PgPort; readonly plan: readonly PlannedTable[] }> => {
  const opened = await openPgPort({
    client: createFakePg(tables).factory,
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

type Spy = { readonly ops: string[]; readonly paced: number[] };

const depsOf = (
  h: TestStore,
  at: { readonly pg: PgPort; readonly plan: readonly PlannedTable[]; readonly spy: Spy },
): ExportDeps => ({
  pg: at.pg,
  store: {
    ...h.store.exportPg,
    importPage: async (page) => {
      at.spy.ops.push(page.table);
      return h.store.exportPg.importPage(page);
    },
  },
  plan: at.plan,
  game: 'poe2',
  images: { fs: createMemoryImageFs(), dir: 'vision/poe2' },
  pacer: {
    take: async (bytes) => {
      at.spy.paced.push(bytes);
      return Promise.resolve();
    },
  },
  clocks: { nowMs: () => h.wall.nowMs() },
  yieldMacrotask: yieldNow,
  signal: new AbortController().signal,
});

const runExport = async (
  h: TestStore,
  tables: FakeTables,
  wrap: (deps: ExportDeps) => ExportDeps = (deps) => deps,
): Promise<{ readonly result: ExportResult; readonly spy: Spy }> => {
  const { pg, plan } = await openFake(tables);
  const spy: Spy = { ops: [], paced: [] };
  const result = await settle(h, exportTables(wrap(depsOf(h, { pg, plan, spy }))));
  await pg.close();
  return { result, spy };
};

/** A fresh store after one export of `tables`. */
const exportedOnce = async (tables: FakeTables): Promise<TestStore> => {
  const h = createTestStore({ folders: exportPgFolders(), now: NOON });
  await runExport(h, tables);
  return h;
};

const appendedOf = (result: ExportResult, table: string): number | undefined =>
  result.tables.find((t) => t.table === table)?.appended;

/** Every line of `export-pg/<table>`, its row's listing_id and last_seen, in stream order. */
const streamOf = async (h: TestStore, table: string): Promise<string[]> => {
  const seen: string[] = [];
  const scanned = await settle(
    h,
    h.store.exportPg.scanStream(`export-pg/${table}`, (line) => {
      const parsed = parseJson(line.text, LineSchema, 'export-pg line');
      seen.push(
        parsed.ok ? `${parsed.value.row.listing_id}@${String(parsed.value.row.last_seen)}` : '?',
      );
    }),
  );
  if (!scanned.ok) {
    throw new Error(scanned.error.detail);
  }
  return seen;
};

describe('full tables on a re-run', () => {
  it('a second run over an unchanged snapshot appends 0 lines, paces 0 bytes, queues ops only for the SQLite target (kept, nothing inserted) and still verifies ok', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const tables = oldDb(manyComparables(1_001), [listing('L1'), listing('L2')]);
    const first = await runExport(h, tables);
    expect(first.result.stopped).toBeNull();
    expect(appendedOf(first.result, 'comparables')).toBe(1_001);
    expect(appendedOf(first.result, 'my_listings')).toBe(2);

    const second = await runExport(h, tables);
    expect(second.result.stopped).toBeNull();
    expect(second.result.tables.map((t) => [t.table, t.appended])).toEqual(
      second.result.tables.map((t) => [t.table, 0]),
    );
    expect(second.spy.paced.reduce((n, bytes) => n + bytes, 0)).toBe(0);
    expect(second.spy.ops).toEqual(['my_listings']);
    expect(second.result.tables.find((t) => t.table === 'my_listings')).toMatchObject({
      read: 2,
      inserted: {},
      kept: { my_listings: 2 },
    });
    expect(await streamOf(h, 'comparables')).toHaveLength(1_001);

    const { pg, plan } = await openFake(tables);
    const verified = await settle(
      h,
      verifyAll({
        pg,
        store: h.store.exportPg,
        plan,
        images: { fs: createMemoryImageFs(), dir: 'vision/poe2' },
        pacer: { take: async () => Promise.resolve() },
        yieldMacrotask: yieldNow,
        addedStamps: [],
        game: 'poe2',
      }),
    );
    await pg.close();
    expect(verdictOf(verified)).toBe(0);
    await h.store.close();
  });

  it('a changed and an added row are appended and a removed key gets no line', async () => {
    const h = await exportedOnce(oldDb([comparable('A'), comparable('B'), comparable('C')]));
    const changed = await runExport(
      h,
      oldDb([comparable('A'), comparable('B', 9), comparable('D')]),
    );
    expect(appendedOf(changed.result, 'comparables')).toBe(2);
    expect(await streamOf(h, 'comparables')).toEqual(['A@5', 'B@5', 'C@5', 'B@9', 'D@5']);
    await h.store.close();
  });

  it('a row changed back to an older content is appended again, since its newest line differs', async () => {
    const h = await exportedOnce(oldDb([comparable('A'), comparable('B')]));
    await runExport(h, oldDb([comparable('A'), comparable('B', 9)]));
    const back = await runExport(h, oldDb([comparable('A'), comparable('B')]));
    expect(appendedOf(back.result, 'comparables')).toBe(1);
    expect(await streamOf(h, 'comparables')).toEqual(['A@5', 'B@5', 'B@9', 'B@5']);
    await h.store.close();
  });

  it('a line of an envelope version other than 1 holds nothing: the reader skips it, so its row is appended again as v 1', async () => {
    const tables = oldDb([comparable('A')]);
    const donor = await exportedOnce(tables);
    const texts: string[] = [];
    await settle(
      donor,
      donor.store.exportPg.scanStream('export-pg/comparables', (line) => texts.push(line.text)),
    );
    await donor.store.close();
    const [text] = texts;
    expect(text?.startsWith('{"v":1,')).toBe(true);

    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const planted = await settle(
      h,
      h.store.exportPg.appendLines(
        'comparables',
        [`{"v":2,${(text ?? '').slice('{"v":1,'.length)}`],
        new AbortController().signal,
      ),
    );
    expect(planted.ok).toBe(true);
    const run = await runExport(h, tables);
    expect(appendedOf(run.result, 'comparables')).toBe(1);
    expect(await streamOf(h, 'comparables')).toEqual(['A@5']);
    await h.store.close();
  });

  it('a run stopped after a page of lines and before its op imports those lines by their refs on the next run, appending none again', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const listings = oldDb([], [listing('L1'), listing('L2'), listing('L3')]);
    const stopped = await runExport(h, listings, (deps) => ({
      ...deps,
      store: {
        ...deps.store,
        importPage: async () =>
          Promise.resolve({
            kind: 'retryable',
            error: { code: 'store.write', detail: 'SQLITE_FULL: stop' },
          } as const),
      },
    }));
    expect(stopped.result.stopped).toBe('retryable');
    expect(await streamOf(h, 'my_listings')).toHaveLength(3);

    const healed = await runExport(h, listings);
    expect(healed.result.tables.find((t) => t.table === 'my_listings')).toMatchObject({
      appended: 0,
      inserted: { my_listings: 3 },
    });
    const present = h.store.exportPg.presentKeys('my_listings', [
      [LEAGUE, 'L1'],
      [LEAGUE, 'L2'],
      [LEAGUE, 'L3'],
    ]);
    expect(present.ok && present.value.size).toBe(3);
    await h.store.close();
  });

  it('a run stopped mid-append appends on the next run only the rows it never wrote', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const five = oldDb(manyComparables(5));
    const torn = await runExport(h, five, (deps) => ({
      ...deps,
      store: {
        ...deps.store,
        appendLines: async (table, lines, signal) => {
          const written = await deps.store.appendLines(table, lines.slice(0, 2), signal);
          return written.ok
            ? ({
                ok: false,
                error: { kind: 'archive', cause: 'full', detail: 'disk full' },
              } as const)
            : written;
        },
      },
    }));
    expect(torn.result.stopped).toBe('archive');
    const rest = await runExport(h, five);
    expect(appendedOf(rest.result, 'comparables')).toBe(3);
    expect(await streamOf(h, 'comparables')).toHaveLength(5);
    await h.store.close();
  });
});
