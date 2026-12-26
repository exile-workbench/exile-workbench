// @layer unit. S9 R1, R2: the mutable-table list and the statement guard over the writer connection, AC1-AC4.
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { readFixture } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { GUARD_CASES } from '../../testing/guard-cases.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { createMeta } from '../meta/meta.ts';
import { applyMigrations } from '../migrations.ts';
import { MUTABLE_TABLES, STORE_FOLDER_MODULES, type MutableTable } from '../mutable-tables.ts';
import type { SqlOp } from './ops.ts';
import { guardWriterDb } from './guarded-db.ts';
import { judgeStatement, StatementRefused } from './statement-guard.ts';
import { createWriter } from './writer.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const REJECTED_FILE = 'store-rejected/2026-10-26.jsonl';
const CREATE_X = 'CREATE TABLE x (id INTEGER PRIMARY KEY) STRICT';
const ALPHA = 'packages/store/testing/fixtures/migrations/ac6/alpha';

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const RejectedLineSchema = z.object({
  op: z.string(),
  error: z.object({ code: z.string(), message: z.string() }),
});

const sqlOp = (kind: string, sql: string, params: readonly unknown[]): SqlOp => ({
  kind,
  bytes: 100,
  row: { sql },
  run: (db) => {
    db.prepare(sql).run(...params);
  },
});

const reasonOf = (sql: string): string => {
  const verdict = judgeStatement(sql, MUTABLE_TABLES);
  return verdict.ok ? 'admitted' : verdict.reason;
};

const refusal = (run: () => unknown): StatementRefused | null => {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof StatementRefused ? error : null;
  }
};

const guarded = (): { readonly raw: Database.Database; readonly db: Database.Database } => {
  const raw = migratedMemoryDb(M1_FOLDERS);
  return { raw, db: guardWriterDb(raw, MUTABLE_TABLES) };
};

describe('mutable tables', () => {
  it('after S10 the list holds the meta entry and the job_state entry with value and updated_at any and delete false, after S17 the ninja_passes payload entry with value empty, after S13a the mod_liquidity entry with drop_ratio_ewma, samples and updated_at any and delete true, and STORE_FOLDER_MODULES maps jobs to jobs', () => {
    const before = MUTABLE_TABLES.slice(0, -3);
    // S35: the three build upserts close the list; their columns are pinned in builds/tables.test.ts.
    expect(MUTABLE_TABLES.slice(-3).map((entry) => entry.table)).toEqual([
      'build_runs',
      'build_characters',
      'build_sightings',
    ]);
    expect(before.map(({ why, ...entry }) => ({ ...entry, why: why.length > 0 }))).toEqual([
      {
        table: 'meta',
        set: [
          { column: 'value', value: 'any' },
          { column: 'updated_at', value: 'any' },
        ],
        delete: false,
        why: true,
      },
      {
        table: 'job_state',
        set: [
          { column: 'value', value: 'any' },
          { column: 'updated_at', value: 'any' },
        ],
        delete: false,
        why: true,
      },
      {
        table: 'my_listings',
        set: [
          { column: 'last_seen_ms', value: 'any' },
          { column: 'gone_at_ms', value: 'any' },
          { column: 'gone_kind', value: 'any' },
          { column: 'gone_poll_id', value: 'any' },
        ],
        delete: false,
        why: true,
      },
      {
        table: 'ninja_passes',
        set: [{ column: 'payload', value: 'empty' }],
        delete: false,
        why: true,
      },
      {
        table: 'mod_liquidity',
        set: [
          { column: 'drop_ratio_ewma', value: 'any' },
          { column: 'samples', value: 'any' },
          { column: 'updated_at', value: 'any' },
        ],
        delete: true,
        why: true,
      },
      {
        table: 'market_watch_deferrals',
        set: [
          { column: 'misses', value: 'any' },
          { column: 'deferred_until', value: 'any' },
          { column: 'reason', value: 'any' },
          { column: 'updated_at', value: 'any' },
        ],
        delete: false,
        why: true,
      },
      {
        table: 'stash_tabs',
        set: [
          { column: 'name', value: 'any' },
          { column: 'type', value: 'any' },
          { column: 'tab_index', value: 'any' },
          { column: 'colour', value: 'any' },
          { column: 'tracked', value: 'any' },
          { column: 'last_seen_at_ms', value: 'any' },
        ],
        delete: false,
        why: true,
      },
      {
        table: 'stash_snapshots',
        set: [
          { column: 'complete', value: 'any' },
          { column: 'total_chaos', value: 'any' },
          { column: 'divine_chaos', value: 'any' },
          { column: 'pass_at_ms', value: 'any' },
          { column: 'tabs_walked', value: 'any' },
          { column: 'error', value: 'any' },
          { column: 'closed_at_ms', value: 'any' },
          { column: 'priced_items', value: 'any' },
          { column: 'total_items', value: 'any' },
        ],
        delete: false,
        why: true,
      },
      { table: 'stash_snapshot_items', set: [], delete: true, why: true },
    ]);
    expect(STORE_FOLDER_MODULES).toEqual({
      meta: 'store',
      pricing: 'price',
      trade: 'trade',
      ninja: 'ninja',
      liquidity: 'liquidity',
      jobs: 'jobs',
      'shop-watch': 'shop-watch',
      'market-watch': 'market-watch',
      stash: 'stash',
      scanner: 'scanner',
      agent: 'agent',
      builds: 'builds',
    });
  });
});

describe('statement guard', () => {
  it("the compiled meta upsert is admitted and an UPDATE of price_checks, a DELETE of listing_snapshots, a REPLACE INTO meta and an INSERT OR REPLACE INTO meta each reject only their op with one store-rejected line while the batch's other ops commit", async () => {
    const mono = new FakeMonoClock();
    const clocks = fakeStoreClocks(new FakeWallClock(NOON_26), mono);
    const fs = new MemoryArchive(mono);
    const appender = createAppender({ fs, clocks, logger: silent, onResult: () => undefined });
    const { raw, db } = guarded();
    const writer = createWriter({ db, appender, clocks, logger: silent });
    const meta = createMeta({ db, reader: raw, writer, clocks, logger: silent });
    const refused = [
      sqlOp('update.price_checks', 'UPDATE "price_checks" SET "status" = ?', ['done']),
      sqlOp('delete.listing_snapshots', 'DELETE FROM "listing_snapshots"', []),
      sqlOp('replace.meta', 'REPLACE INTO "meta" ("key", "value", "updated_at") VALUES (?, ?, ?)', [
        'k',
        'v',
        1,
      ]),
      sqlOp(
        'insert-or-replace.meta',
        'INSERT OR REPLACE INTO "meta" ("key", "value", "updated_at") VALUES (?, ?, ?)',
        ['k', 'v', 1],
      ),
    ];
    const insert = sqlOp(
      'price.check',
      "INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, searches, fetches) VALUES (?, 'run', 'test', 'h1', 'item', 0, 0)",
      [NOON_26],
    );

    meta.put('bank_snapshot:a', 'v1');
    const results = [insert, ...refused].map(async (op) => writer.submit(op));
    await mono.advanceAsync(0);
    await writer.drain();

    expect((await Promise.all(results)).map((r) => r.ok)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(raw.prepare('SELECT count(*) FROM price_checks').pluck().get()).toBe(1);
    expect(meta.get('bank_snapshot:a')).toEqual({ ok: true, value: 'v1' });
    const lines = new TextDecoder()
      .decode(fs.bytesOf(REJECTED_FILE))
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => parseJson(line, RejectedLineSchema, 'store-rejected line'));
    expect(lines).toEqual(
      refused.map((op) => ({
        ok: true,
        value: {
          op: op.kind,
          error: { code: '', message: `statement refused: ${reasonOf(String(op.row['sql']))}` },
        },
      })),
    );
  });

  it("a test entry ninja_passes.payload null admits SET payload = NULL and refuses SET payload = ? and SET payload = ''", () => {
    // S17's own ninja_passes entry (value empty) is swapped for the test entry: the guard reads a table's first entry.
    const list: readonly MutableTable[] = [
      ...MUTABLE_TABLES.filter((entry) => entry.table !== 'ninja_passes'),
      {
        table: 'ninja_passes',
        set: [{ column: 'payload', value: 'null' }],
        delete: false,
        why: 'AC3',
      },
    ];

    expect(
      judgeStatement('UPDATE "ninja_passes" SET "payload" = NULL WHERE "id" = ?', list),
    ).toEqual({ ok: true });
    expect(judgeStatement('UPDATE "ninja_passes" SET "payload" = ? WHERE "id" = ?', list).ok).toBe(
      false,
    );
    expect(
      judgeStatement('UPDATE "ninja_passes" SET "payload" = \'\' WHERE "id" = ?', list).ok,
    ).toBe(false);
    expect(judgeStatement('UPDATE "ninja_passes" SET "payload" = NULL', MUTABLE_TABLES).ok).toBe(
      false,
    );
  });

  it('CREATE TABLE after open, PRAGMA writable_schema = ON, user_version = 5 and journal_mode = DELETE are refused, synchronous = FULL and wal_checkpoint(TRUNCATE) are admitted, and the migration runner applies the same CREATE TABLE before the guard is armed', () => {
    const raw = migratedMemoryDb(M1_FOLDERS);
    const applied = applyMigrations(
      raw,
      [{ module: 'alpha', dir: fileURLToPath(new URL(`../../../../${ALPHA}`, import.meta.url)) }],
      {
        nowMs: () => 0,
        logger: silent,
      },
    );
    expect(applied.ok).toBe(true);
    const tables = (): unknown[] =>
      raw
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('alpha_items', 'x')",
        )
        .pluck()
        .all();
    expect(tables()).toEqual(['alpha_items']);
    const db = guardWriterDb(raw, MUTABLE_TABLES);
    const alphaCreate = readFixture(`${ALPHA}/0001-alpha-items.sql`);

    expect(refusal(() => db.exec(alphaCreate))?.sql).toBe(alphaCreate);
    expect(refusal(() => db.exec(CREATE_X))?.sql).toBe(CREATE_X);
    expect(refusal(() => db.prepare(CREATE_X))?.sql).toBe(CREATE_X);
    expect(refusal(() => db.pragma('writable_schema = ON'))?.sql).toBe(
      'PRAGMA writable_schema = ON',
    );
    expect(refusal(() => db.exec('PRAGMA writable_schema = ON'))).toBeInstanceOf(StatementRefused);
    expect(refusal(() => db.pragma('user_version = 5'))).toBeInstanceOf(StatementRefused);
    expect(refusal(() => db.pragma('journal_mode = DELETE'))).toBeInstanceOf(StatementRefused);
    expect(raw.pragma('user_version', { simple: true })).toBe(0);
    expect(tables()).toEqual(['alpha_items']);

    db.pragma('synchronous = FULL');
    expect(raw.pragma('synchronous', { simple: true })).toBe(2);
    expect(db.pragma('wal_checkpoint(TRUNCATE)')).toEqual([{ busy: 0, log: -1, checkpointed: -1 }]);
  });

  it('the evasion rows of GUARD_CASES are refused (an unquoted SET column after a listed one, a WITH clause before UPDATE, DELETE or INSERT, a comment between SET and the column, a token the judge cannot read), and reading then or a symbol on the guarded handle answers undefined', () => {
    const judged = GUARD_CASES.map((c) => ({
      form: c.form,
      admitted: judgeStatement(c.sql, MUTABLE_TABLES).ok,
    }));
    expect(judged).toEqual(GUARD_CASES.map((c) => ({ form: c.form, admitted: c.admitted })));
    const evasions = GUARD_CASES.filter((c) => c.form.startsWith('evasion: '));
    expect(evasions.map((c) => c.form)).toEqual(
      expect.arrayContaining([
        'evasion: an unquoted SET column after a listed one',
        'evasion: WITH before UPDATE',
        'evasion: WITH before DELETE',
        'evasion: WITH before INSERT',
        'evasion: a block comment between SET and the column',
        'evasion: a backtick identifier',
        'evasion: a bracket identifier',
        'evasion: a stray byte',
        'evasion: two statements',
      ]),
    );
    const { raw, db } = guarded();
    for (const c of GUARD_CASES.filter((row) => !row.admitted)) {
      expect({ form: c.form, refused: refusal(() => db.prepare(c.sql))?.sql }).toEqual({
        form: c.form,
        refused: c.sql,
      });
    }

    expect(Reflect.get(db, 'then')).toBeUndefined();
    expect(Reflect.get(db, Symbol.iterator)).toBeUndefined();
    expect(Reflect.get(db, Symbol.toPrimitive)).toBeUndefined();
    // The raw handle's native-connection symbol: reflection on the guarded handle never hands its value out.
    const [native] = Object.getOwnPropertySymbols(raw);
    expect(native).toBeDefined();
    expect(refusal(() => Object.getOwnPropertyDescriptor(db, native ?? Symbol.iterator))?.sql).toBe(
      '<getOwnPropertyDescriptor>',
    );
    expect(refusal(() => Object.getOwnPropertySymbols(db))?.sql).toBe('<ownKeys>');
    expect(
      refusal(() => Object.defineProperty(db, 'prepare', { value: raw.prepare.bind(raw) }))?.sql,
    ).toBe('<defineProperty>');
    expect(refusal(() => Reflect.get(db, 'transaction'))?.sql).toBe('<member transaction>');
    expect(refusal(() => Reflect.get(db, 'loadExtension'))).toBeInstanceOf(StatementRefused);
    expect([db.inTransaction, db.open, db.memory, db.readonly]).toEqual([false, true, true, false]);
    db.exec('BEGIN IMMEDIATE');
    expect(db.inTransaction).toBe(true);
    db.exec('ROLLBACK');
    db.close();
    expect(raw.open).toBe(false);
  });

  it('the guarded handle refuses every other trap (setPrototypeOf, getPrototypeOf, set, deleteProperty, has, preventExtensions, isExtensible) and a prototype swap never reaches the raw handle', () => {
    const { raw, db } = guarded();
    const seen: unknown[] = [];
    const swap = {
      prepare(this: unknown) {
        seen.push(this);
        return { run: () => ({}) };
      },
    };

    expect(refusal(() => Object.setPrototypeOf(db, swap))?.sql).toBe('<setPrototypeOf>');
    expect(refusal(() => db.prepare('SELECT 1'))).toBeNull();
    expect(seen).toEqual([]);
    expect(Object.getPrototypeOf(raw)).not.toBe(swap);
    expect(refusal(() => Object.getPrototypeOf(db))?.sql).toBe('<getPrototypeOf>');
    expect(refusal(() => Reflect.set(db, 'prepare', () => raw))?.sql).toBe('<set>');
    expect(refusal(() => Reflect.deleteProperty(db, 'prepare'))?.sql).toBe('<deleteProperty>');
    expect(refusal(() => 'prepare' in db)?.sql).toBe('<has>');
    expect(refusal(() => Object.preventExtensions(db))?.sql).toBe('<preventExtensions>');
    expect(refusal(() => Object.isExtensible(db))?.sql).toBe('<isExtensible>');
  });

  it('a prepared Statement never hands out its connection: database, an unlisted member and every reflection trap are refused, pluck and bind keep the guard, run, get and all answer', () => {
    const { raw, db } = guarded();
    const stmt = db.prepare('SELECT count(*) AS n FROM meta WHERE "key" IS NOT ?');
    const swap = { database: raw };

    expect(refusal(() => Reflect.get(stmt, 'database'))?.sql).toBe('<statement member database>');
    expect(refusal(() => Reflect.get(stmt.pluck(), 'database'))?.sql).toBe(
      '<statement member database>',
    );
    expect(refusal(() => Reflect.get(stmt.bind('x'), 'database'))?.sql).toBe(
      '<statement member database>',
    );
    expect(refusal(() => Reflect.get(stmt, 'constructor'))).toBeInstanceOf(StatementRefused);
    expect(refusal(() => Object.getOwnPropertyDescriptor(stmt, 'database'))?.sql).toBe(
      '<statement getOwnPropertyDescriptor>',
    );
    expect(refusal(() => Object.keys(stmt))?.sql).toBe('<statement ownKeys>');
    expect(refusal(() => Object.setPrototypeOf(stmt, swap))?.sql).toBe(
      '<statement setPrototypeOf>',
    );
    expect(refusal(() => Object.getPrototypeOf(stmt))?.sql).toBe('<statement getPrototypeOf>');
    expect(refusal(() => Object.defineProperty(stmt, 'run', { value: () => raw }))?.sql).toBe(
      '<statement defineProperty>',
    );
    expect(refusal(() => Reflect.set(stmt, 'run', () => raw))?.sql).toBe('<statement set>');
    expect(refusal(() => 'database' in stmt)?.sql).toBe('<statement has>');
    // The iterator's own `statement` property is the raw Statement: iterate is not forwarded.
    expect(refusal(() => Reflect.get(stmt, 'iterate'))?.sql).toBe('<statement member iterate>');
    const fresh = db.prepare('SELECT count(*) AS n FROM meta WHERE "key" IS NOT ?');
    expect(fresh.pluck().get('x')).toBe(0);
    expect(db.prepare('SELECT 1 AS a').all()).toEqual([{ a: 1 }]);
    expect(db.prepare('SELECT 1 AS a').source).toBe('SELECT 1 AS a');
  });
});
