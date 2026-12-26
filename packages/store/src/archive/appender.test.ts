// @layer unit. S5 R8, R9, R10, R12: one line per append in call order, the day file never goes back, torn tails closed with LF, oversize refused.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import type { StoreLogger } from '../deps.ts';
import { createAppender, type Appender, type AppendResult } from './appender.ts';
import { createReader } from './reader.ts';
import type { ArchiveFs } from './port.ts';

const STREAM = 'trade2-fetch';
const DAY_26 = 'trade2-fetch/2026-10-26.jsonl';
const DAY_25 = 'trade2-fetch/2026-10-25.jsonl';
const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const LF = 0x0a;
const MICROTASK_TRIES = 200;

const FetchLineSchema = z.object({ v: z.literal(1), id: z.string(), body: z.string() });

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const lineCount = (bytes: Uint8Array | undefined): number =>
  bytes === undefined ? 0 : bytes.filter((byte) => byte === LF).length;
const fetchLine = (id: string, body: string): string => JSON.stringify({ v: 1, id, body });
const never = (): AbortSignal => new AbortController().signal;
const causeOf = (result: AppendResult): string => (result.ok ? 'ok' : result.error.cause);
const offsetOf = (result: AppendResult): number => (result.ok ? result.value.offset : -1);

/** Lets queued promise reactions run until `done()` holds. */
const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < MICROTASK_TRIES && !done(); i += 1) {
    await Promise.resolve();
  }
  expect(done()).toBe(true);
};

type Logger = StoreLogger & { readonly warns: object[] };
const recordingLogger = (): Logger => {
  const warns: object[] = [];
  return { info: () => undefined, warn: (obj) => warns.push(obj), error: () => undefined, warns };
};

type Harness = {
  readonly wall: FakeWallClock;
  readonly mono: FakeMonoClock;
  readonly fs: MemoryArchive;
  readonly logger: Logger;
  readonly results: boolean[];
  readonly open: (fs?: ArchiveFs) => Appender;
};

const harness = (startMs = NOON_26): Harness => {
  const wall = new FakeWallClock(startMs);
  const mono = new FakeMonoClock();
  const fs = new MemoryArchive(mono);
  const logger = recordingLogger();
  const results: boolean[] = [];
  const open = (over: ArchiveFs = fs): Appender =>
    createAppender({
      fs: over,
      clocks: fakeStoreClocks(wall, mono),
      logger,
      onResult: (ok) => results.push(ok),
    });
  return { wall, mono, fs, logger, results, open };
};

/** `fs` with every append's first 20 bytes logged. */
const watchAppends = (fs: MemoryArchive, log: string[]): ArchiveFs => ({
  stat: fs.stat,
  fsync: fs.fsync,
  list: fs.list,
  readRange: fs.readRange,
  freeBytes: fs.freeBytes,
  close: fs.close,
  append: async (file, bytes) => {
    log.push(`append ${new TextDecoder().decode(bytes.subarray(0, 20))}`);
    return fs.append(file, bytes);
  },
});

describe('archive appender', () => {
  it('a fetch body with newlines, quotes and non-ASCII text reads back byte-equal and the file gains exactly one line', async () => {
    const piece = fc.oneof(
      fc.constantFrom('\n', '\r\n', '"', '\\', '\u0000', 'é', '€', '💎', ' '),
      // Code points, not fc.string's binary unit: building that arbitrary breaks the unit budget.
      fc
        .array(fc.integer({ min: 0, max: 0x10ffff }), { maxLength: 40 })
        .map((codePoints) => String.fromCodePoint(...codePoints)),
    );
    const body = fc.array(piece, { maxLength: 12 }).map((parts) => parts.join(''));
    await fc.assert(
      fc.asyncProperty(fc.array(body, { minLength: 1, maxLength: 4 }), async (bodies) => {
        const { fs, logger, open } = harness();
        const appender = open();
        const reader = createReader({ fs, logger });
        for (const [index, sent] of bodies.entries()) {
          const before = lineCount(fs.bytesOf(DAY_26));
          const ref = await appender.append(STREAM, fetchLine(`f${String(index)}`, sent), never());
          expect(lineCount(fs.bytesOf(DAY_26))).toBe(before + 1);
          const text = ref.ok ? await reader.read(ref.value) : ref;
          const parsed = text.ok ? parseJson(text.value, FetchLineSchema, 'FetchLine') : text;
          expect(parsed.ok && parsed.value.body).toBe(sent);
          expect(parsed.ok && utf8(parsed.value.body)).toEqual(utf8(sent));
        }
      }),
      { numRuns: 100, seed: 20261026 },
    );
  });

  it('a wall clock step to the previous UTC day keeps writing to the newer day file and a restart keeps it there', async () => {
    const { wall, fs, open } = harness(Date.UTC(2026, 9, 26, 0, 0, 10));
    const first = open();
    const a = await first.append(STREAM, fetchLine('a', 'x'), never());
    wall.set(Date.UTC(2026, 9, 25, 23, 59, 50));
    const b = await first.append(STREAM, fetchLine('b', 'y'), never());
    await first.close();
    const restarted = open();
    const c = await restarted.append(STREAM, fetchLine('c', 'z'), never());

    expect([a, b, c].map((r) => r.ok && r.value.file)).toEqual([DAY_26, DAY_26, DAY_26]);
    expect(lineCount(fs.bytesOf(DAY_26))).toBe(3);
    expect(fs.bytesOf(DAY_25)).toBeUndefined();
  });

  it('an append cut after 40 bytes with EIO is followed by one LF, a stat offset and tornTails raised by 1', async () => {
    const { fs, logger, results, open } = harness();
    const appender = open();
    const reader = createReader({ fs, logger });
    const a = await appender.append(STREAM, fetchLine('a', 'first'), never());
    fs.inject.partialWrite(40, 'EIO');
    const cut = await appender.append(STREAM, fetchLine('b', 'b'.repeat(200)), never());
    const sizeAfterCut = fs.bytesOf(DAY_26)?.length ?? 0;
    const c = await appender.append(STREAM, fetchLine('c', 'last'), never());

    expect(causeOf(cut)).toBe('io');
    expect(appender.counters().tornTails).toBe(1);
    const aLength = utf8(fetchLine('a', 'first')).length;
    expect(sizeAfterCut).toBe(aLength + 1 + 40 + 1);
    expect(fs.bytesOf(DAY_26)?.[sizeAfterCut - 1]).toBe(LF);
    expect(offsetOf(c)).toBe(sizeAfterCut);
    expect(logger.warns).toContainEqual({ file: DAY_26, offset: aLength + 1 + 40 });
    expect(results).toEqual([true, false, true]);
    const texts = await Promise.all([a, c].map(async (r) => (r.ok ? reader.read(r.value) : r)));
    expect(texts.map((t) => t.ok && t.value)).toEqual([
      fetchLine('a', 'first'),
      fetchLine('c', 'last'),
    ]);
    const scanned = await reader.scan(DAY_26);
    expect(scanned.ok && scanned.value.map((line) => line.text)).toEqual([
      fetchLine('a', 'first'),
      fetchLine('c', 'last'),
    ]);
    expect(reader.unreadableLines()).toBe(1);
  });

  it('a day file that ends without LF at open gets one LF before the next line', async () => {
    const { fs, logger, open } = harness();
    fs.inject.tornTail(DAY_26);
    const tornSize = fs.bytesOf(DAY_26)?.length ?? 0;
    const appender = open();
    const ref = await appender.append(STREAM, fetchLine('a', 'after'), never());

    expect(offsetOf(ref)).toBe(tornSize + 1);
    expect(fs.bytesOf(DAY_26)?.[tornSize]).toBe(LF);
    expect(appender.counters().tornTails).toBe(1);
    expect(logger.warns).toContainEqual({ file: DAY_26, offset: tornSize });
    const text = ref.ok ? await createReader({ fs, logger }).read(ref.value) : ref;
    expect(text.ok && text.value).toBe(fetchLine('a', 'after'));
  });

  it('a line over 268435456 bytes fails too-large and the file is unchanged', async () => {
    const { fs, results, open } = harness();
    const appender = open();
    await appender.append(STREAM, fetchLine('a', 'small'), never());
    const before = fs.bytesOf(DAY_26);
    const huge = `"${'a'.repeat(268_435_455)}"`;

    const refused = await appender.append(STREAM, huge, never());

    expect(causeOf(refused)).toBe('too-large');
    expect(fs.bytesOf(DAY_26)).toEqual(before);
    expect(fs.counts().appends).toBe(1);
    expect(results).toEqual([true]);
  });

  it('two appends at once start in call order after the first settled, and an aborted waiting append fails aborted with the file unchanged', async () => {
    const { fs, mono, logger, open } = harness();
    const log: string[] = [];
    const appender = open(watchAppends(fs, log));
    const reader = createReader({ fs, logger });
    fs.inject.partialWrite(40, 'EIO');
    const first = appender.append(STREAM, fetchLine('first', 'f'.repeat(100)), never());
    const second = appender.append(STREAM, fetchLine('second', 'two'), never());
    const one = await first.then((result) => {
      log.push('first settled');
      return result;
    });
    const two = await second;

    expect(causeOf(one)).toBe('io');
    expect(log.indexOf('first settled')).toBeGreaterThan(-1);
    expect(log.indexOf('first settled')).toBeLessThan(
      log.findIndex((entry) => entry.includes('"second"')),
    );
    expect(offsetOf(two)).toBe(41);
    const read = two.ok ? await reader.read(two.value) : two;
    expect(read.ok && read.value).toBe(fetchLine('second', 'two'));
    const scanned = await reader.scan(DAY_26);
    expect(scanned.ok && scanned.value.map((line) => line.text)).toEqual([
      fetchLine('second', 'two'),
    ]);
    expect(reader.unreadableLines()).toBe(1);

    fs.inject.fsyncDelay(1000);
    const fsyncsBefore = fs.counts().fsyncs;
    const running = appender.append(STREAM, fetchLine('slow', 's'), never());
    await until(() => fs.counts().fsyncs > fsyncsBefore);
    const sizeWhileRunning = fs.bytesOf(DAY_26)?.length;
    const controller = new AbortController();
    const waiting = appender.append(STREAM, fetchLine('aborted', 'a'), controller.signal);
    controller.abort();
    expect(causeOf(await waiting)).toBe('aborted');
    await mono.advanceAsync(1000);
    expect(causeOf(await running)).toBe('ok');
    expect(fs.bytesOf(DAY_26)?.length).toBe(sizeWhileRunning);
    expect(log.some((entry) => entry.includes('"aborted"'))).toBe(false);
  });

  it('a write still in fsync 5000 ms after the call resolves timeout, the waiting append behind it too, and nothing is written twice', async () => {
    const { fs, mono, results, open } = harness();
    const appender = open();
    fs.inject.fsyncDelay(Number.POSITIVE_INFINITY);
    const stuck = appender.append(STREAM, fetchLine('stuck', 'x'), never());
    const behind = appender.append(STREAM, fetchLine('behind', 'y'), never());
    await until(() => fs.counts().fsyncs > 0);
    await mono.advanceAsync(5000);

    expect(causeOf(await stuck)).toBe('timeout');
    expect(causeOf(await behind)).toBe('timeout');
    expect(results).toEqual([false, false]);
    expect(fs.counts().appends).toBe(1);
  });

  it('ENOSPC fails full, halt refuses with corrupt and close refuses with closed', async () => {
    const { fs, results, open } = harness();
    const appender = open();
    fs.inject.enospc(1);
    const full = await appender.append(STREAM, fetchLine('a', 'x'), never());
    const ok = await appender.append(STREAM, fetchLine('b', 'y'), never());
    appender.halt('quick_check failed');
    const halted = await appender.append(STREAM, fetchLine('c', 'z'), never());
    const other = open();
    await other.close();
    const closed = await other.append(STREAM, fetchLine('d', 'w'), never());
    const lf = await open().append(STREAM, 'a\nb', never());

    expect([full, ok, halted, closed, lf].map(causeOf)).toEqual([
      'full',
      'ok',
      'corrupt',
      'closed',
      'corrupt',
    ]);
    expect(offsetOf(ok)).toBe(0);
    expect(results).toEqual([false, true]);
    expect(lineCount(fs.bytesOf(DAY_26))).toBe(1);
  });
});
