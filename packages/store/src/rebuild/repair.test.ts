// @layer unit. S9 R27, R28, AC35: repair over MemoryArchive, a memory database, a fake submit and the fake monotonic clock.
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreLogger } from '../deps.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { WriteResult } from '../writer/writer.ts';
import type { Deriver, DerivedRow } from './deriver.ts';
import { repairFromArchive, type RebuildDeps, type RepairReport } from './repair.ts';

const STREAM = 'test-stream';
const DAY_27 = `${STREAM}/2026-10-27.jsonl`;
const REJECTED_27 = 'store-rejected/2026-10-27.jsonl';
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const LineSchema = z.looseObject({ n: z.number().int().nonnegative() });

/** A line `{ v: 1, n }` derives n rows. */
const TEST_DERIVER: Deriver<DerivedRow> = {
  table: 'derived_items',
  streams: [STREAM],
  lineIndexColumn: 'line_index',
  lookup: [],
  derive: (record, ref) => {
    const parsed = LineSchema.safeParse(record);
    return parsed.success
      ? Array.from({ length: parsed.data.n }, (_, i) => ({
          line_index: i,
          archive_file: ref.file,
          archive_offset: ref.offset,
        }))
      : [];
  },
} as const;

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

type Harness = {
  readonly fs: MemoryArchive;
  readonly mono: FakeMonoClock;
  readonly db: Database.Database;
  readonly submitted: SqlOp[];
};

const harness = (): Harness => {
  const mono = new FakeMonoClock();
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE derived_items (
    id INTEGER PRIMARY KEY,
    line_index INTEGER NOT NULL,
    archive_file TEXT NOT NULL,
    archive_offset INTEGER NOT NULL
  ) STRICT`);
  return { fs: new MemoryArchive(mono), mono, db, submitted: [] };
};

const ok = (): WriteResult => ({ ok: true, value: undefined });

/** A fake submit running the op in a transaction, or answering `answer(op)` when that is not null. */
const fakeSubmit =
  (h: Harness, answer: (n: number) => WriteResult | null = () => null) =>
  async (op: SqlOp): Promise<WriteResult> => {
    h.submitted.push(op);
    const given = answer(h.submitted.length);
    if (given !== null) {
      return Promise.resolve(given);
    }
    h.db.transaction(() => {
      op.run(h.db);
    })();
    return Promise.resolve(ok());
  };

const appendLines = async (
  h: Harness,
  file: string,
  texts: readonly string[],
): Promise<number[]> => {
  const offsets: number[] = [];
  let size = 0;
  for (const text of texts) {
    offsets.push(size);
    const bytes = utf8(`${text}\n`);
    await h.fs.append(file, bytes);
    size += bytes.length;
  }
  return offsets;
};

type RepairRun = {
  readonly fs?: ArchiveFs;
  readonly submit?: RebuildDeps['writer']['submit'];
  readonly logger?: StoreLogger;
};

/** Runs repair to its report, firing the 100 ms pauses on the fake clock. */
const repair = async (h: Harness, run: RepairRun = {}): Promise<RepairReport> => {
  const deps: RebuildDeps = {
    writer: { submit: run.submit ?? fakeSubmit(h) },
    archiveFs: run.fs ?? h.fs,
    readDb: h.db,
    clocks: fakeStoreClocks(new FakeWallClock(0), h.mono),
    logger: run.logger ?? silent,
    yieldMacrotask: async () => {
      await Promise.resolve();
    },
    stopped: () => false,
    derivers: [TEST_DERIVER],
  };
  const box: { report: RepairReport | null } = { report: null };
  const done = repairFromArchive(deps, null).then((report) => {
    box.report = report;
  });
  for (let i = 0; i < 1000 && box.report === null; i += 1) {
    await flush(50);
    h.mono.advance(100);
  }
  await done;
  if (box.report === null) {
    throw new Error('repair did not finish');
  }
  return box.report;
};

const rowCount = (h: Harness): unknown =>
  h.db.prepare('SELECT COUNT(*) FROM derived_items').pluck().get();

const rejectedLine = (file: string, offset: number, rows: number): string =>
  JSON.stringify({
    v: 1,
    ts: 1,
    op: 'derived_items',
    error: { code: 'store.write', message: 'refused' },
    row: {
      table: 'derived_items',
      archive_file: file,
      archive_offset: offset,
      archive_length: 9,
      rows,
    },
  });

describe('repair', () => {
  it('a line with a store-rejected line is not inserted again', async () => {
    const h = harness();
    const offsets = await appendLines(h, DAY_27, ['{"v":1,"n":3}', '{"v":1,"n":2}']);
    await appendLines(h, REJECTED_27, [rejectedLine(DAY_27, offsets[1] ?? -1, 2)]);

    expect(await repair(h)).toEqual({
      files: [{ file: DAY_27, inserted: 3 }],
      refused: [],
      incomplete: null,
    });
    expect(h.submitted).toHaveLength(1);
    expect(h.submitted[0]?.row).toMatchObject({ archive_offset: 0, rows: 3 });
    expect(rowCount(h)).toBe(3);

    const second = await repair(h);
    expect(second.files).toEqual([{ file: DAY_27, inserted: 0 }]);
    expect(rowCount(h)).toBe(3);
  });

  it('an unreadable store-rejected file runs no op and reports the run incomplete naming its code and file', async () => {
    const h = harness();
    await appendLines(h, DAY_27, ['{"v":1,"n":3}']);
    await appendLines(h, REJECTED_27, [rejectedLine(DAY_27, 99, 1)]);
    const failing: ArchiveFs = {
      stat: h.fs.stat,
      append: h.fs.append,
      fsync: h.fs.fsync,
      list: h.fs.list,
      freeBytes: h.fs.freeBytes,
      close: h.fs.close,
      readRange: async (file, offset, length) =>
        file.startsWith('store-rejected/')
          ? Promise.reject(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }))
          : h.fs.readRange(file, offset, length),
    };

    expect(await repair(h, { fs: failing })).toEqual({
      files: [],
      refused: [],
      incomplete: {
        reason: 'store-rejected unreadable: store.read',
        file: REJECTED_27,
        offset: null,
      },
    });
    expect(h.submitted).toHaveLength(0);
    expect(rowCount(h)).toBe(0);
  });

  it('a refused op goes in refused with its file and offset, the other ops commit and the run completes', async () => {
    const h = harness();
    const offsets = await appendLines(h, DAY_27, [
      '{"v":1,"n":1}',
      '{"v":1,"n":2}',
      '{"v":1,"n":4}',
    ]);
    const refusal: WriteResult = { ok: false, error: { code: 'store.write', detail: 'refused' } };

    const report = await repair(h, { submit: fakeSubmit(h, (n) => (n === 2 ? refusal : null)) });
    expect(report).toEqual({
      files: [{ file: DAY_27, inserted: 5 }],
      refused: [{ file: DAY_27, offset: offsets[1], error: refusal.error }],
      incomplete: null,
    });
    expect(rowCount(h)).toBe(5);
  });

  it('a store.corrupt answer stops the run at once as incomplete naming the cause in one log line, no further op is queued and the next day file is not read', async () => {
    const h = harness();
    const offsets = await appendLines(h, DAY_27, [
      '{"v":1,"n":1}',
      '{"v":1,"n":2}',
      '{"v":1,"n":4}',
    ]);
    await appendLines(h, `${STREAM}/2026-10-28.jsonl`, ['{"v":1,"n":8}']);
    const corrupt: WriteResult = {
      ok: false,
      error: { code: 'store.corrupt', detail: 'quick_check failed' },
    };
    const warned: unknown[] = [];
    const logger: StoreLogger = {
      ...silent,
      warn: (fields, message) => {
        warned.push({ fields, message });
      },
    };

    const report = await repair(h, {
      submit: fakeSubmit(h, (n) => (n >= 2 ? corrupt : null)),
      logger,
    });
    expect(report).toEqual({
      files: [{ file: DAY_27, inserted: 1 }],
      refused: [],
      incomplete: {
        reason: 'store.corrupt quick_check failed',
        file: DAY_27,
        offset: offsets[1],
      },
    });
    expect(h.submitted).toHaveLength(2);
    expect(warned).toEqual([
      {
        fields: {
          reason: 'store.corrupt quick_check failed',
          file: DAY_27,
          offset: offsets[1],
          filesLeft: [DAY_27, `${STREAM}/2026-10-28.jsonl`],
        },
        message: 'rebuild.repair_incomplete',
      },
    ]);
  });
});
