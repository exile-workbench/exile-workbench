// @layer module. S18 R4, AC4: the grading DuckDB opens capped, with no extension installed, and writes and reads Parquet with what the binding ships.
// eslint-disable-next-line no-restricted-imports -- AC4 writes a Parquet file into its own temp folder (S18 constraints)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDuckDb, type GradingDb } from './open.ts';

/** Runs `body` on a fresh instance whose temp folder is `<dir>/duck`, then closes it and removes `dir`. */
const withDb = async (body: (db: GradingDb, dir: string) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-duckdb-'));
  const result = await openDuckDb({ tempDir: join(dir, 'duck') });
  if (!result.ok) {
    throw new Error(result.error.detail);
  }
  try {
    await body(result.value, dir);
  } finally {
    result.value.close();
    rmSync(dir, { recursive: true, force: true });
  }
};

const setting = async (db: GradingDb, name: string): Promise<string> => {
  const rows = await db.all<{ value: string }>(
    'SELECT value FROM duckdb_settings() WHERE name = $1',
    [name],
  );
  return rows[0]?.value ?? '';
};

describe('openDuckDb', () => {
  it('duckdb_settings reads threads 2, memory_limit 1 GB, autoinstall and autoload of known extensions false, and a COPY to Parquet and a read_parquet succeed with no INSTALL sent', async () => {
    await withDb(async (db, dir) => {
      expect(await setting(db, 'threads')).toBe('2');
      // 1GB is 10^9 bytes, which DuckDB prints in binary units.
      expect(await setting(db, 'memory_limit')).toBe('953.6 MiB');
      expect(await setting(db, 'autoinstall_known_extensions')).toBe('false');
      expect(await setting(db, 'autoload_known_extensions')).toBe('false');
      expect(await setting(db, 'allow_community_extensions')).toBe('false');
      await db.run('CREATE TABLE t ("offset" BIGINT, length INTEGER, line VARCHAR)');
      await db.appendRows(
        't',
        ['offset', 'length', 'line'],
        [
          [0, 3, 'abc'],
          [4, 2, 'de'],
        ],
      );
      const file = join(dir, 'x.parquet').replaceAll('\\', '/');
      await db.run(`COPY t TO '${file}' (FORMAT parquet, COMPRESSION zstd)`);
      const read = await db.all<{ n: number; total: number }>(
        'SELECT count(*) AS n, sum("offset") AS total FROM read_parquet($1)',
        [file],
      );
      expect(read).toEqual([{ n: 2, total: 4 }]);
    });
  });

  it('after a session duckdb_extensions lists no loaded httpfs or sqlite_scanner, and temp_directory is the folder given', async () => {
    await withDb(async (db, dir) => {
      await db.run('CREATE TABLE t (i INTEGER)');
      await db.appendRows('t', ['i'], [[1]]);
      const loaded = await db.all<{ name: string }>(
        'SELECT extension_name AS name FROM duckdb_extensions() WHERE loaded ORDER BY 1',
      );
      const names = loaded.map((row) => row.name);
      expect(names).not.toContain('httpfs');
      expect(names).not.toContain('sqlite_scanner');
      expect(names).toContain('parquet');
      expect(await setting(db, 'temp_directory')).toBe(join(dir, 'duck'));
    });
  });
});
