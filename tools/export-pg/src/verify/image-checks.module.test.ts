// @layer module. S11 R20 amended 10.12.2026 (D-S11-17): an image a run hashed and whose size and mtime are unchanged is not read again, `--deep` reads every one, a missing, resized or rewritten file is always read, and a file whose hash failed is never recorded as trusted; bytes counted at the image port.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import { DATA_DIR, poe1World, settleOn } from '../../test/poe1-world.ts';
import { createMemoryImageFs, type ImageFs, type MemoryImageFs } from '../images/png.ts';
import { main } from '../main.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const ARGS = ['--data-dir', DATA_DIR, '--pg-password-file', 'C:/pw.txt', '--game', 'poe1'] as const;
const CHECKS_FILE = 'export-pg-images/2026-11-01.jsonl';

type Counted = { readonly fs: ImageFs; readonly reads: Map<string, number> };

/** The memory image folder with every byte its reads hand out counted per file. */
const counting = (images: MemoryImageFs): Counted => {
  const reads = new Map<string, number>();
  return {
    reads,
    fs: {
      ...images,
      readChunks: async function* (path, chunkBytes) {
        for await (const chunk of images.readChunks(path, chunkBytes)) {
          reads.set(path, (reads.get(path) ?? 0) + chunk.length);
          yield chunk;
        }
      },
    },
  };
};

const VerifiedSchema = z.looseObject({
  imagesVerified: z.object({ trusted: z.number(), hashed: z.number() }),
});

/** Review W2: the report's trusted and hashed image counts. */
const verifiedOf = (run: Run): unknown => {
  const parsed = parseJson(run.out.at(-1) ?? '', VerifiedSchema, 'report');
  return parsed.ok ? parsed.value.imagesVerified : parsed.error;
};

const totalOf = (reads: ReadonlyMap<string, number>): number =>
  [...reads.values()].reduce((n, bytes) => n + bytes, 0);

type Run = {
  readonly exit: number;
  readonly reads: ReadonlyMap<string, number>;
  readonly out: readonly string[];
};

type Png = readonly [path: string, bytes: Buffer];

type ImageWorld = {
  readonly h: TestStore;
  readonly images: MemoryImageFs;
  readonly run: (extra?: readonly string[]) => Promise<Run>;
  /** The lines of stream export-pg-images. */
  readonly checks: () => readonly string[];
  readonly first: Run;
  readonly pngs: readonly [Png, Png];
  /** Every image's bytes summed. */
  readonly all: number;
};

/** A fresh store after one plain PoE1 export over the fixture, its two images written and verified. */
const exportedOnce = async (): Promise<ImageWorld> => {
  const h = createTestStore({ folders: exportPgFolders(), now: NOON });
  const images = createMemoryImageFs();
  const run = async (extra: readonly string[] = []): Promise<Run> => {
    const w = poe1World(h, { images });
    const counted = counting(images);
    const exit = await settleOn(h, main([...ARGS, ...extra], { ...w.deps, imageFs: counted.fs }));
    return { exit, reads: counted.reads, out: w.out };
  };
  const checks = (): readonly string[] =>
    new TextDecoder()
      .decode(h.archive.bytesOf(CHECKS_FILE) ?? new Uint8Array())
      .split('\n')
      .filter((line) => line !== '');
  const first = await run();
  const [one, two] = [...images.files.entries()].filter(([path]) => path.endsWith('.png'));
  if (one === undefined || two === undefined) {
    throw new Error('the fixture names two images');
  }
  return {
    h,
    images,
    run,
    checks,
    first,
    pngs: [one, two],
    all: one[1].length + two[1].length,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('image verification by recorded stat', () => {
  it('the first run reads every image once and records one check per image', async () => {
    const w = await exportedOnce();
    expect(w.first.exit).toBe(0);
    expect(totalOf(w.first.reads)).toBe(w.all);
    expect(w.checks()).toHaveLength(2);
    expect(verifiedOf(w.first)).toEqual({ trusted: 0, hashed: 2 });
    await w.h.store.close();
  });

  it('--verify-only and a plain re-run over unchanged files read no image byte and record nothing new', async () => {
    const w = await exportedOnce();
    const verifyOnly = await w.run(['--verify-only']);
    expect([verifyOnly.exit, totalOf(verifyOnly.reads)]).toEqual([0, 0]);
    expect(verifiedOf(verifyOnly)).toEqual({ trusted: 2, hashed: 0 });
    const again = await w.run();
    expect([again.exit, totalOf(again.reads)]).toEqual([0, 0]);
    expect(w.checks()).toHaveLength(2);
    await w.h.store.close();
  });

  it('--deep reads every image again', async () => {
    const w = await exportedOnce();
    const deep = await w.run(['--verify-only', '--deep']);
    expect([deep.exit, totalOf(deep.reads)]).toEqual([0, w.all]);
    expect(verifiedOf(deep)).toEqual({ trusted: 0, hashed: 2 });
    await w.h.store.close();
  });

  it('a file written again with the same bytes has a newer mtime and is read alone, still ok', async () => {
    const w = await exportedOnce();
    const [[path, bytes]] = w.pngs;
    await w.images.writeTmp(`${path}.tmp`, [Buffer.from(bytes)]);
    await w.images.rename(`${path}.tmp`, path);
    const rewritten = await w.run(['--verify-only']);
    expect([rewritten.exit, [...rewritten.reads]]).toEqual([0, [[path, bytes.length]]]);
    await w.h.store.close();
  });

  it('a file of another size is read and differs', async () => {
    const w = await exportedOnce();
    const [, [path, bytes]] = w.pngs;
    w.images.files.set(path, Buffer.concat([bytes, Buffer.from([0])]));
    const resized = await w.run(['--verify-only']);
    expect(resized.exit).toBe(1);
    expect(resized.reads.get(path)).toBe(bytes.length + 1);
    await w.h.store.close();
  });

  it('a missing file is reported missing and nothing is read for it', async () => {
    const w = await exportedOnce();
    const [[path]] = w.pngs;
    w.images.files.delete(path);
    const missing = await w.run(['--verify-only']);
    expect(missing.exit).toBe(1);
    expect(missing.reads.has(path)).toBe(false);
    expect(missing.out.join('')).toContain(': missing');
    await w.h.store.close();
  });

  it('a file corrupted at the same size fails its hash on a plain run, gets no check line, and the next plain run reads it again and fails again', async () => {
    const w = await exportedOnce();
    const [, [path, bytes]] = w.pngs;
    const flipped = Buffer.from(bytes);
    flipped[0] = (flipped[0] ?? 0) ^ 0xff;
    w.images.files.set(path, flipped);
    const before = w.checks();

    const corrupt = await w.run();
    expect([corrupt.exit, corrupt.reads.get(path)]).toEqual([1, bytes.length]);
    expect(w.checks()).toEqual(before);

    const next = await w.run();
    expect([next.exit, next.reads.get(path)]).toEqual([1, bytes.length]);
    expect(w.checks()).toEqual(before);
    await w.h.store.close();
  });
});
