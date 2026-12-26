// The daemon's one fs adapter (TS-MOD-28): the disk calls of the start steps, the token file's ACL through a windowless icacls
// (S7 R4, SP2), S46's one windowless tasklist read (is PoB2 running) and S48's one windowless read of a registry value.
// eslint-disable-next-line no-restricted-imports -- the icacls step (S7 R4), S46's tasklist read and S48's registry read are one child each; no child-process runner exists yet to own them
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import type { Result } from '@exile-workbench/contracts';
import { createDisk, type Disk } from '@exile-workbench/pob/disk';

/** The disk calls Path of Building's commands make, and what the daemon alone needs of files and processes. */
export type FsAdapter = Disk & {
  /** Creates an empty file, failing when the path exists. */
  readonly createEmpty: (path: string) => Promise<void>;
  /** Leaves one ACE, `account` full control: the inherited ones and the file's own go. On an empty file: the reset first gives it its folder's rights. */
  readonly restrictToUser: (path: string, account: string) => Promise<void>;
  /** Whether `account`'s own full control is the one ACE of the file, none inherited: one icacls read. */
  readonly isUserAlone: (path: string, account: string) => Promise<boolean>;
  /** The size of a file in bytes (S15a R16). */
  readonly fileSize: (path: string) => Promise<number>;
  /** S46 D-S46-2: whether a process of one of these image names runs (any letter case); a listing that fails throws. */
  readonly processRunning: (imageNames: readonly string[]) => Promise<boolean>;
  /** S48 D-S48-22: a text value of a registry key, in any script, null when the key or the value is absent. */
  readonly registryText: (key: string, name: string, signal: AbortSignal) => Promise<string | null>;
};

// An absolute path, so PATH cannot pick another icacls.
const ICACLS = { exe: 'C:\\Windows\\System32\\icacls.exe', timeoutMs: 10_000 } as const;
// The same for tasklist; its CSV puts each image name first, quoted.
const TASKLIST = 'C:\\Windows\\System32\\tasklist.exe';
const TASKLIST_MS = 10_000;
const CMD = 'C:\\Windows\\System32\\cmd.exe';
const REG = 'C:\\Windows\\System32\\reg.exe';
const REG_MS = 10_000;
/** What may stand in a registry key or a name here: nothing cmd.exe reads as more than text. */
const REG_WORDS = /^[\w .\\-]+$/u;

const errorCode = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

/** The program that reads and sets a file's rights; a test gives one that hangs. */
type RightsTool = { readonly exe: string; readonly timeoutMs: number };

const runRights = async (
  { exe, timeoutMs }: RightsTool,
  args: readonly string[],
): Promise<string> => {
  try {
    const ran = await promisify(execFile)(exe, args, { windowsHide: true, timeout: timeoutMs });
    return ran.stdout;
  } catch (error) {
    if (error instanceof Error && 'killed' in error && error.killed === true) {
      throw new Error(`${exe} gave no answer in ${String(timeoutMs)} ms`, { cause: error });
    }
    throw error;
  }
};

// icacls lists an ACE a line, the first behind the path, then an empty line and its summary.
// yagni: it prints a name in the console's code page, so a letter outside ASCII never matches and each start sets the rights again.
const isUserAlone = async (tool: RightsTool, path: string, account: string): Promise<boolean> => {
  const lines = (await runRights(tool, [path])).split(/\r?\n/u);
  const aces = lines.slice(0, lines.indexOf(''));
  const own = `\\${account}:(F)`.toLowerCase();
  return aces.length === 1 && aces[0]?.trimEnd().toLowerCase().endsWith(own) === true;
};

const restrictToUser = async (tool: RightsTool, path: string, account: string): Promise<void> => {
  // In a folder that hands no rights down Windows gives a new file the login's default ones as its own, and /inheritance:r leaves
  // those (25.12.2026: SYSTEM and Administrators in an elevated login). The reset takes them; it asks for no other switch beside it.
  for (const rights of [['/reset'], ['/inheritance:r', '/grant:r', `${account}:F`]]) {
    await runRights(tool, [path, ...rights]);
  }
};

/**
 * Whether tasklist's CSV lists one of the images, in any letter case. A listing with no process in it is no listing (the probe
 * ran itself): it throws, as a failed run does.
 */
export const isListed = (csv: string, imageNames: readonly string[]): boolean => {
  const images = csv
    .split(/\r?\n/u)
    .map((line) => /^"([^"]+)"/u.exec(line)?.[1]?.toLowerCase())
    .filter((name) => name !== undefined);
  if (images.length === 0) {
    throw new Error('tasklist listed no process');
  }
  const wanted = new Set(imageNames.map((name) => name.toLowerCase()));
  return images.some((name) => wanted.has(name));
};

const processRunning = async (imageNames: readonly string[]): Promise<boolean> => {
  const { stdout } = await promisify(execFile)(TASKLIST, ['/fo', 'csv', '/nh'], {
    windowsHide: true,
    timeout: TASKLIST_MS,
    maxBuffer: 8 * 1024 * 1024,
  });
  return isListed(stdout, imageNames);
};

// reg.exe prints the value as `    <name>    REG_SZ    <text>` and ends with 1 when there is none. It writes the console's
// code page, where a letter that page lacks is a `?`: cmd.exe sets its own hidden console to UTF-8 first.
const registryText = async (
  key: string,
  name: string,
  signal: AbortSignal,
): Promise<string | null> => {
  if (!REG_WORDS.test(key) || !REG_WORDS.test(name)) {
    throw new Error('no name of a registry value');
  }
  const query = `${REG} query "${key}" /v "${name}"`;
  let stdout = '';
  try {
    ({ stdout } = await promisify(execFile)(
      CMD,
      ['/d', '/s', '/c', `"chcp 65001>nul & ${query}"`],
      { windowsHide: true, windowsVerbatimArguments: true, timeout: REG_MS, signal },
    ));
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 1)) {
      throw error;
    }
  }
  return /^ {4}\S.* {4}REG_SZ {4}(.+?)\r?$/mu.exec(stdout)?.[1] ?? null;
};

export const createFsAdapter = (rights: RightsTool = ICACLS): FsAdapter => ({
  ...createDisk(),
  createEmpty: async (path) => writeFile(path, new Uint8Array(0), { flag: 'wx' }),
  restrictToUser: async (path, account) => restrictToUser(rights, path, account),
  isUserAlone: async (path, account) => isUserAlone(rights, path, account),
  fileSize: async (path) => (await stat(path)).size,
  processRunning,
  registryText,
});

/** S6 R14: game-data's synchronous reads of its data folder; an unreadable file is the refusal naming why. */
export const readDataFile = (path: string): Result<Uint8Array, string> => {
  try {
    return { ok: true, value: readFileSync(path) };
  } catch (error) {
    return unreadable(error);
  }
};

const unreadable = (error: unknown): Result<Uint8Array, string> => ({
  ok: false,
  error: describeFsError(error),
});

/** The error's errno code (`EPERM`) or its message: never the data the call carried. */
export const describeFsError = (error: unknown): string =>
  errorCode(error) ?? (error instanceof Error ? error.message : 'unknown error');
