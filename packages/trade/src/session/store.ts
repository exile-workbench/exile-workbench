// S3 R27: <dir>\poesessid.dpapi, written through a verified tmp file and decrypted on every read. S27 R20: one tmp name per save, a dead process's tmp files swept at open.
// Nothing here logs, and no failure carries the value or a caught message: only a rule name.
// eslint-disable-next-line no-restricted-imports -- packages have no fs adapter: the trade module owns the session file here only (S3 R27)
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
// eslint-disable-next-line no-restricted-imports -- S27 R20: the sweep is done before the store is handed out, so it is synchronous
import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';
import { sessionValueProblem } from './rules.ts';
import type { Dpapi, SessionSource } from './types.ts';

/** The session store's file name in its folder (S3 R27). */
export const SESSION_FILE = 'poesessid.dpapi';
/** The one tmp name of every save before S27 (R20). */
const FIXED_TMP = `${SESSION_FILE}.tmp`;
const TMP_PATTERN = /^poesessid\.dpapi\.(\d+)-\d+\.tmp$/;

// eslint-disable-next-line no-restricted-syntax -- S27 R20: the tmp counter is one per process, or two stores on one folder write one tmp file
let savesStarted = 0;

const nextTmp = (pid: number): string => {
  savesStarted += 1;
  return `${SESSION_FILE}.${String(pid)}-${String(savesStarted)}.tmp`;
};

export type SessionStoreOptions = {
  readonly dir: string;
  readonly dpapi: Dpapi;
  /** Absent = this process's. */
  readonly pid?: number;
  /** Absent = the operating system's answer. */
  readonly isAlive?: (pid: number) => boolean;
  /**
   * The caller holds the folder's daemon.lock. Only a daemon holding it ever saved under the fixed tmp name of the
   * versions before S27, so with the lock held here no live save can hold that file and it is swept. Absent = kept.
   */
  readonly holdsFolder?: true;
};

/** `rule` is an R4 rule, `write` (protect or disk failed) or `verify` (the read-back differed). */
type SessionSaveError = { readonly rule: string };

export type SessionStore = {
  readonly save: (value: string) => Promise<Result<void, SessionSaveError>>;
  readonly source: SessionSource;
};

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

const removeTmp = async (path: string): Promise<void> => {
  try {
    await unlink(path);
  } catch {
    // The tmp file may not exist or be removable: the old file is untouched either way.
  }
};

const refused = (rule: string): Result<void, SessionSaveError> => ({ ok: false, error: { rule } });

const writeVerified = async (
  dpapi: Dpapi,
  paths: { readonly file: string; readonly tmp: string },
  plain: Uint8Array,
): Promise<Result<void, SessionSaveError>> => {
  try {
    // flush: the bytes reach the disk before the rename, so a power cut never leaves an empty file.
    await writeFile(paths.tmp, dpapi.protect(plain), { flush: true });
    const back = dpapi.unprotect(await readFile(paths.tmp));
    if (back === null || !sameBytes(back, plain)) {
      await removeTmp(paths.tmp);
      return refused('verify');
    }
    await rename(paths.tmp, paths.file);
    return { ok: true, value: undefined };
  } catch {
    // The caught error may quote the value (a binding's message): it is dropped, only the rule leaves.
    await removeTmp(paths.tmp);
    return refused('write');
  }
};

const missing = (): Result<string, 'missing'> => ({ ok: false, error: 'missing' });

const decrypt = async (dpapi: Dpapi, file: string): Promise<Result<string, 'missing'>> => {
  try {
    const plain = dpapi.unprotect(await readFile(file));
    return plain === null
      ? missing()
      : { ok: true, value: new TextDecoder('utf-8', { fatal: true }).decode(plain) };
  } catch {
    // Absent, unreadable or undecryptable all read as missing (R27); the message may hold the value.
    return missing();
  }
};

// A signal 0 tests the process without touching it; EPERM is a live process of another user.
const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : undefined;
    return code === 'EPERM';
  }
};

const namesIn = (dir: string): readonly string[] => {
  const names: string[] = [];
  try {
    names.push(...readdirSync(dir));
  } catch {
    // Best effort: an absent or unreadable folder has nothing to sweep.
    names.length = 0;
  }
  return names;
};

// R20: a crashed save leaves no encrypted copy of the value behind. Best effort, nothing is logged.
const sweepTmp = (dir: string, isDead: (name: string) => boolean): void => {
  for (const name of namesIn(dir).filter(isDead)) {
    try {
      unlinkSync(join(dir, name));
    } catch {
      // A held or replaced file stays: the next open tries again.
    }
  }
};

export const createSessionStore = ({
  dir,
  dpapi,
  pid = process.pid,
  isAlive = processAlive,
  holdsFolder,
}: SessionStoreOptions): SessionStore => {
  const file = join(dir, SESSION_FILE);
  sweepTmp(dir, (name) => {
    const other = TMP_PATTERN.exec(name)?.[1];
    return other === undefined
      ? holdsFolder === true && name === FIXED_TMP
      : Number(other) !== pid && !isAlive(Number(other));
  });
  // One save at a time through one store; saves of two stores differ in their tmp names. `writeVerified` never rejects.
  let chain: Promise<unknown> = Promise.resolve();
  return {
    save: async (value) => {
      const problem = sessionValueProblem(value);
      if (problem !== null) {
        return refused(problem);
      }
      const plain = new TextEncoder().encode(value);
      const run = chain.then(async () =>
        writeVerified(dpapi, { file, tmp: join(dir, nextTmp(pid)) }, plain),
      );
      chain = run;
      return run;
    },
    source: async () => decrypt(dpapi, file),
  };
};
