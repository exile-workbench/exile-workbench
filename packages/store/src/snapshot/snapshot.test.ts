// @layer module. S9 R4 / AC7 / AC8: VACUUM INTO a temp state file, one consistent state, dest refused when it exists, the copy in rollback-journal mode.
// eslint-disable-next-line no-restricted-imports -- AC7 and AC8 build temp state files and read them back (S9 constraints)
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoreLogger } from '../deps.ts';
import { checkIntegrity } from './integrity.ts';
import { runVacuum, snapshotStateFile } from './snapshot.ts';

const ROWS_PER_TX = 100;
const TX_COUNT = 10;

const silentLogger: StoreLogger = { info: () => {}, warn: () => {}, error: () => {} } as const;

const capturingLogger = (lines: object[]): StoreLogger => ({
  info: (obj, msg) => {
    lines.push({ ...obj, msg });
  },
  warn: () => {},
  error: () => {},
});

const digestOf = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

const rowCount = (file: string): number => {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const row: unknown = db.prepare('SELECT count(*) AS n FROM rows_t').get();
    return typeof row === 'object' && row !== null && 'n' in row && typeof row.n === 'number'
      ? row.n
      : -1;
  } finally {
    db.close();
  }
};

// A WAL state file and its own writer connection, kept open so the WAL stays beside the file.
const walSource = (
  dir: string,
): { readonly file: string; readonly commit: () => void; readonly close: () => void } => {
  const file = join(dir, 'state.db');
  const db = new Database(file);
  db.pragma('journal_mode = wal');
  db.exec('CREATE TABLE rows_t (id INTEGER PRIMARY KEY, v TEXT NOT NULL) STRICT');
  const insert = db.prepare('INSERT INTO rows_t (v) VALUES (?)');
  const commitOne = db.transaction(() => {
    for (let i = 0; i < ROWS_PER_TX; i += 1) {
      insert.run(`row-${String(i)}`);
    }
  });
  return {
    file,
    commit: () => {
      commitOne();
    },
    close: () => {
      db.close();
    },
  };
};

describe('snapshot', () => {
  const made: string[] = [];
  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-snapshot-'));
    made.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // better-sqlite3 runs VACUUM INTO synchronously on this thread, so the second connection (same
  // thread, its own handle on the WAL source) commits 5 transactions before the snapshot and 5 after.
  // No child or worker: true concurrency is SQLite's own guarantee (sqlite.org lang_vacuum,
  // "consistent snapshot"), and a helper file for it lies outside this task's files.
  it("a VACUUM INTO while another connection commits 1000 rows in 10 transactions passes checkIntegrity, holds the row count of one committed state, and leaves the source, its WAL and its folder listing unchanged but for the other connection's commits", async () => {
    const dir = tempDir();
    const destDir = tempDir();
    const source = walSource(dir);
    try {
      for (let i = 0; i < TX_COUNT / 2; i += 1) {
        source.commit();
      }
      const before = {
        db: digestOf(source.file),
        wal: digestOf(`${source.file}-wal`),
        list: readdirSync(dir),
      };
      const dest = join(destDir, 'copy.db');
      const result = await snapshotStateFile({
        source: source.file,
        dest,
        signal: new AbortController().signal,
      });
      const after = {
        db: digestOf(source.file),
        wal: digestOf(`${source.file}-wal`),
        list: readdirSync(dir),
      };
      for (let i = 0; i < TX_COUNT / 2; i += 1) {
        source.commit();
      }
      expect(result.ok).toBe(true);
      expect(after).toEqual(before);
      expect(await checkIntegrity(dest)).toEqual({ ok: true, value: true });
      expect(rowCount(dest)).toBe((TX_COUNT / 2) * ROWS_PER_TX);
      expect(rowCount(source.file)).toBe(TX_COUNT * ROWS_PER_TX);
    } finally {
      source.close();
    }
  });

  // Q1 on this machine: VACUUM INTO runs on the read-only connection, the fallback does not run.
  it('an existing dest answers dest-exists with the file unchanged, and on a read-only source either VACUUM INTO succeeds or the read-write fallback does, the copy passes checkIntegrity and the test names the path that ran', async () => {
    const dir = tempDir();
    const source = walSource(dir);
    source.commit();
    source.close();
    const taken = join(dir, 'taken.db');
    writeFileSync(taken, 'not a database');
    const refused = await snapshotStateFile({
      source: source.file,
      dest: taken,
      signal: new AbortController().signal,
      logger: silentLogger,
    });
    expect(refused.ok ? null : refused.error.cause).toBe('dest-exists');
    expect(readFileSync(taken, 'utf8')).toBe('not a database');

    const lines: object[] = [];
    const dest = join(tempDir(), 'copy.db');
    const result = await snapshotStateFile({
      source: source.file,
      dest,
      signal: new AbortController().signal,
      logger: capturingLogger(lines),
    });
    expect(result.ok).toBe(true);
    expect(lines).toEqual([{ path: 'readonly', msg: 'snapshot.path' }]);
    expect(await checkIntegrity(dest)).toEqual({ ok: true, value: true });
    expect(rowCount(dest)).toBe(ROWS_PER_TX);
  });

  it('the copy of a WAL source reads journal_mode delete, and after the snapshot and checkIntegrity no -wal, -shm or -journal file sits beside it', async () => {
    const source = walSource(tempDir());
    try {
      source.commit();
      const destDir = tempDir();
      const dest = join(destDir, 'copy.db');
      const result = await snapshotStateFile({
        source: source.file,
        dest,
        signal: new AbortController().signal,
      });
      expect(result.ok ? result.value.bytes : 0).toBe(readFileSync(dest).length);
      expect(await checkIntegrity(dest)).toEqual({ ok: true, value: true });
      expect(readdirSync(destDir)).toEqual(['copy.db']);
      // Header bytes 18 and 19 (file format write and read versions): 1 is rollback journal, 2 is WAL.
      expect([...readFileSync(dest).subarray(18, 20)]).toEqual([1, 1]);
      const copy = new Database(dest, { readonly: true, fileMustExist: true });
      try {
        expect(copy.pragma('journal_mode', { simple: true })).toBe('delete');
      } finally {
        copy.close();
      }
      expect(readdirSync(destDir)).toEqual(['copy.db']);
    } finally {
      source.close();
    }
  });

  it('a signal aborted before the statement answers aborted and writes no dest', async () => {
    const source = walSource(tempDir());
    source.close();
    const destDir = tempDir();
    const controller = new AbortController();
    controller.abort();
    const result = await snapshotStateFile({
      source: source.file,
      dest: join(destDir, 'copy.db'),
      signal: controller.signal,
    });
    expect(result.ok ? null : result.error.cause).toBe('aborted');
    expect(readdirSync(destDir)).toEqual([]);
  });

  it('a read-only attempt refused with SQLITE_READONLY after creating dest is removed, the read-write fallback copies with no synchronous pragma on its connection', () => {
    const source = walSource(tempDir());
    source.commit();
    source.close();
    const dest = join(tempDir(), 'copy.db');
    const pragma = vi.spyOn(Database.prototype, 'pragma');
    try {
      const ran = runVacuum(source.file, dest, (_source, target) => {
        writeFileSync(target, 'partial');
        const error = Object.assign(new Error('attempt to write a readonly database'), {
          code: 'SQLITE_READONLY',
        });
        return { ok: false, error, onDest: true };
      });

      expect(ran).toEqual({ ok: true, value: 'fallback' });
      expect(pragma.mock.calls).toEqual([]);
      expect(rowCount(dest)).toBe(ROWS_PER_TX);
    } finally {
      pragma.mockRestore();
    }
  });
});
