// @layer unit. S9 R3: the mutable-table contract test, the list against the full schema and the source scan, AC5, AC6.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fullSchemaDb } from '../testing/full-schema.ts';
import { GUARD_CASES } from '../testing/guard-cases.ts';
import { checkMutableTables, scanStoreSource } from '../testing/source-scan.ts';
import { MODULE_TABLES } from './generated/module-tables.ts';
import { MUTABLE_TABLES, STORE_FOLDER_MODULES, type MutableTable } from './mutable-tables.ts';

const STORE_SRC = fileURLToPath(new URL('.', import.meta.url));
const SCAN_FIXTURE = fileURLToPath(new URL('../testing/fixtures/scan', import.meta.url));
const SCAN_LOWER_FIXTURE = fileURLToPath(
  new URL('../testing/fixtures/scan-lower', import.meta.url),
);
const SCAN_EVADE_FIXTURE = fileURLToPath(
  new URL('../testing/fixtures/scan-evade', import.meta.url),
);

const scanOf = (root: string): ReturnType<typeof scanStoreSource> =>
  scanStoreSource({
    root,
    folderModules: STORE_FOLDER_MODULES,
    list: MUTABLE_TABLES,
    moduleTables: MODULE_TABLES,
  });

const entry = (table: string, set: MutableTable['set']): MutableTable => ({
  table,
  set,
  delete: false,
  why: 'test fixture',
});

/** R2's forms, each needing at least one GUARD_CASES row with this verdict. */
const R2_FORMS: readonly { readonly sql: RegExp; readonly admitted: boolean }[] = [
  { sql: /^SELECT /, admitted: true },
  { sql: /^INSERT INTO /i, admitted: true },
  { sql: /^BEGIN/, admitted: true },
  { sql: /^COMMIT$/, admitted: true },
  { sql: /^ROLLBACK$/, admitted: true },
  { sql: /^SAVEPOINT /, admitted: true },
  { sql: /^RELEASE /, admitted: true },
  { sql: /^PRAGMA synchronous$/, admitted: true },
  { sql: /^PRAGMA journal_mode$/, admitted: true },
  { sql: /^PRAGMA user_version$/, admitted: true },
  { sql: /^PRAGMA page_count$/, admitted: true },
  { sql: /^PRAGMA freelist_count$/, admitted: true },
  { sql: /^PRAGMA data_version$/, admitted: true },
  { sql: /^PRAGMA table_info\(/, admitted: true },
  { sql: /^PRAGMA index_list\(/, admitted: true },
  { sql: /^PRAGMA index_info\(/, admitted: true },
  { sql: /^PRAGMA quick_check$/, admitted: true },
  { sql: /^PRAGMA integrity_check$/, admitted: true },
  { sql: /^PRAGMA synchronous = NORMAL$/, admitted: true },
  { sql: /^PRAGMA synchronous = FULL$/, admitted: true },
  { sql: /^PRAGMA wal_checkpoint\(PASSIVE\)$/, admitted: true },
  { sql: /^PRAGMA wal_checkpoint\(TRUNCATE\)$/, admitted: true },
  { sql: /^UPDATE "meta" SET "value" = /, admitted: true },
  { sql: /on conflict \("key"\) do update set "value"/i, admitted: true },
  { sql: /^UPDATE "price_checks" SET /, admitted: false },
  { sql: /^DELETE FROM "/, admitted: false },
  { sql: /^REPLACE INTO /, admitted: false },
  { sql: /^INSERT OR REPLACE INTO /, admitted: false },
  { sql: /^PRAGMA writable_schema/, admitted: false },
  { sql: /^PRAGMA user_version = /, admitted: false },
  { sql: /^PRAGMA schema_version/, admitted: false },
  { sql: /^PRAGMA journal_mode = /, admitted: false },
  { sql: /^PRAGMA foreign_keys = /, admitted: false },
  { sql: /^PRAGMA trusted_schema = /, admitted: false },
  { sql: /^PRAGMA locking_mode/, admitted: false },
  { sql: /^PRAGMA auto_vacuum/, admitted: false },
  { sql: /^PRAGMA incremental_vacuum/, admitted: false },
  { sql: /^PRAGMA optimize/, admitted: false },
  { sql: /^CREATE TABLE /, admitted: false },
] as const;

describe('mutable-table contract', () => {
  it('every MUTABLE_TABLES entry matches the full schema, every STORE_FOLDER_MODULES value is a MODULE_TABLES key and GUARD_CASES holds one case per admitted and refused form', () => {
    const db = fullSchemaDb();
    expect(checkMutableTables(db, MUTABLE_TABLES)).toEqual([]);
    db.close();

    for (const module of Object.values(STORE_FOLDER_MODULES)) {
      expect(Object.keys(MODULE_TABLES)).toContain(module);
    }

    const forms = GUARD_CASES.map((guardCase) => guardCase.form);
    expect(new Set(forms).size).toBe(forms.length);
    const missing = R2_FORMS.filter(
      (form) =>
        !GUARD_CASES.some(
          (guardCase) => guardCase.admitted === form.admitted && form.sql.test(guardCase.sql),
        ),
    ).map((form) => `${String(form.sql)} admitted=${String(form.admitted)}`);
    expect(missing).toEqual([]);
  });

  it('every MUTABLE_TABLES entry matches the full schema and ninja_passes payload is a TEXT column with value empty', () => {
    const db = fullSchemaDb();
    expect(checkMutableTables(db, MUTABLE_TABLES)).toEqual([]);
    const column = db
      .prepare<[], { readonly type: string }>(
        "SELECT type FROM pragma_table_info('ninja_passes') WHERE name = 'payload'",
      )
      .get();
    db.close();
    expect(column?.type).toBe('TEXT');
    expect(MUTABLE_TABLES.find((t) => t.table === 'ninja_passes')).toEqual({
      table: 'ninja_passes',
      set: [{ column: 'payload', value: 'empty' }],
      delete: false,
      why: 'X56 cold move: payloads past the newest 7 of a league, every body is an archive line',
    });
  });

  it('an entry naming a missing table, a missing column, a NOT NULL column with value null or an INTEGER column with value empty fails naming the entry, one fixture each', () => {
    const db = fullSchemaDb();
    const check = (fixture: MutableTable): readonly string[] => checkMutableTables(db, [fixture]);

    expect(check(entry('no_such_table', [{ column: 'value', value: 'any' }]))).toEqual([
      'entry no_such_table: no such table in the full schema',
    ]);
    expect(check(entry('meta', [{ column: 'no_such_column', value: 'any' }]))).toEqual([
      'entry meta.no_such_column: no such column',
    ]);
    expect(check(entry('meta', [{ column: 'value', value: 'null' }]))).toEqual([
      'entry meta.value: value null on a NOT NULL column',
    ]);
    expect(check(entry('meta', [{ column: 'updated_at', value: 'empty' }]))).toEqual([
      'entry meta.updated_at: value empty on column type INTEGER',
    ]);
    // Positive controls: a nullable column takes null, a TEXT column takes empty.
    expect(
      check(
        entry('price_checks', [
          { column: 'status', value: 'null' },
          { column: 'answer', value: 'empty' },
        ]),
      ),
    ).toEqual([]);
    db.close();
  });

  it("the scan fails on updateTable('price_checks') and a DELETE string outside meta naming file and line, fails on an UPDATE in the unmapped fixture folder foo naming foo unmapped, and over the committed store source skips statement-guard.ts and mutable-tables.ts by name, finds hits only in meta, jobs, shop-watch, ninja, liquidity, market-watch, stash and builds and reads more than 20 files", () => {
    const fixture = scanOf(SCAN_FIXTURE);
    expect(fixture.files).toBe(3);
    expect(fixture.hits.filter((hit) => hit.folder === 'meta').length).toBeGreaterThan(0);
    expect(fixture.failures).toEqual([
      'foo/foo-update.ts:2: UPDATE in folder foo/: foo/ unmapped',
      'pricing/price-write.ts:2: updateTable in folder pricing/: module price owns no entry with a set',
      'pricing/price-write.ts:3: updateTable in folder pricing/: module price owns no entry with a set',
      'pricing/price-write.ts:4: DELETE in folder pricing/: module price owns no delete',
    ]);

    const committed = scanOf(STORE_SRC);
    expect(committed.failures).toEqual([]);
    expect(committed.skipped).toEqual(['mutable-tables.ts', 'writer/statement-guard.ts']);
    expect(committed.files).toBeGreaterThan(20);
    expect(committed.hits.length).toBeGreaterThan(0);
    expect(new Set(committed.hits.map((hit) => hit.folder))).toEqual(
      new Set([
        'meta',
        'jobs',
        'shop-watch',
        'ninja',
        'liquidity',
        'market-watch',
        'stash',
        // S35 R12: the builds upserts by old id.
        'builds',
      ]),
    );
  });

  it('the scan fails on lower-case delete from, insert or replace into, update meta set, a delete from split over two lines and replace into, and finds no hit in Map.delete or a bare lower-case word', () => {
    const scan = scanOf(SCAN_LOWER_FIXTURE);
    expect(scan.files).toBe(1);
    expect(scan.failures).toEqual([
      'pricing/price-lower.ts:3: DELETE in folder pricing/: module price owns no delete',
      'pricing/price-lower.ts:4: REPLACE in folder pricing/: REPLACE is a hidden delete',
      'pricing/price-lower.ts:5: UPDATE in folder pricing/: module price owns no entry with a set',
      'pricing/price-lower.ts:6: DELETE in folder pricing/: module price owns no delete',
      'pricing/price-lower.ts:8: REPLACE in folder pricing/: REPLACE is a hidden delete',
    ]);
  });

  it('the scan fails on update with a schema, quoted names, AS, INDEXED BY, NOT INDEXED, mixed case and brackets, on comments between the keywords and on concatenated and template literals, and finds no hit in prose comments, an insert, a select or a prose string', () => {
    const scan = scanOf(SCAN_EVADE_FIXTURE);
    expect(scan.files).toBe(1);
    const set = 'module price owns no entry with a set';
    expect(scan.failures).toEqual([
      `pricing/price-evade.ts:5: UPDATE in folder pricing/: ${set}`,
      `pricing/price-evade.ts:6: UPDATE in folder pricing/: ${set}`,
      `pricing/price-evade.ts:7: UPDATE in folder pricing/: ${set}`,
      `pricing/price-evade.ts:8: UPDATE in folder pricing/: ${set}`,
      'pricing/price-evade.ts:9: DELETE in folder pricing/: module price owns no delete',
      `pricing/price-evade.ts:10: UPDATE in folder pricing/: ${set}`,
      'pricing/price-evade.ts:11: DELETE in folder pricing/: module price owns no delete',
      `pricing/price-evade.ts:12: UPDATE in folder pricing/: ${set}`,
      `pricing/price-evade.ts:13: UPDATE in folder pricing/: ${set}`,
      `pricing/price-evade.ts:14: UPDATE in folder pricing/: ${set}`,
      'pricing/price-evade.ts:15: REPLACE in folder pricing/: REPLACE is a hidden delete',
      // Review W1, W2: a bare verb in a literal, an escape, a ternary or a call in the concatenation,
      // a builder word as a key, and two literals after a regex literal that holds a backtick.
      `pricing/price-evade.ts:27: UPDATE in folder pricing/: ${set}`,
      `pricing/price-evade.ts:30: UPDATE in folder pricing/: ${set}`,
      `pricing/price-evade.ts:31: UPDATE in folder pricing/: ${set}`,
      `pricing/price-evade.ts:32: UPDATE in folder pricing/: ${set}`,
      'pricing/price-evade.ts:33: deleteFrom in folder pricing/: module price owns no delete',
      'pricing/price-evade.ts:34: DELETE in folder pricing/: module price owns no delete',
      'pricing/price-evade.ts:39: DELETE in folder pricing/: module price owns no delete',
      `pricing/price-evade.ts:40: UPDATE in folder pricing/: ${set}`,
    ]);
  });

  it('the scan fails on every UPDATE word in the meta fixture when the only meta entry has an empty set, so an owned entry alone admits none', () => {
    const scan = scanStoreSource({
      root: SCAN_FIXTURE,
      folderModules: STORE_FOLDER_MODULES,
      list: [entry('meta', [])],
      moduleTables: MODULE_TABLES,
    });
    expect(scan.failures.filter((failure) => failure.startsWith('meta/'))).toEqual([
      'meta/meta-upsert.ts:2: doUpdateSet in folder meta/: module store owns no entry with a set',
      'meta/meta-upsert.ts:3: doUpdateSet in folder meta/: module store owns no entry with a set',
      'meta/meta-upsert.ts:3: UPDATE in folder meta/: module store owns no entry with a set',
    ]);
  });
});
