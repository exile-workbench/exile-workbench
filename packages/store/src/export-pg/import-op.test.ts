// @layer unit. S11 R8, R14-R17, AC9, AC17: the import op writes a page's rows once by key, its stamps and its watermark in one transaction.
import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { exportPgDb } from '../../testing/export-pg-schema.ts';
import type { ArchiveRef } from '../archive/types.ts';
import { ordinal } from '../rebuild/rejected.ts';
import { importPageOp, watermarkKey, type ImportPage, type ImportTarget } from './import-op.ts';
import type { ExportLine, OldRow } from './types.ts';

const NOW = Date.UTC(2026, 10, 1, 12, 0, 0);
const ITEM = 'Item Class: Rings\nRarity: Rare\nBlood Loop\nRuby Ring';

const lineOf = (table: string, i: number, row: OldRow): ExportLine => {
  const ref: ArchiveRef = {
    file: `export-pg/${table}/2026-11-01.jsonl`,
    offset: i * 100,
    length: 90,
  };
  return { row, ref };
};

const check = (id: number): OldRow => ({
  id,
  created_at: 1_000 + id,
  league: 'Standard',
  purpose: 'panel',
  request: JSON.stringify({ itemText: ITEM }),
  answer: '{"status":"ok","rungs":[{"totalBefore":5}]}',
  status: 200,
  answer_status: 'ok',
  rung0_hash: 'r0',
  searches: 1,
  fetches: 1,
  replay_of: null,
});

const listing = (id: string): OldRow => ({
  league: 'Standard',
  listing_id: id,
  account: 'Me#0001',
  first_seen: 1,
  last_seen: 2,
  sold_at: null,
  delisted_at: null,
});

const sale = (id: number, listingId: string): OldRow => ({
  id,
  league: 'Standard',
  listing_id: listingId,
  sold_at: 5_000 + id,
  price_amount: 2,
  price_currency: 'divine',
  chaos_value: null,
  divine_chaos: 150,
  item: '{"name":"x"}',
  first_seen: 4_000,
});

type Where = { readonly target: ImportTarget | null; readonly table: string };

const page = (
  where: Where,
  rows: readonly OldRow[],
  over: Partial<ImportPage> = {},
): ImportPage => ({
  table: where.table,
  target: where.target,
  game: 'poe2',
  lines: rows.map((row, i) => lineOf(where.table, i, row)),
  ownKeys: new Set(),
  watermark: null,
  exportedAt: NOW,
  nowMs: NOW,
  ...over,
});

const runOp = (
  db: Database.Database,
  p: ImportPage,
): ReturnType<ReturnType<typeof importPageOp>['report']> => {
  const op = importPageOp(p);
  db.transaction(() => {
    op.run(db);
  })();
  return op.report();
};

const count = (db: Database.Database, table: string): number =>
  z.number().parse(db.prepare(`SELECT count(*) FROM "${table}"`).pluck().get());

const watermark = (db: Database.Database, table: string): unknown =>
  db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(watermarkKey(table));

describe('import op', () => {
  it("page 2's op sets export_pg:<table> to its last id and time in the same transaction, an op made to fail after its first insert changes neither rows nor watermark, and a watermark lower than the stored one is refused", () => {
    const db = exportPgDb();
    runOp(
      db,
      page({ target: 'price_checks', table: 'agent_price_items' }, [check(1), check(2)], {
        watermark: { id: 2, ts: 1_002 },
      }),
    );
    runOp(
      db,
      page({ target: 'price_checks', table: 'agent_price_items' }, [check(3), check(4)], {
        watermark: { id: 4, ts: 1_004 },
      }),
    );
    expect(watermark(db, 'agent_price_items')).toBe(
      '{"v":1,"id":4,"ts":1004,"runAt":1793534400000}',
    );
    expect(count(db, 'price_checks')).toBe(4);

    const prepare = db.prepare.bind(db);
    let inserts = 0;
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (sql.startsWith('INSERT INTO "price_checks"')) {
        inserts += 1;
        if (inserts === 2) {
          throw new Error('fault after the first insert');
        }
      }
      return prepare(sql);
    });
    expect(() =>
      runOp(
        db,
        page({ target: 'price_checks', table: 'agent_price_items' }, [check(5), check(6)], {
          watermark: { id: 6, ts: 1_006 },
        }),
      ),
    ).toThrow(/fault after the first insert/u);
    spy.mockRestore();
    expect(count(db, 'price_checks')).toBe(4);
    expect(watermark(db, 'agent_price_items')).toBe(
      '{"v":1,"id":4,"ts":1004,"runAt":1793534400000}',
    );

    expect(() =>
      runOp(
        db,
        page({ target: 'price_checks', table: 'agent_price_items' }, [check(7)], {
          watermark: { id: 3, ts: 1_003 },
        }),
      ),
    ).toThrow(/move back from 4 to 3/u);
    expect(count(db, 'price_checks')).toBe(4);
  });

  it('a page written twice inserts each price_checks row once by run_id, each my_listings and merchant_sales row once by key and reports the second time as kept, and the run_id check plans as SEARCH using price_checks_run_id_idx', () => {
    const db = exportPgDb();
    const checks = page({ target: 'price_checks', table: 'agent_price_items' }, [
      check(1),
      check(2),
    ]);
    const first = runOp(db, checks);
    expect(first).toMatchObject({ inserted: { price_checks: 2 }, kept: {}, rungsStripped: 2 });
    expect(runOp(db, checks)).toMatchObject({ inserted: {}, kept: { price_checks: 2 } });
    expect(count(db, 'price_checks')).toBe(2);

    const listings = page({ target: 'my_listings', table: 'my_listings' }, [
      listing('L1'),
      listing('L2'),
    ]);
    expect(runOp(db, listings).inserted).toStrictEqual({ my_listings: 2 });
    expect(runOp(db, listings).kept).toStrictEqual({ my_listings: 2 });
    const sales = page({ target: 'merchant_sales', table: 'merchant_sales' }, [sale(1, 'L9')]);
    expect(runOp(db, sales).inserted).toStrictEqual({ merchant_sales: 1 });
    expect(runOp(db, sales).kept).toStrictEqual({ merchant_sales: 1 });
    expect([count(db, 'my_listings'), count(db, 'merchant_sales')]).toStrictEqual([2, 1]);

    const plan = z
      .array(z.object({ detail: z.string() }))
      .parse(
        db
          .prepare('EXPLAIN QUERY PLAN SELECT 1 FROM price_checks WHERE run_id = ? LIMIT 1')
          .all('x'),
      );
    expect(plan.map((step) => step.detail).join(' ')).toMatch(
      /SEARCH price_checks USING (COVERING )?INDEX price_checks_run_id_idx/u,
    );
  });

  it('a sold_stamps row is written only for a sale the same op inserted whose key is in ownKeys', () => {
    const db = exportPgDb();
    const own = new Set([JSON.stringify(['Standard', 'L1'])]);
    const report = runOp(
      db,
      page({ target: 'merchant_sales', table: 'merchant_sales' }, [sale(1, 'L1'), sale(2, 'L2')], {
        ownKeys: own,
      }),
    );
    expect(report.inserted).toStrictEqual({ merchant_sales: 2, sold_stamps: 1 });
    expect(
      db.prepare('SELECT league, listing_id, stamped_at, evidence FROM sold_stamps').all(),
    ).toStrictEqual([
      {
        league: 'Standard',
        listing_id: 'L1',
        stamped_at: NOW,
        evidence: '{"ledger":{"amount":2,"currency":"divine"}}',
      },
    ]);
    const again = runOp(
      db,
      page({ target: 'merchant_sales', table: 'merchant_sales' }, [sale(1, 'L1')], {
        ownKeys: own,
      }),
    );
    expect(again).toMatchObject({ inserted: {}, kept: { merchant_sales: 1 } });
    expect(count(db, 'sold_stamps')).toBe(1);
  });

  it('after ops for every target, ninja_passes, my_listing_asks, shop_polls, job_runs, job_state, mod_liquidity, liquidity_samples and liquidity_runs hold the rows they held before', () => {
    const db = exportPgDb();
    const others = [
      'ninja_passes',
      'my_listing_asks',
      'shop_polls',
      'job_runs',
      'job_state',
      'mod_liquidity',
      'liquidity_samples',
      'liquidity_runs',
    ] as const;
    const dump = (): unknown => others.map((table) => db.prepare(`SELECT * FROM "${table}"`).all());
    const before = dump();
    const spy = vi.spyOn(db, 'prepare');
    runOp(db, page({ target: 'price_checks', table: 'agent_price_items' }, [check(1)]));
    runOp(
      db,
      page({ target: 'listing_snapshots', table: 'listing_snapshots' }, [
        { id: 1, ts: 1, league: 'Standard', raw: null },
      ]),
    );
    runOp(db, page({ target: 'my_listings', table: 'my_listings' }, [listing('L1')]));
    runOp(
      db,
      page({ target: 'merchant_sales', table: 'merchant_sales' }, [sale(1, 'L1')], {
        ownKeys: new Set([JSON.stringify(['Standard', 'L1'])]),
      }),
    );
    runOp(
      db,
      page({ target: null, table: 'mod_liquidity' }, [
        { league: 'Standard', category: 'c', stat_id: 's' },
      ]),
    );
    const sqls = spy.mock.calls.map(([sql]) => sql);
    spy.mockRestore();
    expect(sqls.length).toBeGreaterThan(0);
    for (const table of others) {
      expect(
        sqls.filter((sql) => sql.includes(table)),
        table,
      ).toStrictEqual([]);
    }
    expect(dump()).toStrictEqual(before);
  });

  it("each target row's columns equal PRAGMA table_info of its table but id", () => {
    const db = exportPgDb();
    const columnsOf = (table: string): readonly string[] =>
      z
        .array(z.object({ name: z.string() }))
        .parse(db.prepare('SELECT name FROM pragma_table_info(?)').all(table))
        .map((column) => column.name)
        .filter((name) => name !== 'id')
        .toSorted(ordinal);
    const spy = vi.spyOn(db, 'prepare');
    runOp(db, page({ target: 'price_checks', table: 'agent_price_items' }, [check(1)]));
    runOp(db, page({ target: 'my_listings', table: 'my_listings' }, [listing('L1')]));
    runOp(
      db,
      page({ target: 'merchant_sales', table: 'merchant_sales' }, [sale(1, 'L1')], {
        ownKeys: new Set([JSON.stringify(['Standard', 'L1'])]),
      }),
    );
    const sqls = spy.mock.calls.map(([sql]) => sql);
    spy.mockRestore();
    for (const table of ['price_checks', 'my_listings', 'merchant_sales', 'sold_stamps']) {
      const insert = sqls.find((sql) => sql.startsWith(`INSERT INTO "${table}"`)) ?? '';
      const listed = insert.slice(insert.indexOf('(') + 1, insert.indexOf(') VALUES'));
      const inserted = listed
        .split(', ')
        .map((name) => name.replaceAll('"', ''))
        .toSorted(ordinal);
      expect(inserted, table).toStrictEqual(columnsOf(table));
    }
  });

  it("the op's bytes are the sum of its lines' archive lengths plus one LF each, read from the refs without serializing any row", () => {
    // A row whose value throws when read: serializing the page would throw, as JSON.stringify of a 1.8 GB page did.
    const unreadable: OldRow = Object.defineProperty({ id: 1 }, 'payload', {
      enumerable: true,
      get: (): never => {
        throw new Error('the row was serialized');
      },
    });
    const lines: ExportLine[] = [
      lineOf('poeninja_snapshots', 0, unreadable),
      { row: { id: 2 }, ref: { file: 'f', offset: 0, length: 3_000_000 } },
    ];
    const op = importPageOp(page({ target: null, table: 'poeninja_snapshots' }, [], { lines }));
    expect(op.bytes - (90 + 1 + 3_000_000 + 1)).toBe(64);
  });
});
