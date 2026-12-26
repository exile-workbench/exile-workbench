// @layer unit. S5 R26: the memory archive keeps the file archive's port and injects a torn tail, a partial write, ENOSPC, an fsync delay and free bytes.
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock } from './fake-clocks.ts';
import { MemoryArchive } from './memory-archive.ts';

const FILE = 'trade2-search/2026-10-26.jsonl';
const LINE = new TextEncoder().encode(
  '{"v":1,"id":"a","body":"0123456789012345678901234567890123456789"}\n',
);
const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);

const codeOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => 'resolved',
    (error: unknown) => (error instanceof Error && 'code' in error ? error.code : error),
  );

describe('memory archive', () => {
  it('appends, stats, reads a range, lists and counts its calls', async () => {
    const archive = new MemoryArchive(new FakeMonoClock());

    const missing = await codeOf(archive.stat(FILE));
    await archive.append(FILE, LINE);
    await archive.append('trade2-search/2026-10-27.jsonl', LINE);
    await archive.append('ninja/2026-10-26.jsonl', LINE);
    await archive.fsync(FILE);
    const stat = await archive.stat(FILE);
    const range = await archive.readRange(FILE, 1, 5);
    const pastEnd = await archive.readRange(FILE, LINE.length - 2, 10);

    expect(missing).toBe('ENOENT');
    expect(stat).toEqual({ size: LINE.length, lastByte: 0x0a });
    expect(text(range)).toBe('"v":1');
    expect(pastEnd).toHaveLength(2);
    expect(await archive.list('trade2-search')).toEqual(['2026-10-26.jsonl', '2026-10-27.jsonl']);
    expect(await archive.list('trade2-fetch')).toEqual([]);
    expect(archive.counts()).toEqual({ reads: 2, appends: 3, fsyncs: 1, stats: 2 });
    expect(await archive.freeBytes()).toBeGreaterThan(67_108_864);
  });

  it('a torn tail leaves the file without its last LF', async () => {
    const archive = new MemoryArchive(new FakeMonoClock());
    await archive.append(FILE, LINE);

    archive.inject.tornTail(FILE);
    const stat = await archive.stat(FILE);

    expect(stat.size).toBeGreaterThan(LINE.length);
    expect(stat.lastByte).not.toBe(0x0a);
    expect(text(archive.bytesOf(FILE)).startsWith(text(LINE))).toBe(true);
  });

  it('a partial write keeps its first 40 bytes and rejects with its code, the next append is whole', async () => {
    const archive = new MemoryArchive(new FakeMonoClock());

    archive.inject.partialWrite(40, 'EIO');
    const cut = await codeOf(archive.append(FILE, LINE));
    await archive.append(FILE, LINE);

    expect(cut).toBe('EIO');
    expect(text(archive.bytesOf(FILE))).toBe(text(LINE.slice(0, 40)) + text(LINE));
  });

  it('ENOSPC rejects the next appends and writes nothing, then appends succeed', async () => {
    const archive = new MemoryArchive(new FakeMonoClock());

    archive.inject.enospc(2);
    const answers = [
      await codeOf(archive.append(FILE, LINE)),
      await codeOf(archive.append(FILE, LINE)),
    ];
    const before = archive.bytesOf(FILE);
    await archive.append(FILE, LINE);

    expect(answers).toEqual(['ENOSPC', 'ENOSPC']);
    expect(before).toBeUndefined();
    expect(archive.bytesOf(FILE)).toEqual(LINE);
  });

  it('an fsync delay resolves on fake monotonic time only, Infinity never resolves', async () => {
    const mono = new FakeMonoClock();
    const archive = new MemoryArchive(mono);
    await archive.append(FILE, LINE);
    let delayed = false;
    let never = false;

    archive.inject.fsyncDelay(100);
    const first = archive.fsync(FILE).then(() => (delayed = true));
    await mono.advanceAsync(99);
    await flush(10);
    const early = delayed;
    await mono.advanceAsync(1);
    await first;
    archive.inject.fsyncDelay(Number.POSITIVE_INFINITY);
    archive.fsync(FILE).then(
      () => (never = true),
      () => undefined,
    );
    await mono.advanceAsync(1_000_000);
    await flush(10);

    expect(early).toBe(false);
    expect(delayed).toBe(true);
    expect(never).toBe(false);
    expect(mono.pending()).toBe(0);
  });

  it('free bytes answer the injected value and bytesOf hands a copy', async () => {
    const archive = new MemoryArchive(new FakeMonoClock());
    await archive.append(FILE, LINE);

    archive.inject.freeBytes(1_048_576);
    const copy = archive.bytesOf(FILE);
    copy?.fill(0);

    expect(await archive.freeBytes()).toBe(1_048_576);
    expect(archive.bytesOf(FILE)).toEqual(LINE);
  });
});
