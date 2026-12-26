// @layer module. S9 R5 / AC9: integrity_check on a copy, Ok when clean, at most 20 lines when a page is zeroed.
// eslint-disable-next-line no-restricted-imports -- AC9 builds a temp copy and overwrites one of its pages (S9 constraints)
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { checkIntegrity } from './integrity.ts';
import { snapshotStateFile } from './snapshot.ts';

const PAGE_SIZE = 4096;
const ROWS = 2000;
const MAX_LINES = 20;

// A rollback-journal copy with a table and an index over several pages.
const cleanCopy = async (dir: string): Promise<string> => {
  const source = join(dir, 'state.db');
  const db = new Database(source);
  db.pragma(`page_size = ${String(PAGE_SIZE)}`);
  db.exec('CREATE TABLE rows_t (id INTEGER PRIMARY KEY, v TEXT NOT NULL) STRICT');
  db.exec('CREATE INDEX rows_t_v ON rows_t (v)');
  const insert = db.prepare('INSERT INTO rows_t (v) VALUES (?)');
  db.transaction(() => {
    for (let i = 0; i < ROWS; i += 1) {
      insert.run(`value-${String(i).padStart(6, '0')}`);
    }
  })();
  db.close();
  const dest = join(dir, 'copy.db');
  const result = await snapshotStateFile({ source, dest, signal: new AbortController().signal });
  expect(result.ok).toBe(true);
  return dest;
};

// sqlite.org fileformat: a b-tree page opens with its type byte, 0x0a is an index leaf. Page 1 is the schema's.
const TABLE_LEAF = 0x0d;
const firstTableLeaf = (bytes: Buffer): number => {
  for (let page = 2; page * PAGE_SIZE <= bytes.length; page += 1) {
    if (bytes[(page - 1) * PAGE_SIZE] === TABLE_LEAF) {
      return page;
    }
  }
  throw new Error('no table leaf page');
};

const zeroPage = (file: string, page: number): void => {
  const fd = openSync(file, 'r+');
  try {
    writeSync(fd, Buffer.alloc(PAGE_SIZE), 0, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  } finally {
    closeSync(fd);
  }
};

// Rewrites `value-` to `value_` in one table leaf: the b-tree stays whole, its rows no longer match the index.
const skewTableLeaf = (file: string): void => {
  const bytes = readFileSync(file);
  const page = firstTableLeaf(bytes);
  const body = bytes.subarray((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  for (let at = body.indexOf('value-'); at >= 0; at = body.indexOf('value-', at + 1)) {
    body[at + 'value'.length] = '_'.charCodeAt(0);
  }
  writeFileSync(file, bytes);
};

describe('integrity check', () => {
  const made: string[] = [];
  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-integrity-'));
    made.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // On this SQLite build a zeroed b-tree page makes the PRAGMA throw SQLITE_CORRUPT: one line, the message.
  it('a copy with one page overwritten by zero bytes answers Err with at most 20 lines and a clean copy answers Ok', async () => {
    const copy = await cleanCopy(tempDir());
    expect(await checkIntegrity(copy)).toEqual({ ok: true, value: true });

    zeroPage(copy, 3);
    const broken = await checkIntegrity(copy);
    expect(broken.ok).toBe(false);
    const lines = broken.ok ? [] : broken.error.lines;
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(MAX_LINES);
    expect(lines).not.toContain('ok');
  });

  it("a copy whose rows disagree with their index answers only the first 20 of SQLite's lines", async () => {
    const copy = await cleanCopy(tempDir());
    skewTableLeaf(copy);
    const broken = await checkIntegrity(copy);
    const lines = broken.ok ? [] : broken.error.lines;
    expect(lines).toHaveLength(MAX_LINES);
    expect(lines[0]).toBe('row 1 missing from index rows_t_v');
  });
});
