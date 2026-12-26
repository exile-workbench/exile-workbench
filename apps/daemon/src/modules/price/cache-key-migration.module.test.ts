// @layer module. The price cache key migration (S12a R30, AC31): 0002 adds rules_v and own_key to M1 rows, NULL in both, and leaves 0001 as locked.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- the test plants an M1-only price folder and reads 0001's bytes
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSchemaFile, storeMigrationFolder } from '@exile-workbench/store/codegen';
import { afterEach, describe, expect, it } from 'vitest';
import { readLock } from '../../migration-lock.ts';

const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const PRICE_DIR = fileURLToPath(new URL('./migrations', import.meta.url));
const FIRST = '0001-price-checks.sql';

// The rows are read through the store's own better-sqlite3, typed by the members used: the daemon declares no SQLite dependency.
type Statement = {
  readonly all: (...params: readonly unknown[]) => unknown[];
  readonly run: (...params: readonly unknown[]) => unknown;
};
type Db = { readonly prepare: (sql: string) => Statement; readonly close: () => unknown };
type DbCtor = new (path: string) => Db;
const isDbCtor = (value: unknown): value is DbCtor => typeof value === 'function';

const openDb = (path: string): Db => {
  const storeRequire = createRequire(join(root, 'packages/store/package.json'));
  const loaded: unknown = storeRequire('better-sqlite3');
  if (!isDbCtor(loaded)) {
    throw new Error('better-sqlite3 did not load as a constructor');
  }
  return new loaded(path);
};

const M1_ROWS = [
  [
    1,
    1_792_000_000_000,
    'run',
    'run-1',
    null,
    'Rise of the Abyssal',
    'overlay',
    'h1',
    'Item text 1',
    'r1',
    'ring',
    'priced',
    '{"a":1}',
    1,
    null,
    3,
    2,
  ],
  [
    2,
    1_792_000_100_000,
    'refused',
    null,
    null,
    null,
    'overlay',
    'h2',
    'Item text 2',
    null,
    null,
    null,
    null,
    null,
    'no league',
    0,
    0,
  ],
] as const;

describe('price cache key migration', () => {
  const planted: string[] = [];
  afterEach(() => {
    for (const dir of planted.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a database holding M1 price_checks rows keeps every value after 0002 with rules_v and own_key NULL, and the sha256 of 0001 equals its migrations.lock.json entry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'price-cache-key-'));
    planted.push(dir);
    const m1Price = join(dir, 'price-m1');
    mkdirSync(m1Price);
    copyFileSync(join(PRICE_DIR, FIRST), join(m1Price, FIRST));
    const dbPath = join(dir, 'state.db');

    // M1: the price folder's 0001 alone, then two rows as M1 wrote them.
    expect(
      buildSchemaFile(dbPath, [storeMigrationFolder, { module: 'price', dir: m1Price }], () => 0)
        .ok,
    ).toBe(true);
    const m1 = openDb(dbPath);
    const insert = m1.prepare(
      'INSERT INTO price_checks (id, ts, kind, run_id, replay_of, league, origin, item_hash, item_text, rung0_hash, category, status, answer, answer_v, refusal, searches, fetches) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const row of M1_ROWS) {
      insert.run(...row);
    }
    m1.close();

    // S12a: the real price folder, so 0002 applies on top.
    expect(
      buildSchemaFile(dbPath, [storeMigrationFolder, { module: 'price', dir: PRICE_DIR }], () => 0)
        .ok,
    ).toBe(true);
    const after = openDb(dbPath);
    const rows = after
      .prepare(
        'SELECT id, ts, kind, run_id, replay_of, league, origin, item_hash, item_text, rung0_hash, category, status, answer, answer_v, refusal, searches, fetches, rules_v, own_key FROM price_checks ORDER BY id',
      )
      .all();
    const applied = after
      .prepare("SELECT file FROM schema_migrations WHERE module = 'price' ORDER BY file")
      .all();
    after.close();

    const columns = [
      'id',
      'ts',
      'kind',
      'run_id',
      'replay_of',
      'league',
      'origin',
      'item_hash',
      'item_text',
      'rung0_hash',
      'category',
      'status',
      'answer',
      'answer_v',
      'refusal',
      'searches',
      'fetches',
    ];
    expect(rows).toEqual(
      M1_ROWS.map((row) => ({
        ...Object.fromEntries(columns.map((name, i) => [name, row[i]])),
        rules_v: null,
        own_key: null,
      })),
    );
    expect(applied).toEqual([{ file: FIRST }, { file: '0002-price-checks-cache-key.sql' }]);

    const sha = createHash('sha256')
      .update(readFileSync(join(PRICE_DIR, FIRST), 'utf8').replaceAll('\r\n', '\n'))
      .digest('hex');
    expect(
      readLock(join(root, 'migrations.lock.json'))[
        `apps/daemon/src/modules/price/migrations/${FIRST}`
      ],
    ).toBe(sha);
  });
});
