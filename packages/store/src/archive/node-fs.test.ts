// @layer module. S5 R8, R10, R21: the node archive adapter round-trips append, fsync, stat, readRange and list on a real temp folder.
// eslint-disable-next-line no-restricted-imports -- the adapter's test builds and removes its own temp archive folder (S5 R8)
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArchiveFs } from './port.ts';
import { createNodeArchiveFs } from './node-fs.ts';

const FILE = 'trade2-fetch/2026-10-26.jsonl';
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Runs `fn` on an adapter over a fresh `<temp>/archive/poe2`, removed afterwards. */
const withArchive = async (fn: (fs: ArchiveFs) => Promise<void>): Promise<void> => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ew-archive-')));
  const fs = createNodeArchiveFs(join(dir, 'archive', 'poe2'));
  try {
    await fn(fs);
  } finally {
    await fs.close(FILE);
    rmSync(dir, { recursive: true, force: true });
  }
};

const codeOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => 'resolved',
    (error: unknown) => (error instanceof Error && 'code' in error ? error.code : error),
  );

describe('node archive fs', () => {
  it('append, fsync, stat, readRange and list round-trip and a closed handle reopens on the next append', async () => {
    await withArchive(async (fs) => {
      await fs.append(FILE, utf8('{"v":1,"id":"a"}\n'));
      await fs.fsync(FILE);
      await fs.close(FILE);
      await fs.append(FILE, utf8('{"v":1,"id":"é"}'));
      await fs.fsync(FILE);

      expect(await fs.stat(FILE)).toEqual({ size: 34, lastByte: 0x7d });
      expect(new TextDecoder().decode(await fs.readRange(FILE, 17, 100))).toBe('{"v":1,"id":"é"}');
      expect(await fs.readRange(FILE, 0, 6)).toEqual(utf8('{"v":1'));
      expect(await fs.list('trade2-fetch')).toEqual(['2026-10-26.jsonl']);
      expect(await fs.list('ninja')).toEqual([]);
      expect(await fs.freeBytes()).toBeGreaterThan(0);
    });
  });

  it('a missing file rejects ENOENT for stat, readRange and fsync, and a path outside the root is refused', async () => {
    await withArchive(async (fs) => {
      expect(await codeOf(fs.stat(FILE))).toBe('ENOENT');
      expect(await codeOf(fs.readRange(FILE, 0, 10))).toBe('ENOENT');
      expect(await codeOf(fs.fsync(FILE))).toBe('ENOENT');
      expect(await codeOf(fs.append('../escape.jsonl', utf8('x')))).toBe('EINVAL');
    });
  });
});
