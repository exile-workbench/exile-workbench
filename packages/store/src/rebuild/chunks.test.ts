// @layer unit. S9 R29, AC58: day files are read in paced chunks of whole lines over MemoryArchive on the fake monotonic clock.
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import type { ArchiveFs } from '../archive/port.ts';
import { readLinesPaced, type PacedLine } from './chunks.ts';

const FILE = 'trade2-fetch/2026-10-26.jsonl';
const CHUNK = 1_048_576;
const LF = 0x0a;
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

type Read = { readonly offset: number; readonly length: number; readonly bytes: Uint8Array };

/** The archive with every readRange call and its answer recorded, and an event log shared with the test. */
const recording = (
  fs: MemoryArchive,
  events: string[],
): { readonly fs: ArchiveFs; readonly reads: Read[] } => {
  const reads: Read[] = [];
  const wrapped: ArchiveFs = {
    stat: fs.stat,
    append: fs.append,
    fsync: fs.fsync,
    list: fs.list,
    freeBytes: fs.freeBytes,
    close: fs.close,
    readRange: async (file, offset, length) => {
      const bytes = await fs.readRange(file, offset, length);
      reads.push({ offset, length, bytes });
      events.push('read');
      return bytes;
    },
  };
  return { fs: wrapped, reads };
};

type Run = {
  readonly answer: Awaited<ReturnType<typeof readLinesPaced>>;
  readonly lines: readonly PacedLine[];
  readonly events: readonly string[];
  readonly reads: readonly Read[];
  readonly pauseStarts: readonly number[];
};

/** Runs readLinesPaced to its answer, firing each pause only after proving it is not due 1 ms early. */
const drive = async (
  archive: MemoryArchive,
  mono: FakeMonoClock,
  stopped: (lines: readonly PacedLine[]) => boolean = () => false,
): Promise<Run> => {
  const events: string[] = [];
  const lines: PacedLine[] = [];
  const pauseStarts: number[] = [];
  const { fs, reads } = recording(archive, events);
  let answer: Run['answer'] | undefined;
  const run = readLinesPaced({
    fs,
    file: FILE,
    clocks: fakeStoreClocks(new FakeWallClock(), mono),
    yieldMacrotask: async () => {
      events.push('yield');
      await Promise.resolve();
    },
    stopped: () => stopped(lines),
    onLines: (chunk) => {
      events.push('lines');
      lines.push(...chunk);
    },
  }).then((value) => {
    answer = value;
  });
  await flush(50);
  while (answer === undefined) {
    expect(mono.pending()).toBe(1);
    pauseStarts.push(mono.monoMs());
    events.push('pause');
    mono.advance(99);
    await flush(50);
    expect(mono.pending()).toBe(1);
    mono.advance(1);
    await flush(50);
  }
  await run;
  return { answer, lines, events, reads, pauseStarts };
};

const appendLines = async (fs: MemoryArchive, texts: readonly string[]): Promise<void> => {
  await fs.append(FILE, utf8(texts.map((text) => `${text}\n`).join('')));
};

/** About 1 KiB per line, with a non-ASCII member so byte offsets differ from string offsets. */
const paddedLine = (n: number): string =>
  `{"v":1,"id":"n${String(n).padStart(6, '0')}","name":"héllo","pad":"${'x'.repeat(980 + (n % 37))}"}`;

describe('paced chunks', () => {
  it('a 3 MiB day file is read in chunks of at most 1048576 bytes, each ending on a line end, with a 100 ms fake monotonic pause after each', async () => {
    const mono = new FakeMonoClock();
    const archive = new MemoryArchive(mono);
    const texts: string[] = [];
    let bytes = 0;
    while (bytes < 3 * CHUNK) {
      const text = paddedLine(texts.length);
      texts.push(text);
      bytes += utf8(text).length + 1;
    }
    await appendLines(archive, texts);
    const file = archive.bytesOf(FILE) ?? new Uint8Array(0);
    expect(file.length).toBeGreaterThanOrEqual(3 * CHUNK);

    const run = await drive(archive, mono);

    expect(run.answer).toBe('done');
    expect(run.lines.map((line) => line.text)).toEqual(texts);
    expect(run.reads.length).toBeGreaterThanOrEqual(4);
    for (const read of run.reads) {
      expect(read.length).toBeLessThanOrEqual(CHUNK);
      expect(read.offset === 0 || file[read.offset - 1] === LF).toBe(true);
    }
    // Every chunk handed on ends on a line end: the next read starts right after its last line.
    const chunkEnds = run.reads.slice(1).map((read) => read.offset);
    expect(chunkEnds.every((end) => file[end - 1] === LF)).toBe(true);
    // Per chunk: read, its lines, one macrotask yield, then the 100 ms pause.
    const perChunk = run.events.join(',').split(',pause');
    expect(perChunk.filter((part) => part !== '').map((part) => part.replace(/^,/, ''))).toEqual(
      Array.from({ length: run.reads.length }, () => 'read,lines,yield'),
    );
    expect(run.pauseStarts).toEqual(
      Array.from({ length: run.reads.length }, (_, index) => index * 100),
    );
  });

  it('a stop asked between chunks reads no further chunk, a torn last line is yielded as a fragment and skipped, and every line carries its ArchiveRef', async () => {
    const mono = new FakeMonoClock();
    const archive = new MemoryArchive(mono);
    const texts = Array.from({ length: 2600 }, (_, n) => paddedLine(n));
    await appendLines(archive, [
      ...texts.slice(0, 5),
      '{"v":1,"id":"torn","bo',
      '{"v":2,"id":"future"}',
      ...texts.slice(5),
    ]);
    archive.inject.tornTail(FILE);
    const file = archive.bytesOf(FILE) ?? new Uint8Array(0);

    const whole = await drive(archive, mono);
    expect(whole.answer).toBe('done');
    expect(whole.lines.map((line) => line.text)).toEqual(texts);
    const decoder = new TextDecoder();
    for (const line of whole.lines) {
      expect(line.ref.file).toBe(FILE);
      const body = file.subarray(line.ref.offset, line.ref.offset + line.ref.length);
      expect(decoder.decode(body)).toBe(line.text);
      expect(file[line.ref.offset + line.ref.length]).toBe(LF);
    }

    const stoppedRun = await drive(archive, mono, (lines) => lines.length > 0);
    expect(stoppedRun.answer).toBe('stopped');
    expect(stoppedRun.reads).toHaveLength(1);
    expect(stoppedRun.lines.length).toBeGreaterThan(0);
    expect(stoppedRun.lines.length).toBeLessThan(texts.length);
  });

  it('a line longer than a chunk reads on until its LF, and a missing file answers archive.missing', async () => {
    const mono = new FakeMonoClock();
    const archive = new MemoryArchive(mono);
    const long = `{"v":1,"id":"long","pad":"${'y'.repeat(CHUNK + CHUNK / 2)}"}`;
    await appendLines(archive, ['{"v":1,"id":"a"}', long, '{"v":1,"id":"b"}']);

    const run = await drive(archive, mono);
    expect(run.answer).toBe('done');
    expect(run.lines.map((line) => line.text)).toEqual([
      '{"v":1,"id":"a"}',
      long,
      '{"v":1,"id":"b"}',
    ]);
    expect(run.reads.every((read) => read.length <= CHUNK)).toBe(true);

    const missing = await readLinesPaced({
      fs: new MemoryArchive(mono),
      file: FILE,
      clocks: fakeStoreClocks(new FakeWallClock(), mono),
      yieldMacrotask: async () => {
        await Promise.resolve();
      },
      stopped: () => false,
      onLines: () => undefined,
    });
    expect(missing).toMatchObject({ ok: false, error: { code: 'archive.missing' } });
  });
});
