// Node ArchiveFs (S5 R8, R10, R21): the archive port over `<dataDir>/archive/poe2`, one append handle per open day file.
// eslint-disable-next-line no-restricted-imports -- the archive's node adapter is the store's one door to its JSONL files (S5 R8, R21)
import { mkdir, open, readdir, stat, statfs, type FileHandle } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import type { ArchiveFs, ArchiveStat } from './port.ts';

const fsError = (code: string, detail: string): Error =>
  Object.assign(new Error(`${code}: ${detail}`), { code });

/** Reads up to `length` bytes from `offset`, fewer at the end of the file. */
const readAt = async (handle: FileHandle, offset: number, length: number): Promise<Uint8Array> => {
  const buffer = new Uint8Array(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, offset + filled);
    if (bytesRead === 0) {
      break;
    }
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
};

const withHandle = async <T>(
  path: string,
  flags: string,
  fn: (handle: FileHandle) => Promise<T>,
): Promise<T> => {
  const handle = await open(path, flags);
  try {
    return await fn(handle);
  } finally {
    await handle.close();
  }
};

const statFile = async (path: string): Promise<ArchiveStat> => {
  const { size } = await stat(path);
  if (size === 0) {
    return { size, lastByte: null };
  }
  const last = await withHandle(path, 'r', async (handle) => readAt(handle, size - 1, 1));
  return { size, lastByte: last[0] ?? null };
};

const listFiles = async (path: string): Promise<readonly string[]> => {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
};

/** The archive port over `root` (`<dataDir>/archive/poe2`). Stream folders are created on first append. */
export const createNodeArchiveFs = (root: string): ArchiveFs => {
  const base = resolve(root);
  const handles = new Map<string, Promise<FileHandle>>();

  // A path is `<stream>/<day>.jsonl` or `<stream>`: anything resolving outside the root is refused.
  const pathOf = (file: string): string => {
    const path = resolve(base, file);
    const inside = relative(base, path);
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
      throw fsError('EINVAL', `${file} is outside the archive root`);
    }
    return path;
  };

  const appendHandle = async (file: string): Promise<FileHandle> => {
    const held = handles.get(file);
    if (held !== undefined) {
      return held;
    }
    const path = pathOf(file);
    const opening = mkdir(dirname(path), { recursive: true }).then(async () => open(path, 'a'));
    handles.set(file, opening);
    opening.catch(() => handles.delete(file));
    return opening;
  };

  return {
    stat: async (file) => statFile(pathOf(file)),
    append: async (file, bytes) => {
      const handle = await appendHandle(file);
      await handle.appendFile(bytes);
    },
    fsync: async (file) => {
      const held = handles.get(file);
      if (held !== undefined) {
        await (await held).sync();
        return;
      }
      // No append handle: 'r+' opens an existing file writable (Windows needs it to flush) and rejects ENOENT.
      await withHandle(pathOf(file), 'r+', async (handle) => handle.sync());
    },
    list: async (dir) => listFiles(pathOf(dir)),
    readRange: async (file, offset, length) =>
      withHandle(pathOf(file), 'r', async (handle) => readAt(handle, offset, length)),
    freeBytes: async () => {
      await mkdir(base, { recursive: true });
      const volume = await statfs(base);
      return volume.bavail * volume.bsize;
    },
    close: async (file) => {
      const held = handles.get(file);
      if (held === undefined) {
        return;
      }
      handles.delete(file);
      await (await held).close();
    },
  };
};
