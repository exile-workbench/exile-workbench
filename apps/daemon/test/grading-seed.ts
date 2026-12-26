// Test-only seeding for the grading worker's tests (S18 Tasks 14, 15): a fully migrated state-poe2.db on disk, rows put through the store's own better-sqlite3, and archive lines.
// eslint-disable-next-line no-restricted-imports -- the grading tests build a temp data folder: a state file and archive day files (S18 constraints)
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migratedStateFile } from '@exile-workbench/store/testing';

// The daemon declares no SQLite dependency: the rows go in through the store's own better-sqlite3.
type Statement = { readonly run: (...params: readonly unknown[]) => unknown };
type Db = { readonly prepare: (sql: string) => Statement; readonly close: () => unknown };
type DbCtor = new (path: string) => Db;
const isDbCtor = (value: unknown): value is DbCtor => typeof value === 'function';

const openDb = (path: string): Db => {
  const loaded: unknown = createRequire(
    fileURLToPath(new URL('../../../packages/store/package.json', import.meta.url)),
  )('better-sqlite3');
  if (!isDbCtor(loaded)) {
    throw new Error('better-sqlite3 did not load as a constructor');
  }
  return new loaded(path);
};

export type Row = Readonly<Record<string, string | number | null>>;

/** Writes `<dataDir>/state-poe2.db` migrated by every module's folders and inserts `rows` per table. */
export const seedState = (
  dataDir: string,
  rows: Readonly<Record<string, readonly Row[]>>,
): string => {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, 'state-poe2.db');
  writeFileSync(path, migratedStateFile());
  const db = openDb(path);
  try {
    for (const [table, list] of Object.entries(rows)) {
      for (const row of list) {
        const cols = Object.keys(row);
        db.prepare(
          `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        ).run(...cols.map((c) => row[c] ?? null));
      }
    }
  } finally {
    db.close();
  }
  return path;
};

/** Runs one statement on the state file (a test's DROP TABLE). */
export const execState = (path: string, sql: string): void => {
  const db = openDb(path);
  try {
    db.prepare(sql).run();
  } finally {
    db.close();
  }
};

/** Writes archive lines under `<dataDir>/archive/poe2/<rel>`. */
export const writeArchive = (dataDir: string, rel: string, lines: readonly string[]): void => {
  const path = join(dataDir, 'archive', 'poe2', rel);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, lines.map((l) => `${l}\n`).join(''));
};

/** A price_checks row of S5's columns with a PriceRun-shaped answer holding a band, rates and a mod vector. */
export const checkRow = (over: {
  readonly ts: number;
  readonly league?: string;
  readonly kind?: string;
  readonly status?: string | null;
  readonly answerV?: number | null;
  readonly rulesV?: number | null;
  readonly low?: number | null;
  readonly divine?: number;
  readonly hash?: string;
  readonly text?: string;
  readonly vector?: readonly {
    readonly id: string | null;
    readonly text: string;
    readonly min: number | null;
  }[];
}): Row => ({
  ts: over.ts,
  kind: over.kind ?? 'run',
  origin: 'panel',
  item_hash: over.hash ?? `h${String(over.ts)}`,
  item_text:
    over.text ?? 'Item Class: Rings\nRarity: Rare\nDoom Loop\nRuby Ring\n--------\nItem Level: 80',
  category: 'Rings',
  status: over.status === undefined ? 'ok' : over.status,
  answer_v: over.answerV === undefined ? 1 : over.answerV,
  rules_v: over.rulesV === undefined ? 1 : over.rulesV,
  answer: JSON.stringify({
    band: over.low === null ? null : { low: over.low ?? 40, high: 80 },
    rates: { divine: over.divine ?? 150, exalted: 2 },
    modVector: over.vector ?? [{ id: 'explicit.a', text: '+# to Life', min: 30 }],
  }),
  league: over.league ?? 'Dawn',
  searches: 1,
  fetches: 1,
});
