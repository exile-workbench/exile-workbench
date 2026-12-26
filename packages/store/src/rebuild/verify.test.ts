// @layer unit. S9 R26, AC35: verify over MemoryArchive, a counting Reads double and the fake monotonic clock.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import type { ReadOpts, Reads } from '../read-worker/types.ts';
import type { Deriver, DerivedRow } from './deriver.ts';
import { verifyReads, type VerifyDeps, type VerifyReport } from './verify.ts';

const STREAM = 'test-stream';
// 28.10.2026 12:00 UTC: 2026-10-28 is the open day.
const NOON_28 = Date.UTC(2026, 9, 28, 12, 0, 0);
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const LineSchema = z.looseObject({ n: z.number().int().nonnegative() });

/** A line `{ v: 1, n }` derives n rows. */
const TEST_DERIVER: Deriver<DerivedRow> = {
  table: 'derived_items',
  streams: [STREAM],
  lineIndexColumn: 'line_index',
  lookup: [],
  derive: (record) => {
    const parsed = LineSchema.safeParse(record);
    return parsed.success
      ? Array.from({ length: parsed.data.n }, (_, i) => ({ line_index: i }))
      : [];
  },
} as const;

type ReadCall = { readonly name: string; readonly params: unknown; readonly opts?: ReadOpts };

/** Reads answering `answer` for every call, each call recorded. */
const countingReads = (
  answer: Awaited<ReturnType<Reads['run']>>,
): {
  readonly reads: Reads;
  readonly calls: ReadCall[];
} => {
  const calls: ReadCall[] = [];
  return {
    calls,
    reads: {
      run: async (name, params, opts) => {
        calls.push(opts === undefined ? { name, params } : { name, params, opts });
        return Promise.resolve(answer);
      },
    },
  };
};

const counts = (rows: Readonly<Record<string, number>>): Awaited<ReturnType<Reads['run']>> => ({
  ok: true,
  value: Object.entries(rows).map(([file, n]) => ({ file, rows: n })),
});

type Harness = { readonly fs: MemoryArchive; readonly mono: FakeMonoClock };

const harness = (): Harness => {
  const mono = new FakeMonoClock();
  return { fs: new MemoryArchive(mono), mono };
};

const appendLines = async (
  h: Harness,
  file: string,
  texts: readonly string[],
): Promise<number[]> => {
  const offsets: number[] = [];
  const listed = (await h.fs.list(file.split('/')[0] ?? '')).includes(file.split('/')[1] ?? '');
  let size = listed ? (await h.fs.stat(file)).size : 0;
  for (const text of texts) {
    offsets.push(size);
    const bytes = utf8(`${text}\n`);
    await h.fs.append(file, bytes);
    size += bytes.length;
  }
  return offsets;
};

/** Runs verify to its report, firing the 100 ms pauses on the fake clock. */
const verify = async (h: Harness, reads: Reads, from: string | null): Promise<VerifyReport> => {
  const deps: VerifyDeps = {
    reads,
    fs: h.fs,
    from,
    clocks: fakeStoreClocks(new FakeWallClock(NOON_28), h.mono),
    yieldMacrotask: async () => {
      await Promise.resolve();
    },
    derivers: [TEST_DERIVER],
  };
  const box: { report: VerifyReport | null } = { report: null };
  const run = verifyReads(deps).then((report) => {
    box.report = report;
  });
  for (let i = 0; i < 1000 && box.report === null; i += 1) {
    await flush(50);
    h.mono.advance(100);
  }
  await run;
  if (box.report === null) {
    throw new Error('verify did not finish');
  }
  return box.report;
};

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

describe('verify', () => {
  it('a line whose op was refused and has its store-rejected line counts as expected-absent', async () => {
    const h = harness();
    const file = `${STREAM}/2026-10-27.jsonl`;
    const offsets = await appendLines(h, file, ['{"v":1,"n":3}', '{"v":1,"n":2}']);
    const without = await verify(h, countingReads(counts({ [file]: 3 })).reads, null);
    expect(without).toEqual({
      exit: 1,
      files: [{ file, expected: 5, found: 3, state: 'differs' }],
      reason: null,
    });

    await appendLines(h, 'store-rejected/2026-10-27.jsonl', [
      rejectedLine(file, offsets[1] ?? -1, 2),
    ]);
    const report = await verify(h, countingReads(counts({ [file]: 3 })).reads, null);
    expect(report).toEqual({
      exit: 0,
      files: [{ file, expected: 3, found: 3, state: 'ok' }],
      reason: null,
    });
  });

  it('rows whose archive_file has no day file are no-source only for files at or after --from, and countsByFile is called with its explicit deadline', async () => {
    const h = harness();
    const closed = `${STREAM}/2026-10-27.jsonl`;
    const open = `${STREAM}/2026-10-28.jsonl`;
    await appendLines(h, closed, ['{"v":1,"n":2}']);
    await appendLines(h, open, ['{"v":1,"n":4}']);
    const before = `${STREAM}/2026-10-20.jsonl`;
    const after = `${STREAM}/2026-10-26.jsonl`;
    const double = countingReads(counts({ [before]: 7, [after]: 5, [closed]: 2, [open]: 1 }));

    const report = await verify(h, double.reads, '2026-10-25');
    expect(report).toEqual({
      exit: 1,
      files: [
        { file: closed, expected: 2, found: 2, state: 'ok' },
        { file: open, expected: 4, found: 1, state: 'open' },
        { file: after, expected: 0, found: 5, state: 'no-source' },
      ],
      reason: null,
    });
    expect(double.calls).toEqual([
      {
        name: 'rebuild.countsByFile',
        params: { table: 'derived_items' },
        opts: { deadlineMs: 300_000 },
      },
    ]);

    const beforeOnly = countingReads(counts({ [before]: 7, [closed]: 2, [open]: 1 }));
    const outOfRun = await verify(h, beforeOnly.reads, '2026-10-25');
    expect(outOfRun.exit).toBe(0);
    expect(outOfRun.files.map((f) => f.state)).toEqual(['ok', 'open']);
    const everyFile = await verify(h, beforeOnly.reads, null);
    expect(everyFile.exit).toBe(1);
    expect(everyFile.files.at(-1)).toEqual({
      file: before,
      expected: 0,
      found: 7,
      state: 'no-source',
    });
  });

  it('a refused count read or an answer CountsByFileSchema refuses is exit 2 with its reason', async () => {
    const h = harness();
    await appendLines(h, `${STREAM}/2026-10-27.jsonl`, ['{"v":1,"n":1}']);
    const refused = await verify(
      h,
      countingReads({ ok: false, error: { code: 'store.read_timeout', detail: 'past 300000 ms' } })
        .reads,
      null,
    );
    expect(refused).toEqual({
      exit: 2,
      files: [],
      reason: 'derived_items: store.read_timeout past 300000 ms',
    });
    const garbled = await verify(h, countingReads({ ok: true, value: [{ file: 1 }] }).reads, null);
    expect(garbled.exit).toBe(2);
    expect(garbled.reason).toContain('rebuild.countsByFile answer refused');
  });
});
