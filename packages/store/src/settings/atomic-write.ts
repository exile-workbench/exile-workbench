// settings.json on disk (S5 R22): the settings fs port, its node adapter, and the tmp, fsync, rename write.
// eslint-disable-next-line no-restricted-imports -- packages have no fs adapter: settings.json is read and atomically replaced here only (S5 R22)
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks } from '../deps.ts';

/** The disk the settings file needs. Every call but `readText` throws on failure. */
export type SettingsFs = {
  /** The file's text, or null when it does not exist. */
  readonly readText: (path: string) => string | null;
  readonly writeTmp: (path: string, text: string) => void;
  readonly fsync: (path: string) => void;
  readonly rename: (from: string, to: string) => void;
};

const errorCode = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const refused = (error: string): Result<never, string> => ({ ok: false, error });

export const nodeSettingsFs: SettingsFs = {
  readText: (path) => {
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        return null;
      }
      throw error;
    }
    try {
      // Fatal: a lossy decode would let a non-UTF-8 file load and the next update rewrite its bytes (R23).
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      // The refusal names the path (R23): the message stays without it.
      throw new Error('not valid UTF-8', { cause: error });
    }
  },
  writeTmp: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, 'utf8');
  },
  fsync: (path) => {
    // r+: Windows flushes only a handle opened for writing.
    const fd = openSync(path, 'r+');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  },
  rename: (from, to) => {
    renameSync(from, to);
  },
} as const;

// S5 timers table: a failed rename (a file held by a scanner or editor) is retried 3 times 50 ms apart.
const RENAME_RETRIES = 3;
const RENAME_RETRY_MS = 50;

export type AtomicWrite = {
  readonly path: string;
  readonly text: string;
  readonly fs: SettingsFs;
  readonly clocks: StoreClocks;
};

const wait = async (clocks: StoreClocks, ms: number): Promise<void> =>
  new Promise((resolve) => {
    clocks.setTimeout(resolve, ms);
  });

/** Writes `<path>.tmp`, fsyncs it and renames it over `path`. Resolves once the rename returned, never rejects. */
export const writeAtomic = async ({
  path,
  text,
  fs,
  clocks,
}: AtomicWrite): Promise<Result<true, string>> => {
  const tmp = `${path}.tmp`;
  try {
    fs.writeTmp(tmp, text);
    fs.fsync(tmp);
  } catch (error) {
    return refused(`${tmp}: ${messageOf(error)}`);
  }
  for (let attempt = 0; ; attempt += 1) {
    const renamed = tryRename(fs, tmp, path);
    if (renamed.ok || attempt >= RENAME_RETRIES) {
      return renamed;
    }
    await wait(clocks, RENAME_RETRY_MS);
  }
};

const tryRename = (fs: SettingsFs, from: string, to: string): Result<true, string> => {
  try {
    fs.rename(from, to);
    return { ok: true, value: true };
  } catch (error) {
    return refused(`${from} -> ${to}: ${messageOf(error)}`);
  }
};
