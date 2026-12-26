// @layer module. S18 R11, AC12: a stream's lines in day order from fresh Parquet days or the JSONL, each with its JSONL pointer, in bounded batches.
// eslint-disable-next-line no-restricted-imports -- AC12 builds a temp archive folder with Parquet days beside the JSONL (S18 constraints)
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createNodeArchiveFs } from '../archive/node-fs.ts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreClocks } from '../deps.ts';
import { openDuckDb, type GradingDb } from '../duckdb/open.ts';
import { CAP_BYTES, compactArchive } from './compact.ts';
import { streamLines, type StreamLine } from './lines.ts';

const NOW = Date.UTC(2026, 9, 5, 12);
const STREAM = 'export-pg/agent_price_items';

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
};

const withArchive = async (body: (h: Harness) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-lines-'));
  const root = join(dir, 'archive', 'poe2');
  mkdirSync(join(root, STREAM), { recursive: true });
  const opened = await openDuckDb({ tempDir: join(dir, 'duck') });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const write = (rel: string, text: string): void => {
    writeFileSync(join(root, rel), text);
  };
  try {
    await body({ root, fs: createNodeArchiveFs(root), db: opened.value, write });
  } finally {
    opened.value.close();
    rmSync(dir, { recursive: true, force: true });
  }
};

const compact = async (h: Harness): Promise<void> => {
  await compactArchive({
    db: h.db,
    archiveRoot: h.root,
    nowMs: NOW,
    capBytes: CAP_BYTES,
    fs: h.fs,
    clocks,
    yieldMacrotask: async () => Promise.resolve(),
  });
};

const read = async (
  h: Harness,
  db: GradingDb = h.db,
): Promise<{ readonly stale: number; readonly batches: readonly (readonly StreamLine[])[] }> => {
  const batches: StreamLine[][] = [];
  const { stale } = await streamLines({
    db,
    archiveRoot: h.root,
    stream: STREAM,
    fs: h.fs,
    clocks,
    yieldMacrotask: async () => Promise.resolve(),
    onLines: (lines) => {
      batches.push([...lines]);
    },
  });
  return { stale, batches };
};

const line = (id: string): string => `{"v":1,"id":"${id}"}\n`;

describe('streamLines', () => {
  it('a fresh Parquet day, a stale Parquet day and an open day yield every line once in day order with its JSONL file and offset, and stale counts 1', async () => {
    await withArchive(async (h) => {
      h.write(`${STREAM}/2026-10-01.jsonl`, line('a') + line('b'));
      h.write(`${STREAM}/2026-10-02.jsonl`, line('c'));
      h.write(`${STREAM}/2026-10-05.jsonl`, line('e'));
      await compact(h);
      appendFileSync(join(h.root, STREAM, '2026-10-02.jsonl'), line('d'));
      const parquetReads: string[] = [];
      const spying: GradingDb = {
        ...h.db,
        all: async <T>(
          sql: string,
          params?: Parameters<GradingDb['all']>[1],
        ): Promise<readonly T[]> => {
          if (sql.includes('ORDER BY "offset"')) {
            parquetReads.push(sql);
          }
          return h.db.all<T>(sql, params);
        },
      };
      const { stale, batches } = await read(h, spying);
      const n = line('a').length;
      expect(batches.flat()).toEqual([
        { file: `${STREAM}/2026-10-01.jsonl`, offset: 0, text: line('a').trimEnd() },
        { file: `${STREAM}/2026-10-01.jsonl`, offset: n, text: line('b').trimEnd() },
        { file: `${STREAM}/2026-10-02.jsonl`, offset: 0, text: line('c').trimEnd() },
        { file: `${STREAM}/2026-10-02.jsonl`, offset: n, text: line('d').trimEnd() },
        { file: `${STREAM}/2026-10-05.jsonl`, offset: 0, text: line('e').trimEnd() },
      ]);
      expect(stale).toBe(1);
      expect(parquetReads.length).toBeGreaterThan(0);
      expect(parquetReads.every((sql) => sql.includes('2026-10-01.parquet'))).toBe(true);
    });
  });

  it('an unreadable Parquet reads the JSONL and counts stale, and a day of more than 1 MiB reaches onLines in more than one batch', async () => {
    await withArchive(async (h) => {
      const pad = 'x'.repeat(100);
      const big = Array.from(
        { length: 12_000 },
        (_, i) => `{"v":1,"id":"${String(i)}","p":"${pad}"}\n`,
      ).join('');
      h.write(`${STREAM}/2026-10-01.jsonl`, big);
      h.write(`${STREAM}/2026-10-02.jsonl`, line('a'));
      await compact(h);
      h.write(`${STREAM}/2026-10-02.parquet`, 'not a parquet file');
      const { stale, batches } = await read(h);
      expect(stale).toBe(1);
      expect(batches.flat()).toHaveLength(12_001);
      expect(batches.flat().at(-1)).toEqual({
        file: `${STREAM}/2026-10-02.jsonl`,
        offset: 0,
        text: line('a').trimEnd(),
      });
      expect(
        batches.filter((b) => b[0]?.file === `${STREAM}/2026-10-01.jsonl`).length,
      ).toBeGreaterThan(1);
    });
  });
});
