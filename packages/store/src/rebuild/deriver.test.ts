// @layer unit. S9 R24, R27: a derived op inserts a row only when its archive key is absent, checked through the lookup index.
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { ArchiveRef } from '../archive/types.ts';
import { absenceSql, deriveOp, type Deriver, type DerivedOp, type DerivedRow } from './deriver.ts';

const REF = {
  file: 'test-stream/2026-10-30.jsonl',
  offset: 120,
  length: 48,
} as const satisfies ArchiveRef;

// Snake-case column names, as the table's: a Record keyed by a literal union, not camelCase members.
type TestRow = Readonly<
  Record<'league' | 'item_id' | 'archive_file', string> &
    Record<'ts' | 'line_index' | 'archive_offset' | 'archive_length', number>
>;

const TEST_DERIVER = {
  table: 'derived_items',
  streams: ['test-stream'],
  lineIndexColumn: 'line_index',
  lookup: ['league', 'item_id', 'ts'],
  derive: (): readonly TestRow[] => [],
} as const satisfies Deriver<TestRow>;

const testDb = (): Database.Database => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE derived_items (
    id INTEGER PRIMARY KEY,
    league TEXT NOT NULL,
    item_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    line_index INTEGER NOT NULL,
    archive_file TEXT NOT NULL,
    archive_offset INTEGER NOT NULL,
    archive_length INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX derived_items_lookup ON derived_items (league, item_id, ts);`);
  return db;
};

const row = (index: number): TestRow => ({
  league: 'Standard',
  item_id: `item-${String(index)}`,
  ts: 1_000 + index,
  line_index: index,
  archive_file: REF.file,
  archive_offset: REF.offset,
  archive_length: REF.length,
});

const runInTransaction = (db: Database.Database, op: DerivedOp): void => {
  db.transaction(() => {
    op.run(db);
  })();
};

const count = (db: Database.Database): unknown =>
  db.prepare('SELECT count(*) AS n FROM derived_items').pluck().get();

describe('deriver op', () => {
  it("a derived op inserts each row only when no row holds its archive_file, archive_offset and line index, inside the op's transaction, so running it twice leaves the rows once", () => {
    const db = testDb();
    const op = deriveOp(TEST_DERIVER, [row(0), row(1), row(2)], REF);
    expect(op).not.toBeNull();
    if (op === null) {
      return;
    }
    runInTransaction(db, op);
    expect(op.inserted()).toBe(3);
    runInTransaction(db, op);
    expect(op.inserted()).toBe(0);
    expect(count(db)).toBe(3);

    // Same lookup values at another line index are a different archive key: inserted.
    const other = deriveOp(TEST_DERIVER, [{ ...row(1), line_index: 7 }, row(2)], REF);
    expect(other).not.toBeNull();
    if (other === null) {
      return;
    }
    runInTransaction(db, other);
    expect(other.inserted()).toBe(1);
    expect(count(db)).toBe(4);
    expect(deriveOp(TEST_DERIVER, [], REF)).toBeNull();
  });

  it("a deriver's lookup check SQL selects by its lookup columns plus the pointer columns and the op's store-rejected row names the table, archive_file and archive_offset", () => {
    const sql = absenceSql(TEST_DERIVER);
    expect(sql).toBe(
      'SELECT 1 FROM "derived_items" WHERE "league" = ? AND "item_id" = ? AND "ts" = ? AND "archive_file" = ? AND "archive_offset" = ? AND "line_index" = ? LIMIT 1',
    );
    const plan = testDb()
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all('Standard', 'item-0', 1_000, REF.file, REF.offset, 0);
    expect(JSON.stringify(plan)).toContain('USING INDEX derived_items_lookup');

    const rows = [row(0), row(1)];
    const op = deriveOp(TEST_DERIVER, rows, REF);
    expect(op?.kind).toBe('derived_items');
    expect(op?.row).toStrictEqual({
      table: 'derived_items',
      archive_file: REF.file,
      archive_offset: REF.offset,
      archive_length: REF.length,
      rows: 2,
    });
    expect(op?.bytes).toBe(Buffer.byteLength(JSON.stringify(rows), 'utf8') + 64);

    const bad: Deriver<DerivedRow> = { ...TEST_DERIVER, lineIndexColumn: 'line"; DROP' };
    expect(() => absenceSql(bad)).toThrow(/identifier/u);
    expect(() => deriveOp(bad, [row(0)], REF)).toThrow(/identifier/u);
  });
});
