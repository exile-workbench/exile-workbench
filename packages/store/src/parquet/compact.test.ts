// @layer module. S18 R9, R10, AC9-AC11: closed days compact into a Parquet line store beside the JSONL, paced, capped, checked before the rename.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- AC9-AC11 build a temp archive folder and read its files back (S18 constraints)
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createNodeArchiveFs } from '../archive/node-fs.ts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreClocks } from '../deps.ts';
import { openDuckDb, type GradingDb } from '../duckdb/open.ts';
import { readLinesPaced, type PacedLine } from '../rebuild/chunks.ts';
import { CAP_BYTES, compactArchive, parquetSourceBytes, sqlPath } from './compact.ts';

const NOW = Date.UTC(2026, 9, 5, 12);
const STREAM = 'export-pg/agent_price_items';

/** The paced reader's 100 ms pause fires at once: the pause is S9's, not under test here. */
const clocks = {
  nowMs: () => NOW,
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: (fn: () => void) => {
    fn();
    return () => undefined;
  },
} as const satisfies StoreClocks;

type Harness = {
  readonly root: string;
  readonly fs: ArchiveFs;
  readonly db: GradingDb;
  readonly write: (rel: string, text: string) => void;
  readonly compact: (over?: {
    readonly db?: GradingDb;
    readonly capBytes?: number;
  }) => ReturnType<typeof compactArchive>;
};

const withArchive = async (body: (h: Harness) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-compact-'));
  const root = join(dir, 'archive', 'poe2');
  mkdirSync(root, { recursive: true });
  const opened = await openDuckDb({ tempDir: join(dir, 'duck') });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const db = opened.value;
  const fs = createNodeArchiveFs(root);
  const write = (rel: string, text: string): void => {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const compact: Harness['compact'] = async (over) =>
    compactArchive({
      db: over?.db ?? db,
      archiveRoot: root,
      nowMs: NOW,
      capBytes: over?.capBytes ?? CAP_BYTES,
      fs,
      clocks,
      yieldMacrotask: async () => Promise.resolve(),
    });
  try {
    await body({ root, fs, db, write, compact });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
};

const line = (id: string): string => `{"v":1,"id":"${id}"}\n`;

const scan = async (fs: ArchiveFs, file: string): Promise<readonly PacedLine[]> => {
  const all: PacedLine[] = [];
  await readLinesPaced({
    fs,
    file,
    clocks,
    yieldMacrotask: async () => Promise.resolve(),
    stopped: () => false,
    onLines: (lines) => {
      all.push(...lines);
    },
  });
  return all;
};

const meta = async (db: GradingDb, file: string): Promise<Record<string, string>> => {
  const rows = await db.all<{ k: string; v: string }>(
    `SELECT decode(key) AS k, decode(value) AS v FROM parquet_kv_metadata(${sqlPath(file)})`,
  );
  return Object.fromEntries(rows.map((r) => [r.k, r.v]));
};

const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

describe('compactArchive', () => {
  it("a day of 5 lines, one fragment and a torn tail compacts to 5 rows equal to the scan's with ew.lines 5 and ew.skipped 2, no .parquet.tmp remains and the JSONL sha256 is unchanged", async () => {
    await withArchive(async ({ root, fs, db, write, compact }) => {
      const rel = `${STREAM}/2026-10-01.jsonl`;
      write(
        rel,
        line('a') + line('b') + '{"v":1,"bo\n' + line('c') + line('d') + line('e') + '{"v":1,"to',
      );
      write(`${STREAM}/2026-10-05.jsonl`, line('open'));
      const before = sha(join(root, rel));
      const counts = await compact();
      expect(counts).toEqual({
        compacted: 1,
        upToDate: 0,
        deferred: 0,
        failed: 0,
        skippedLines: 2,
      });
      const parquet = join(root, STREAM, '2026-10-01.parquet');
      const rows = await db.all<{ offset: number; length: number; line: string }>(
        `SELECT "offset", length, line FROM read_parquet(${sqlPath(parquet)}) ORDER BY "offset"`,
      );
      const scanned = await scan(fs, rel);
      expect(rows).toEqual(
        scanned.map((l) => ({ offset: l.ref.offset, length: l.ref.length, line: l.text })),
      );
      expect(rows).toHaveLength(5);
      expect(await meta(db, parquet)).toMatchObject({
        'ew.v': '1',
        'ew.source': '2026-10-01.jsonl',
        'ew.lines': '5',
        'ew.skipped': '2',
      });
      expect(existsSync(`${parquet}.tmp`)).toBe(false);
      expect(existsSync(join(root, STREAM, '2026-10-05.parquet'))).toBe(false);
      expect(sha(join(root, rel))).toBe(before);
    });
  });

  it('a day of more than 1 MiB of lines is read in more than one readLinesPaced chunk and appended in more than one appendRows batch', async () => {
    await withArchive(async ({ db, write, compact }) => {
      const pad = 'x'.repeat(100);
      write(
        'price/2026-10-01.jsonl',
        Array.from({ length: 12_000 }, (_, i) => `{"v":1,"id":"${String(i)}","p":"${pad}"}\n`).join(
          '',
        ),
      );
      let batches = 0;
      const counting: GradingDb = {
        ...db,
        appendRows: async (table, columns, rows) => {
          batches += 1;
          await db.appendRows(table, columns, rows);
        },
      };
      expect((await compact({ db: counting })).compacted).toBe(1);
      expect(batches).toBeGreaterThan(1);
    });
  });

  it('a Parquet whose ew.source_bytes differs is rebuilt, and a read-back count mismatch keeps the old Parquet and counts failed 1', async () => {
    await withArchive(async ({ root, db, write, compact }) => {
      const rel = 'price/2026-10-01.jsonl';
      write(rel, line('a'));
      expect((await compact()).compacted).toBe(1);
      const parquet = join(root, 'price', '2026-10-01.parquet');
      expect(await compact()).toMatchObject({ compacted: 0, upToDate: 1 });
      appendFileSync(join(root, rel), line('b'));
      expect(await compact()).toMatchObject({ compacted: 1, upToDate: 0 });
      expect(await meta(db, parquet)).toMatchObject({
        'ew.lines': '2',
        'ew.source_bytes': String(2 * line('a').length),
      });

      appendFileSync(join(root, rel), line('c'));
      const lying: GradingDb = {
        ...db,
        all: async <T>(
          sql: string,
          params?: Parameters<GradingDb['all']>[1],
        ): Promise<readonly T[]> => {
          const rows = await db.all<T>(sql, params);
          return sql.includes('count(*)') ? rows.map((r) => ({ ...r, n: 99 })) : rows;
        },
      };
      expect(await compact({ db: lying })).toMatchObject({ compacted: 0, failed: 1 });
      expect(await parquetSourceBytes(db, parquet)).toBe(2 * line('a').length);
      expect(existsSync(`${parquet}.tmp`)).toBe(false);
    });
  });

  it('three closed days of 150000000 bytes compact two and defer one, and the next run compacts the third with two upToDate', async () => {
    // Scaled by 10^5: days of 1,500 bytes under a cap of 2,684 bytes keep R10's proportions (two days fit, the third starts past the cap).
    await withArchive(async ({ write, compact }) => {
      const day =
        line('a') +
        `{"v":1,"id":"b","p":"${'x'.repeat(1_500 - 2 * line('a').length - 1)}"}` +
        '\n' +
        line('c');
      for (const d of ['2026-10-01', '2026-10-02', '2026-10-03']) {
        write(`price/${d}.jsonl`, day.slice(0, 1_500 - line('c').length) + line('c'));
      }
      const capBytes = Math.floor(CAP_BYTES / 100_000);
      expect(await compact({ capBytes })).toMatchObject({ compacted: 2, deferred: 1, upToDate: 0 });
      expect(await compact({ capBytes })).toMatchObject({ compacted: 1, deferred: 0, upToDate: 2 });
    });
  });

  it('a stale .parquet.tmp under the archive is removed before the first day', async () => {
    await withArchive(async ({ root, write, compact }) => {
      write('other/2026-09-01.parquet.tmp', 'half a file');
      write(`${STREAM}/2026-10-01.parquet.tmp`, 'half a file');
      expect(await compact()).toMatchObject({ compacted: 0, failed: 0 });
      expect(existsSync(join(root, 'other', '2026-09-01.parquet.tmp'))).toBe(false);
      expect(existsSync(join(root, STREAM, '2026-10-01.parquet.tmp'))).toBe(false);
    });
  });
});
