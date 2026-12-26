// The migrated-buffer helper (S5 R26): one serialized buffer per vitest worker, a fresh database per call.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- the helper hashes the handed migration files to key its buffer (S5 R26)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import type { StoreLogger } from '../src/deps.ts';
import { applyMigrations, type MigrationFolder } from '../src/migrations.ts';

const folderOf = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

/** The three M1 migration folders as absolute paths, in apply order: store, price, trade. */
export const M1_FOLDERS: readonly MigrationFolder[] = [
  { module: 'store', dir: folderOf('../migrations') },
  { module: 'price', dir: folderOf('../../../apps/daemon/src/modules/price/migrations') },
  { module: 'trade', dir: folderOf('../../../apps/daemon/src/modules/trade/migrations') },
] as const;

const silentLogger: StoreLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const;

// One buffer per migration set for the life of the vitest worker (S5 R26): the clone source every call reuses.
// eslint-disable-next-line no-restricted-syntax -- the per-worker buffer cache R26 asks for, see the line above
const buffers = new Map<string, Buffer>();

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

// The sha256 over every handed file's module, name and bytes, in handed order (folders in order, files by name).
const keyOf = (folders: readonly MigrationFolder[]): string => {
  const hash = createHash('sha256');
  for (const folder of folders) {
    const names = readdirSync(folder.dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
      .map((entry) => entry.name)
      .sort(byCodeUnit);
    hash.update(`${folder.module}\0`);
    for (const name of names) {
      hash.update(`${name}\0`);
      hash.update(readFileSync(join(folder.dir, name)));
      hash.update('\0');
    }
  }
  return hash.digest('hex');
};

const buildBuffer = (folders: readonly MigrationFolder[]): Buffer => {
  const db = new Database(':memory:');
  try {
    const applied = applyMigrations(db, folders, { nowMs: () => 0, logger: silentLogger });
    if (!applied.ok) {
      throw new Error(`migratedMemoryDb: ${applied.error.code}: ${applied.error.detail}`);
    }
    return db.serialize();
  } finally {
    db.close();
  }
};

/** Test-only (AC49): the sha256 of the worker's cached buffer for `folders`, null before the first clone. */
export const migratedBufferSha256 = (folders: readonly MigrationFolder[]): string | null => {
  const buffer = buffers.get(keyOf(folders));
  return buffer === undefined ? null : createHash('sha256').update(buffer).digest('hex');
};

/** A fresh in-memory database holding the handed folders' migrations, cloned from this worker's cached buffer. */
export const migratedMemoryDb = (folders: readonly MigrationFolder[]): Database.Database => {
  const key = keyOf(folders);
  let buffer = buffers.get(key);
  if (buffer === undefined) {
    buffer = buildBuffer(folders);
    buffers.set(key, buffer);
  }
  // A copy: the cached buffer is never handed out, so no database can write it.
  return new Database(Buffer.from(buffer));
};
