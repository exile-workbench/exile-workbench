// @layer unit. S9 R28, R29, AC52: the tail repair over MemoryArchive, a memory database, a fake submit and the fake monotonic clock.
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
import type { RebuildDeps, RepairReport } from './repair.ts';
import { runTailRepair } from './tail.ts';

const STREAM = 'test-stream';
const DAY_26 = `${STREAM}/2026-10-26.jsonl`;
const DAY_27 = `${STREAM}/2026-10-27.jsonl`;
const DAY_28 = `${STREAM}/2026-10-28.jsonl`;
const SUBMIT_MS = 50;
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

type Log = { readonly level: string; readonly msg: string; readonly obj: object };

type Submit = {
  readonly startMs: number;
  answeredMs: number | null;
  readonly offset: unknown;
};

type Harness = {
  readonly fs: MemoryArchive;
  readonly mono: FakeMonoClock;
  readonly db: Database.Database;
  readonly logs: Log[];
  readonly submits: Submit[];
  readonly reads: string[];
  readonly flags: { stopped: boolean };
  /** 'start' and 'end' of each submit in order: alternating = never two in flight. */
  readonly events: string[];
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
  return {
    fs: new MemoryArchive(mono),
    mono,
    db,
    logs: [],
    submits: [],
    reads: [],
    flags: { stopped: false },
    events: [],
  };
};

const logger = (h: Harness): StoreLogger => ({
  info: (obj, msg) => h.logs.push({ level: 'info', msg, obj }),
  warn: (obj, msg) => h.logs.push({ level: 'warn', msg, obj }),
  error: (obj, msg) => h.logs.push({ level: 'error', msg, obj }),
});

const ok = (): WriteResult => ({ ok: true, value: undefined });
const full = (): WriteResult => ({
  ok: false,
  error: { code: 'store.queue_full', detail: 'queue holds 2000 ops' },
});

type SubmitPlan = {
  /** The answer of the n-th submit (from 1), null runs the op. */
  readonly answer?: (n: number) => WriteResult | null;
  /** Runs inside the n-th submit, as `close()` beginning while the op is queued. */
  readonly during?: (n: number) => void;
};

/** A submit answering after 50 ms of fake monotonic time, each start, answer and overlap recorded. */
const fakeSubmit =
  (h: Harness, plan: SubmitPlan = {}) =>
  async (op: SqlOp): Promise<WriteResult> => {
    const record: Submit = {
      startMs: h.mono.monoMs(),
      answeredMs: null,
      offset: op.row['archive_offset'],
    };
    h.submits.push(record);
    const n = h.submits.length;
    h.events.push('start');
    plan.during?.(n);
    return new Promise<WriteResult>((resolve) => {
      h.mono.setTimeout(() => {
        h.events.push('end');
        record.answeredMs = h.mono.monoMs();
        const given = plan.answer?.(n) ?? null;
        if (given === null) {
          h.db.transaction(() => {
            op.run(h.db);
          })();
        }
        resolve(given ?? ok());
      }, SUBMIT_MS);
    });
  };

/** The archive with the file of every readRange call recorded. */
const recording = (h: Harness): ArchiveFs => ({
  stat: h.fs.stat,
  append: h.fs.append,
  fsync: h.fs.fsync,
  list: h.fs.list,
  freeBytes: h.fs.freeBytes,
  close: h.fs.close,
  readRange: async (file, offset, length) => {
    h.reads.push(file);
    return h.fs.readRange(file, offset, length);
  },
});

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

/** Runs the tail repair to its report, moving the fake clock 50 ms at a time. */
const tail = async (h: Harness, plan: SubmitPlan = {}): Promise<RepairReport> => {
  const deps: RebuildDeps = {
    writer: { submit: fakeSubmit(h, plan) },
    archiveFs: recording(h),
    readDb: h.db,
    clocks: fakeStoreClocks(new FakeWallClock(0), h.mono),
    logger: logger(h),
    yieldMacrotask: async () => {
      await Promise.resolve();
    },
    stopped: () => h.flags.stopped,
    derivers: [TEST_DERIVER],
  };
  const box: { report: RepairReport | null } = { report: null };
  const done = runTailRepair(deps).then((report) => {
    box.report = report;
  });
  for (let i = 0; i < 10_000 && box.report === null; i += 1) {
    await flush(50);
    h.mono.advance(SUBMIT_MS);
  }
  await done;
  if (box.report === null) {
    throw new Error('tail repair did not finish');
  }
  return box.report;
};

const threeDays = async (h: Harness): Promise<void> => {
  await appendLines(h, DAY_26, ['{"v":1,"n":1}']);
  await appendLines(h, DAY_27, ['{"v":1,"n":2}']);
  await appendLines(h, DAY_28, ['{"v":1,"n":3}', '{"v":1,"n":1}']);
};

const fileLogs = (h: Harness): object[] =>
  h.logs.filter((log) => log.msg === 'rebuild.tail_repair_file').map((log) => log.obj);

describe('tail repair', () => {
  it("it starts at the day file of the table's newest row by id, reads every file of an empty table, and logs rows inserted per file", async () => {
    const h = harness();
    await threeDays(h);
    const insert = h.db.prepare(
      'INSERT INTO derived_items (id, line_index, archive_file, archive_offset) VALUES (?, ?, ?, ?)',
    );
    // The newest row by id names day 27, an older id names day 28: id decides, not the file name.
    insert.run(1, 0, DAY_28, 0);
    insert.run(2, 0, DAY_27, 0);

    const report = await tail(h);
    expect(report).toEqual({
      files: [
        { file: DAY_27, inserted: 1 },
        { file: DAY_28, inserted: 3 },
      ],
      refused: [],
      incomplete: null,
    });
    expect(new Set(h.reads)).toEqual(new Set([DAY_27, DAY_28]));
    expect(fileLogs(h)).toEqual([
      { file: DAY_27, inserted: 1 },
      { file: DAY_28, inserted: 3 },
    ]);

    const empty = harness();
    await threeDays(empty);
    const all = await tail(empty);
    expect(all.files).toEqual([
      { file: DAY_26, inserted: 1 },
      { file: DAY_27, inserted: 2 },
      { file: DAY_28, inserted: 4 },
    ]);
    expect(new Set(empty.reads)).toEqual(new Set([DAY_26, DAY_27, DAY_28]));
    expect(fileLogs(empty)).toHaveLength(3);
  });

  it('when close begins with 2 day files left it reads no further chunk and queues no further op', async () => {
    const h = harness();
    await appendLines(h, DAY_26, ['{"v":1,"n":1}', '{"v":1,"n":2}']);
    await appendLines(h, DAY_27, ['{"v":1,"n":2}']);
    await appendLines(h, DAY_28, ['{"v":1,"n":3}']);

    const report = await tail(h, {
      during: () => {
        h.flags.stopped = true;
      },
    });
    expect(h.submits).toHaveLength(1);
    expect(h.reads).toEqual([DAY_26]);
    expect(report.files).toEqual([{ file: DAY_26, inserted: 1 }]);
    expect(report.incomplete).toEqual({ reason: 'stopped', file: DAY_26, offset: 14 });
    expect(h.mono.pending()).toBe(0);
  });

  it('each op is awaited before the next line, a store.queue_full answer is retried after 1000, 2000 and 4000 ms of fake monotonic time up to 30000 ms and 10 tries, and past the bound the run stops logged with the files left', async () => {
    const h = harness();
    await appendLines(h, DAY_27, ['{"v":1,"n":2}', '{"v":1,"n":1}']);
    const report = await tail(h, { answer: (n) => (n <= 3 ? full() : null) });
    const waits = (rows: readonly Submit[]): number[] =>
      rows.slice(1).map((s, i) => s.startMs - (rows[i]?.answeredMs ?? Number.NaN));
    expect(waits(h.submits)).toEqual([1000, 2000, 4000, 0]);
    expect(h.submits.map((s) => s.offset)).toEqual([0, 0, 0, 0, 14]);
    expect(h.events).toEqual(h.submits.flatMap(() => ['start', 'end']));
    expect(report).toEqual({
      files: [{ file: DAY_27, inserted: 3 }],
      refused: [],
      incomplete: null,
    });

    const bound = harness();
    await appendLines(bound, DAY_27, ['{"v":1,"n":2}', '{"v":1,"n":1}']);
    await appendLines(bound, DAY_28, ['{"v":1,"n":1}']);
    const stopped = await tail(bound, { answer: () => full() });
    expect(waits(bound.submits)).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000, 30_000,
    ]);
    expect(bound.submits.map((s) => s.offset)).toEqual(Array.from({ length: 10 }, () => 0));
    expect(stopped.incomplete).toEqual({
      reason: 'store.queue_full after 10 tries: queue holds 2000 ops',
      file: DAY_27,
      offset: 0,
    });
    expect(bound.reads).toEqual([DAY_27]);
    expect(bound.logs.filter((log) => log.level === 'warn')).toEqual([
      {
        level: 'warn',
        msg: 'rebuild.repair_incomplete',
        obj: { ...stopped.incomplete, filesLeft: [DAY_27, DAY_28] },
      },
    ]);
  });
});
