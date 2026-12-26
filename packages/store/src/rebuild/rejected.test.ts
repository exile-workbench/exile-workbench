// @layer unit. S9 R28: the store-rejected key reader over MemoryArchive on the fake monotonic clock, both row shapes.
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { readRejectedKeys } from './rejected.ts';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
/** Runs `start` to its answer, firing the 100 ms pauses on the fake clock. */
const paced = async <T>(mono: FakeMonoClock, start: () => Promise<T>): Promise<T> => {
  const box: { result: { readonly value: T } | null } = { result: null };
  const run = start().then((value) => {
    box.result = { value };
  });
  for (let i = 0; i < 1000 && box.result === null; i += 1) {
    await flush(50);
    mono.advance(100);
  }
  await run;
  if (box.result === null) {
    throw new Error('the paced read did not finish');
  }
  return box.result.value;
};

const line = (op: string, row: object): string =>
  `${JSON.stringify({ v: 1, ts: 1, op, error: { code: 'x', message: 'refused' }, row })}\n`;

describe('store-rejected keys', () => {
  it("both the M1 row shape with listings and the M2 shape with rows give the key archive_file and archive_offset, filtered to the op of the deriver's table", async () => {
    const mono = new FakeMonoClock();
    const fs = new MemoryArchive(mono);
    const m1 = {
      archive_file: 'trade2-fetch/2026-10-26.jsonl',
      archive_offset: 0,
      archive_length: 9,
      listings: 10,
    };
    const m2 = {
      table: 'listing_snapshots',
      archive_file: 'trade2-fetch/2026-10-27.jsonl',
      archive_offset: 512,
      archive_length: 9,
      rows: 4,
    };
    await fs.append(
      'store-rejected/2026-10-26.jsonl',
      utf8(
        line('listing_snapshots', m1) +
          line('meta', { key: 'k', archive_file: 'meta/x.jsonl', archive_offset: 1, listings: 1 }) +
          line('listing_snapshots', { ...m2, table: 'other_table', archive_offset: 7 }) +
          line('listing_snapshots', {
            archive_file: 'no-count/2026-10-26.jsonl',
            archive_offset: 3,
          }),
      ),
    );
    await fs.append('store-rejected/2026-10-27.jsonl', utf8(line('listing_snapshots', m2)));
    await fs.append(
      'store-rejected/2026-10-20.jsonl',
      utf8(line('listing_snapshots', { ...m1, archive_file: 'trade2-fetch/2026-10-20.jsonl' })),
    );
    await fs.append(
      'store-rejected/notes.txt',
      utf8(line('listing_snapshots', { ...m1, archive_offset: 99 })),
    );
    const clocks = fakeStoreClocks(new FakeWallClock(), mono);
    const read = async (from: string | null): Promise<ReadonlySet<string>> =>
      paced(mono, async () =>
        readRejectedKeys({
          fs,
          from,
          table: 'listing_snapshots',
          clocks,
          yieldMacrotask: async () => {
            await Promise.resolve();
          },
          stopped: () => false,
        }),
      );

    expect(await read('2026-10-25')).toEqual(
      new Set(['trade2-fetch/2026-10-26.jsonl#0', 'trade2-fetch/2026-10-27.jsonl#512']),
    );
    expect(await read(null)).toEqual(
      new Set([
        'trade2-fetch/2026-10-20.jsonl#0',
        'trade2-fetch/2026-10-26.jsonl#0',
        'trade2-fetch/2026-10-27.jsonl#512',
      ]),
    );
    expect(await read('2026-10-28')).toEqual(new Set());
  });
});
