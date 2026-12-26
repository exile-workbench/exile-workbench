// @layer unit. S5 R10: readers skip a fragment or an unknown `v`, count it, never throw, and a pointer to such a line answers archive.unreadable.
import { describe, expect, it } from 'vitest';
import { FakeMonoClock } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import type { StoreLogger } from '../deps.ts';
import type { ArchiveFs } from './port.ts';
import { createReader } from './reader.ts';
import type { ArchiveRef } from './types.ts';

const FILE = 'trade2-fetch/2026-10-26.jsonl';
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const silentLogger = (): StoreLogger & { readonly warns: object[] } => {
  const warns: object[] = [];
  return { info: () => undefined, warn: (obj) => warns.push(obj), error: () => undefined, warns };
};

/** Appends `text` plus LF and answers the pointer the writer would hand out. */
const appendLine = async (fs: MemoryArchive, file: string, text: string): Promise<ArchiveRef> => {
  const offset = fs.bytesOf(file)?.length ?? 0;
  await fs.append(file, utf8(`${text}\n`));
  return { file, offset, length: utf8(text).length };
};

const setup = (): { fs: MemoryArchive; logger: ReturnType<typeof silentLogger> } => ({
  fs: new MemoryArchive(new FakeMonoClock()),
  logger: silentLogger(),
});

describe('archive reader', () => {
  it('a fragment line and a v:2 line are skipped, unreadableLines rises and archive.read of a pointer to either answers archive.unreadable', async () => {
    const { fs, logger } = setup();
    const first = await appendLine(fs, FILE, '{"v":1,"id":"a","body":"héllo \\"x\\""}');
    const fragment = await appendLine(fs, FILE, '{"v":1,"id":"torn","bo');
    const future = await appendLine(fs, FILE, '{"v":2,"id":"future"}');
    const last = await appendLine(fs, FILE, '{"v":1,"id":"b"}');
    const reader = createReader({ fs, logger });

    const scanned = await reader.scan(FILE);

    expect(scanned).toEqual({
      ok: true,
      value: [
        { ref: first, text: '{"v":1,"id":"a","body":"héllo \\"x\\""}' },
        { ref: last, text: '{"v":1,"id":"b"}' },
      ],
    });
    expect(reader.unreadableLines()).toBe(2);
    expect(await reader.read(fragment)).toMatchObject({
      ok: false,
      error: { code: 'archive.unreadable' },
    });
    expect(await reader.read(future)).toMatchObject({
      ok: false,
      error: { code: 'archive.unreadable' },
    });
    expect(await reader.read(first)).toEqual({
      ok: true,
      value: '{"v":1,"id":"a","body":"héllo \\"x\\""}',
    });
    expect(await reader.read(last)).toEqual({ ok: true, value: '{"v":1,"id":"b"}' });
  });

  it('each archive.read answering archive.unreadable counts in unreadableLines, a readable line does not', async () => {
    const { fs, logger } = setup();
    const good = await appendLine(fs, FILE, '{"v":1,"id":"a"}');
    const future = await appendLine(fs, FILE, '{"v":2,"id":"future"}');
    const reader = createReader({ fs, logger });

    await reader.read(good);
    const first = await reader.read(future);
    const second = await reader.read({ ...good, length: good.length - 1 });

    expect(first).toMatchObject({ ok: false, error: { code: 'archive.unreadable' } });
    expect(second).toMatchObject({ ok: false, error: { code: 'archive.unreadable' } });
    expect(reader.unreadableLines()).toBe(2);
  });

  it('a torn tail with no LF is counted, the lines before it read, and the count adds up across scans', async () => {
    const { fs, logger } = setup();
    const line = await appendLine(fs, FILE, '{"v":1,"id":"a"}');
    fs.inject.tornTail(FILE);
    const reader = createReader({ fs, logger });

    const once = await reader.scan(FILE);
    await reader.scan(FILE);

    expect(once).toEqual({ ok: true, value: [{ ref: line, text: '{"v":1,"id":"a"}' }] });
    expect(reader.unreadableLines()).toBe(2);
    expect(logger.warns).toHaveLength(2);
  });

  it('a pointer that is not exactly one line, a non-object, bad UTF-8 or a blank line answers archive.unreadable', async () => {
    const { fs, logger } = setup();
    const whole = await appendLine(fs, FILE, '{"v":1,"id":"a"}');
    const array = await appendLine(fs, FILE, '[1]');
    const offset = fs.bytesOf(FILE)?.length ?? 0;
    await fs.append(FILE, Uint8Array.of(0x7b, 0xff, 0x7d, 0x0a));
    await fs.append(FILE, utf8('\n'));
    const nested = await appendLine(fs, FILE, '{"v":1,"inner":{"v":1}}');
    const leading = await appendLine(fs, FILE, '  {"v":1}');
    const trailing = await appendLine(fs, FILE, '{"v":1}  ');
    const reader = createReader({ fs, logger });
    const pointers: ArchiveRef[] = [
      { file: FILE, offset: nested.offset + 15, length: 7 },
      { file: FILE, offset: leading.offset + 2, length: 7 },
      { file: FILE, offset: trailing.offset, length: 7 },
      { ...whole, length: whole.length - 1 },
      { ...whole, offset: 1, length: whole.length - 1 },
      { ...whole, length: whole.length + 1 },
      { file: FILE, offset: whole.offset, length: whole.length + 1 + array.length },
      { ...whole, length: 0 },
      { ...whole, offset: -1 },
      { ...whole, offset: 0.5 },
      array,
      { file: FILE, offset, length: 3 },
      { file: FILE, offset: 10_000, length: 4 },
    ];

    const answers = await Promise.all(pointers.map(async (ref) => reader.read(ref)));
    const scanned = await reader.scan(FILE);

    for (const answer of answers) {
      expect(answer).toMatchObject({ ok: false, error: { code: 'archive.unreadable' } });
    }
    expect(scanned).toEqual({
      ok: true,
      value: [
        { ref: whole, text: '{"v":1,"id":"a"}' },
        { ref: nested, text: '{"v":1,"inner":{"v":1}}' },
        { ref: leading, text: '  {"v":1}' },
        { ref: trailing, text: '{"v":1}  ' },
      ],
    });
    // 13 unreadable read answers plus 3 lines the scan skipped.
    expect(reader.unreadableLines()).toBe(pointers.length + 3);
  });

  it('a pointer into a deleted file answers archive.missing and an I/O error answers store.read, never a throw', async () => {
    const { fs, logger } = setup();
    const ref = await appendLine(fs, FILE, '{"v":1,"id":"a"}');
    const eio = async (): Promise<never> =>
      Promise.reject(Object.assign(new Error('disk'), { code: 'EIO' }));
    const failing: ArchiveFs = {
      stat: eio,
      append: fs.append,
      fsync: fs.fsync,
      list: fs.list,
      readRange: eio,
      freeBytes: fs.freeBytes,
      close: fs.close,
    };
    const broken = createReader({ fs: failing, logger });
    const reader = createReader({ fs, logger });

    const ioRead = await broken.read(ref);
    const ioScan = await broken.scan(FILE);
    fs.remove(FILE);
    const missingRead = await reader.read(ref);
    const missingScan = await reader.scan(FILE);

    expect(ioRead).toMatchObject({ ok: false, error: { code: 'store.read' } });
    expect(ioScan).toMatchObject({ ok: false, error: { code: 'store.read' } });
    expect(missingRead).toMatchObject({ ok: false, error: { code: 'archive.missing' } });
    expect(missingScan).toMatchObject({ ok: false, error: { code: 'archive.missing' } });
    expect(reader.unreadableLines()).toBe(0);
  });
});
