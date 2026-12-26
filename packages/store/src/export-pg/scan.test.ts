// @layer unit. S11 R18: the stream scan hands every readable line with its ref, file then offset, over MemoryArchive and the fake monotonic clock.
import { describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import type { ArchiveRef } from '../archive/types.ts';
import { scanStream, type ScanCount } from './scan.ts';

const NOON_31 = Date.UTC(2026, 9, 31, 12, 0, 0);
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const line = (id: number): string =>
  JSON.stringify({ v: 1, table: 't', exportedAt: 1, row: { id } });

const scan = async (
  fs: MemoryArchive,
  mono: FakeMonoClock,
  stream: string,
): Promise<{
  readonly count: ScanCount;
  readonly seen: readonly { text: string; ref: ArchiveRef }[];
}> => {
  const seen: { text: string; ref: ArchiveRef }[] = [];
  const box: { count: ScanCount | null; error: string | null } = { count: null, error: null };
  const run = scanStream({
    fs,
    stream,
    clocks: fakeStoreClocks(new FakeWallClock(NOON_31), mono),
    yieldMacrotask: async () => Promise.resolve(),
    onLine: (l) => {
      seen.push(l);
    },
  }).then((answer) => {
    if (answer.ok) {
      box.count = answer.value;
    } else {
      box.error = answer.error.detail;
    }
  });
  for (let i = 0; i < 1000 && box.count === null && box.error === null; i += 1) {
    await mono.advanceAsync(100);
  }
  await run;
  if (box.count === null) {
    throw new Error(box.error ?? 'the scan did not finish');
  }
  return { count: box.count, seen };
};

describe('stream scan', () => {
  it('every line of every day file of a stream is handed with its ref in file then offset order, a torn line is counted and skipped, and an absent stream hands none', async () => {
    const mono = new FakeMonoClock();
    const fs = new MemoryArchive(mono);
    const stream = 'export-pg/agent_price_items';
    await fs.append(`${stream}/2026-10-31.jsonl`, utf8(`${line(3)}\n{"v":1,"torn\n${line(4)}\n`));
    await fs.append(`${stream}/2026-10-30.jsonl`, utf8(`${line(1)}\n${line(2)}\n`));
    await fs.append(`${stream}/notes.txt`, utf8('not a day file\n'));

    const { count, seen } = await scan(fs, mono, stream);
    expect(count).toStrictEqual({ lines: 4, unreadable: 1 });
    expect(seen.map((s) => s.text)).toStrictEqual([line(1), line(2), line(3), line(4)]);
    const first = line(1).length + 1;
    expect(seen.map((s) => s.ref)).toStrictEqual([
      { file: `${stream}/2026-10-30.jsonl`, offset: 0, length: line(1).length },
      { file: `${stream}/2026-10-30.jsonl`, offset: first, length: line(2).length },
      { file: `${stream}/2026-10-31.jsonl`, offset: 0, length: line(3).length },
      {
        file: `${stream}/2026-10-31.jsonl`,
        offset: line(3).length + 1 + '{"v":1,"torn'.length + 1,
        length: line(4).length,
      },
    ]);

    const absent = await scan(fs, mono, 'export-pg/never_written');
    expect(absent.count).toStrictEqual({ lines: 0, unreadable: 0 });
    expect(absent.seen).toStrictEqual([]);
  });
});
