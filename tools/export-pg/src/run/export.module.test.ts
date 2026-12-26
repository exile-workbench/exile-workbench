// @layer module. S11 R6-R8, R7a, R11, R14-R17, AC12, AC15, AC16, AC18: the export loop over a fake old database into a test store.
// lift-verified 2026-11-01 no-restricted-imports fires on node:timers/promises without it
// eslint-disable-next-line no-restricted-imports -- the store's durable writer hops one real macrotask (S5 AC54), the loop yields one per page (R23)
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import { createFakePg, type FakeTables } from '../../test/fake-pg.ts';
import { createFakeMono } from '../../test/fake-mono.ts';
import { createMemoryImageFs } from '../images/png.ts';
import { checkCatalog, type PlannedTable } from '../map/catalog.ts';
import { openPgPort } from '../pg/client.ts';
import type { PgPort } from '../pg/port.ts';
import { exportTables, type ExportDeps, type ExportResult } from './export.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const LEAGUE = 'Rise of the Abyssal';
const ITEM = 'Item Class: Rings\nRarity: Rare\nBlood Loop\nRuby Ring';

type Column = { readonly name: string; readonly type: string; readonly dims: number };
const columnsOf = (type: string, names: readonly string[]): Column[] =>
  names.map((name) => ({ name, type, dims: 0 }));

const RUNS = [
  [200, 'ok', '{"status":"ok"}', null],
  [200, 'insufficient_data', '{"status":"insufficient_data"}', null],
  [200, 'no_market', '{"status":"no_market"}', null],
  [200, 'no-market', '{"status":"no-market"}', null],
  [200, 'no-mods', '{"status":"no-mods"}', null],
  [400, null, '{"error":"refused"}', null],
  [499, null, null, null],
  [200, 'ok', '{"status":"ok"}', 1],
  [200, 'ok', null, null],
] as const;

/** first_seen as float8 lets a test hand SQLite's STRICT INTEGER a 1.5, a value an int8 column cannot hold. */
const listingColumns = (firstSeen = 'int8'): Column[] => [
  ...columnsOf('text', ['listing_id', 'league', 'account']),
  ...columnsOf(firstSeen, ['first_seen']),
  ...columnsOf('int8', ['last_seen', 'sold_at', 'delisted_at']),
];

const saleColumns = (): Column[] => [
  ...columnsOf('int8', ['id']),
  ...columnsOf('text', ['league', 'listing_id']),
  ...columnsOf('int8', ['sold_at']),
  ...columnsOf('float8', ['price_amount']),
  ...columnsOf('text', ['price_currency']),
  ...columnsOf('float8', ['chaos_value', 'divine_chaos']),
  ...columnsOf('text', ['item']),
  ...columnsOf('int8', ['first_seen']),
];

type Cells = Readonly<Record<string, string | number | null>>;

const listingRow = (
  id: string,
  gone: { readonly sold?: number; readonly delisted?: number } = {},
  firstSeen = 1,
): Cells => ({
  listing_id: id,
  league: LEAGUE,
  account: 'Me#0001',
  first_seen: firstSeen,
  last_seen: 2,
  sold_at: gone.sold ?? null,
  delisted_at: gone.delisted ?? null,
});

const saleRow = (
  id: number,
  listingId: string,
  price: readonly [number, string] | null,
): Cells => ({
  id,
  league: LEAGUE,
  listing_id: listingId,
  sold_at: id * 1_000,
  price_amount: price?.[0] ?? null,
  price_currency: price?.[1] ?? null,
  chaos_value: null,
  divine_chaos: price === null ? null : 150,
  item: price === null ? null : '{"name":"x"}',
  first_seen: id * 1_000 + 500,
});

const oldDb = (): FakeTables => ({
  tables: {
    agent_price_items: {
      columns: [
        ...columnsOf('int8', ['id', 'created_at']),
        ...columnsOf('text', ['league', 'purpose', 'request', 'answer']),
        ...columnsOf('int4', ['status']),
        ...columnsOf('text', ['answer_status', 'rung0_hash']),
        ...columnsOf('int4', ['searches', 'fetches']),
        ...columnsOf('int8', ['replay_of']),
      ],
      rows: RUNS.map(([status, answerStatus, answer, replayOf], i) => ({
        id: i + 1,
        created_at: NOON - 10_000 + i,
        league: LEAGUE,
        purpose: 'panel',
        request: JSON.stringify({ itemText: ITEM }),
        answer,
        status,
        answer_status: answerStatus,
        rung0_hash: `r0-${String(i + 1)}`,
        searches: 1,
        fetches: 1,
        replay_of: replayOf,
      })),
    },
    my_listings: {
      columns: listingColumns(),
      rows: [
        listingRow('L1'),
        listingRow('L2', { sold: 3_000 }),
        listingRow('L3', { sold: 1_786_477_038_024 }),
        listingRow('L4', { delisted: 4_000 }),
      ],
    },
    merchant_sales: {
      columns: saleColumns(),
      rows: [
        saleRow(3, 'L2', [2, 'divine']),
        saleRow(5, 'X9', [1, 'exalted']),
        saleRow(6, 'X8', null),
      ],
    },
  },
});

/** Lets the store's writer run: its batch start and paced pauses on the fake clock, its real macrotask hop. */
const settle = async <T>(h: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  pending.then(finish, finish);
  for (let i = 0; i < 2000 && !state.done; i += 1) {
    await h.mono.advanceAsync(100);
    await nextMacrotask();
  }
  return pending;
};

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

const depsOf = (h: TestStore, pg: PgPort, plan: readonly PlannedTable[]): ExportDeps => ({
  pg,
  store: h.store.exportPg,
  plan,
  game: 'poe2',
  images: { fs: createMemoryImageFs(), dir: 'vision/poe2' },
  pacer: { take: async () => Promise.resolve() },
  clocks: { nowMs: () => h.wall.nowMs() },
  yieldMacrotask: async () => nextMacrotask(),
  signal: new AbortController().signal,
});

const runExport = async (h: TestStore, tables: FakeTables): Promise<ExportResult> => {
  const { pg, plan } = await openFake(tables);
  const result = await settle(h, exportTables(depsOf(h, pg, plan)));
  await pg.close();
  return result;
};

const tableRun = (
  result: ExportResult,
  table: string,
): ExportResult['tables'][number] | undefined => result.tables.find((t) => t.table === table);

describe('export loop', () => {
  it("the fixture's 9 agent_price_items cases give 4 price_checks rows of kind run with answer_v 0 and rules_v and own_key null, the other 5 counted by reason, and a cache ask for their rung0_hash misses", async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const result = await runExport(h, oldDb());
    expect(result.stopped).toBeNull();
    const run = tableRun(result, 'agent_price_items');
    expect(run).toMatchObject({
      read: 9,
      appended: 9,
      inserted: { price_checks: 4 },
      skipped: { 'status:no-mods': 1, 'not-200': 2, replay: 1, 'no-answer': 1 },
      watermark: { id: 9, ts: NOON - 10_000 + 8 },
    });
    const checks = h.store.exportPg.exportedChecks();
    expect(checks.ok && checks.value.count).toBe(4);
    const hit = h.store.pricing.cachedAnswer({
      league: LeagueIdSchema.parse(LEAGUE),
      rung0Hash: 'r0-1',
      windowMs: 10 * 365 * 86_400_000,
      rulesV: 1,
      ownKey: '',
    });
    expect(hit).toStrictEqual({ ok: true, value: null });
    await h.store.close();
  });

  it('old my_listings give 4 rows with gone kinds null, vanished, delisted, delisted and keep the row the table already held, counted kept', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const first = await runExport(h, oldDb());
    expect(tableRun(first, 'my_listings')).toMatchObject({ read: 4, inserted: { my_listings: 4 } });
    const present = h.store.exportPg.presentKeys('my_listings', [
      [LEAGUE, 'L1'],
      [LEAGUE, 'L2'],
      [LEAGUE, 'L3'],
      [LEAGUE, 'L4'],
    ]);
    expect(present.ok && present.value.size).toBe(4);
    const again = await runExport(h, oldDb());
    expect(tableRun(again, 'my_listings')).toMatchObject({
      read: 4,
      inserted: {},
      kept: { my_listings: 4 },
    });
    await h.store.close();
  });

  it('3 old merchant_sales give 2 rows and 1 sold_stamps row, and a second run over the same snapshot adds 0 of each', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const first = await runExport(h, oldDb());
    expect(tableRun(first, 'merchant_sales')).toMatchObject({
      read: 3,
      inserted: { merchant_sales: 2, sold_stamps: 1 },
      skipped: { 'null:price_amount': 1 },
    });
    const second = await runExport(h, oldDb());
    expect(tableRun(second, 'merchant_sales')).toMatchObject({ read: 0, inserted: {} });
    const stamps = h.store.exportPg.presentKeys('sold_stamps', [[LEAGUE, 'L2', 3_000]]);
    expect(stamps.ok && stamps.value.size).toBe(1);
    await h.store.close();
  });

  it("a re-run reads only ids above each append table's watermark, a full table whole, and a watermark above the snapshot's largest id is watermark-ahead", async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    await runExport(h, oldDb());
    const grown = oldDb();
    const apis = grown.tables['agent_price_items'];
    if (apis === undefined) {
      throw new Error('no agent_price_items');
    }
    const more: FakeTables = {
      tables: {
        ...grown.tables,
        agent_price_items: {
          ...apis,
          rows: [...apis.rows, { ...apis.rows[0], id: 10, rung0_hash: 'r0-10' }],
        },
      },
    };
    const rerun = await runExport(h, more);
    expect(tableRun(rerun, 'agent_price_items')).toMatchObject({
      read: 1,
      inserted: { price_checks: 1 },
    });
    expect(tableRun(rerun, 'my_listings')).toMatchObject({ read: 4 });
    const shrunk: FakeTables = {
      tables: { ...grown.tables, agent_price_items: { ...apis, rows: apis.rows.slice(0, 5) } },
    };
    const ahead = await runExport(h, shrunk);
    expect(tableRun(ahead, 'agent_price_items')).toMatchObject({ read: 0, watermarkAhead: true });
    await h.store.close();
  });

  it("a run stopped after page 2's lines and before its op, then run again, leaves each SQLite row once and page 2's lines once with the rows pointing at them, and a STRICT refusal reports its table and first key, reads no further page of that table and exits 1", async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const ids = Array.from({ length: 1_200 }, (_, i) => i + 1);
    const big: FakeTables = {
      tables: {
        merchant_sales: {
          columns: saleColumns(),
          rows: ids.map((id) => ({
            id,
            league: LEAGUE,
            listing_id: `S${String(id)}`,
            sold_at: id,
            price_amount: 1,
            price_currency: 'divine',
            chaos_value: null,
            divine_chaos: null,
            item: '{}',
            first_seen: id,
          })),
        },
      },
    };
    const { pg, plan } = await openFake(big);
    const deps = depsOf(h, pg, plan);
    let ops = 0;
    const store = {
      ...deps.store,
      importPage: async (page: Parameters<typeof deps.store.importPage>[0]) => {
        ops += 1;
        if (ops === 2) {
          return {
            kind: 'retryable',
            error: { code: 'store.write', detail: 'SQLITE_FULL: stop' },
          } as const;
        }
        return deps.store.importPage(page);
      },
    };
    const stopped = await settle(h, exportTables({ ...deps, store }));
    await pg.close();
    expect(stopped.stopped).toBe('retryable');

    const again = await runExport(h, big);
    expect(again.stopped).toBeNull();
    // Page 2's 500 lines come back from the stream (R7a), only ids 1001-1200 are read and appended.
    expect(tableRun(again, 'merchant_sales')).toMatchObject({
      read: 200,
      appended: 200,
      inserted: { merchant_sales: 700 },
    });
    const keys = ids.map((id) => [LEAGUE, `S${String(id)}`, id]);
    const present = h.store.exportPg.presentKeys('merchant_sales', keys);
    expect(present.ok && present.value.size).toBe(1_200);
    let lines = 0;
    const scanned = await settle(
      h,
      h.store.exportPg.scanStream('export-pg/merchant_sales', () => {
        lines += 1;
      }),
    );
    expect(scanned.ok).toBe(true);
    expect(lines).toBe(1_200);

    const strict: FakeTables = {
      tables: {
        my_listings: {
          columns: listingColumns('float8'),
          rows: [
            {
              listing_id: 'Z1',
              league: LEAGUE,
              account: 'Me#0001',
              first_seen: 1.5,
              last_seen: 2,
              sold_at: null,
              delisted_at: null,
            },
          ],
        },
      },
    };
    const refused = await runExport(h, strict);
    expect(refused.refused).toMatchObject({ table: 'my_listings', firstKey: `["${LEAGUE}","Z1"]` });
    await h.store.close();
  });

  it('M2 review A-W3: a refused first my_listings page still stamps the sale of a key on the page the refusal left unread', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    // 501 listings: page 1 (500 rows) holds the STRICT refusal, L501 sits alone on page 2.
    const listings = Array.from({ length: 501 }, (_, i) =>
      listingRow(`L${String(i + 1).padStart(3, '0')}`, {}, i === 0 ? 1.5 : 1),
    );
    const refusedListing: FakeTables = {
      tables: {
        my_listings: { columns: listingColumns('float8'), rows: listings },
        merchant_sales: { columns: saleColumns(), rows: [saleRow(3, 'L501', [2, 'divine'])] },
      },
    };
    const result = await runExport(h, refusedListing);
    expect(result.refused).toMatchObject({ table: 'my_listings' });
    expect(tableRun(result, 'merchant_sales')).toMatchObject({
      inserted: { merchant_sales: 1, sold_stamps: 1 },
    });
    const stamps = h.store.exportPg.presentKeys('sold_stamps', [[LEAGUE, 'L501', 3_000]]);
    expect(stamps.ok && stamps.value.size).toBe(1);
    await h.store.close();
  });
});
