// Image files (S11 R9, R20): `vision/poe2/<sha256>.png` written through `.tmp`, fsync and a hash check, and re-hashed in 1 MiB chunks. ImageFs is the port, the node adapter and the memory fake meet it.
import { createHash } from 'node:crypto';
// lift-verified 2026-10-31 no-restricted-imports fires on node:fs/promises without it
// eslint-disable-next-line no-restricted-imports -- R9: the tool writes image files itself, the store owns no vision folder
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pacer } from '../pace.ts';

/** The file operations images need. */
export type ImageFs = {
  /** The folder and its parents, created when absent. */
  readonly makeDir: (path: string) => Promise<void>;
  readonly stat: (path: string) => Promise<ImageStamp | null>;
  readonly writeTmp: (path: string, chunks: readonly Buffer[]) => Promise<void>;
  readonly fsync: (path: string) => Promise<void>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly remove: (path: string) => Promise<void>;
  /** The file's bytes in chunks of at most `chunkBytes`. */
  readonly readChunks: (path: string, chunkBytes: number) => AsyncIterable<Buffer>;
};

export type PngRef = { readonly sha256: string; readonly bytes: number };

/** A file's size and modification time, as its stat reads them (D-S11-17). */
export type ImageStamp = { readonly size: number; readonly mtimeMs: number };

/** R20: reads are at most 1,048,576 bytes each. */
const CHUNK_BYTES = 1_048_576;

const sha256Of = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const finalPath = (dir: string, sha256: string): string => join(dir, `${sha256}.png`);

/** R9: an absent file or one of another size is fetched once and renamed only when its bytes hash to its name. */
export const ensureImage = async (opts: {
  readonly fs: ImageFs;
  readonly dir: string;
  readonly png: PngRef;
  readonly fetch: () => Promise<Buffer>;
  readonly pacer: Pacer;
}): Promise<'present' | 'written' | 'mismatch'> => {
  const target = finalPath(opts.dir, opts.png.sha256);
  const held = await opts.fs.stat(target);
  if (held?.size === opts.png.bytes) {
    return 'present';
  }
  const bytes = await opts.fetch();
  const tmp = `${target}.tmp`;
  await opts.pacer.take(bytes.length);
  await opts.fs.writeTmp(tmp, [bytes]);
  await opts.fs.fsync(tmp);
  if (sha256Of(bytes) !== opts.png.sha256) {
    await opts.fs.remove(tmp);
    return 'mismatch';
  }
  await opts.fs.rename(tmp, target);
  return 'written';
};

/** R20: the file's bytes hash to its name, read in paced 1 MiB chunks. */
export const rehash = async (opts: {
  readonly fs: ImageFs;
  readonly dir: string;
  readonly sha256: string;
  readonly pacer: Pacer;
}): Promise<'ok' | 'missing' | 'differs'> => {
  const target = finalPath(opts.dir, opts.sha256);
  if ((await opts.fs.stat(target)) === null) {
    return 'missing';
  }
  const hash = createHash('sha256');
  for await (const chunk of opts.fs.readChunks(target, CHUNK_BYTES)) {
    await opts.pacer.take(chunk.length);
    hash.update(chunk);
  }
  return hash.digest('hex') === opts.sha256 ? 'ok' : 'differs';
};

/**
 * R20 amended (D-S11-17): a file whose stat equals the one a run recorded after hashing it is not read again; any
 * other (never recorded, another size or mtime, `known` null under `--deep`) is re-hashed. `stamp` is the stat taken
 * before the read, the one a run records.
 */
export const checkImage = async (opts: {
  readonly fs: ImageFs;
  readonly dir: string;
  readonly sha256: string;
  readonly pacer: Pacer;
  readonly known: ImageStamp | null;
}): Promise<{
  readonly state: 'ok' | 'missing' | 'differs';
  readonly stamp: ImageStamp | null;
  /** False when the recorded stat was trusted and no byte was read. */
  readonly hashed: boolean;
}> => {
  const stamp = await opts.fs.stat(finalPath(opts.dir, opts.sha256));
  if (stamp === null) {
    return { state: 'missing', stamp, hashed: false };
  }
  if (opts.known?.size === stamp.size && opts.known.mtimeMs === stamp.mtimeMs) {
    return { state: 'ok', stamp, hashed: false };
  }
  return { state: await rehash(opts), stamp, hashed: true };
};

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** The node adapter (Adapter pattern): real files under the data folder. */
export const createNodeImageFs = (): ImageFs => ({
  makeDir: async (path) => {
    await mkdir(path, { recursive: true });
  },
  stat: async (path) => {
    try {
      const { size, mtimeMs } = await stat(path);
      return { size, mtimeMs };
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  },
  writeTmp: async (path, chunks) => {
    const handle = await open(path, 'w');
    try {
      for (const chunk of chunks) {
        await handle.write(chunk);
      }
    } finally {
      await handle.close();
    }
  },
  fsync: async (path) => {
    const handle = await open(path, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  rename: async (from, to) => rename(from, to),
  remove: async (path) => rm(path, { force: true }),
  readChunks: async function* (path, chunkBytes) {
    const handle = await open(path, 'r');
    try {
      const buffer = Buffer.alloc(chunkBytes);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, chunkBytes, null);
        if (bytesRead === 0) {
          return;
        }
        yield Buffer.from(buffer.subarray(0, bytesRead));
      }
    } finally {
      await handle.close();
    }
  },
});

export type MemoryImageFs = ImageFs & {
  readonly files: Map<string, Buffer>;
  readonly ops: string[];
};

/** The memory fake's mtimes: one moves on whenever the file's buffer is another one than at its last read, as a disk's does on a write (a test's `files.set` included); a rename keeps it. */
const createMemoryTimes = (): {
  readonly of: (path: string, bytes: Buffer) => number;
  readonly move: (from: string, to: string, bytes: Buffer) => void;
} => {
  const times = new Map<string, { readonly bytes: Buffer; readonly mtimeMs: number }>();
  const clock = { tick: 0 };
  const of = (path: string, bytes: Buffer): number => {
    const held = times.get(path);
    if (held?.bytes === bytes) {
      return held.mtimeMs;
    }
    clock.tick += 1;
    times.set(path, { bytes, mtimeMs: clock.tick });
    return clock.tick;
  };
  return {
    of,
    move: (from, to, bytes) => {
      times.set(to, { bytes, mtimeMs: of(from, bytes) });
      times.delete(from);
    },
  };
};

/** The memory fake: files in a map, every operation logged as `<op> <path>`, mtimes as createMemoryTimes keeps them. */
export const createMemoryImageFs = (): MemoryImageFs => {
  const files = new Map<string, Buffer>();
  const ops: string[] = [];
  const times = createMemoryTimes();
  return {
    files,
    ops,
    makeDir: async (path) => {
      ops.push(`mkdir ${path}`);
      return Promise.resolve();
    },
    stat: async (path) => {
      ops.push(`stat ${path}`);
      const bytes = files.get(path);
      return Promise.resolve(
        bytes === undefined ? null : { size: bytes.length, mtimeMs: times.of(path, bytes) },
      );
    },
    writeTmp: async (path, chunks) => {
      ops.push(`write ${path}`);
      files.set(path, Buffer.concat(chunks));
      return Promise.resolve();
    },
    fsync: async (path) => {
      ops.push(`fsync ${path}`);
      return Promise.resolve();
    },
    rename: async (from, to) => {
      ops.push(`rename ${from} ${to}`);
      const bytes = files.get(from);
      if (bytes !== undefined) {
        files.set(to, bytes);
        files.delete(from);
        times.move(from, to, bytes);
      }
      return Promise.resolve();
    },
    remove: async (path) => {
      ops.push(`remove ${path}`);
      files.delete(path);
      return Promise.resolve();
    },
    readChunks: async function* (path, chunkBytes) {
      ops.push(`read ${path} ${String(chunkBytes)}`);
      const bytes = files.get(path) ?? Buffer.alloc(0);
      for (let at = 0; at < bytes.length; at += chunkBytes) {
        yield await Promise.resolve(bytes.subarray(at, at + chunkBytes));
      }
    },
  };
};
