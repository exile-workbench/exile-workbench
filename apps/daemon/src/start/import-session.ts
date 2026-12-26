// `daemon --import-session <file> [--replace]` (S27 R19): the user's cookie file read once into the DPAPI session store. One JSON line on stdout, exit 0, 1 (refused) or 2 (did not run); neither the value nor a caught message leaves it.
import { join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';
import { createSessionStore, SESSION_FILE, type Dpapi } from '@exile-workbench/trade';
import { createFsAdapter } from '../adapters/fs.ts';
import { attempt } from './attempt.ts';

/** R19: the most bytes of the cookie file read. */
const MAX_BYTES = 4096;

export type ImportSessionOptions = {
  readonly file: string;
  readonly replace: boolean;
  readonly dataDir: string;
  readonly dpapi: () => Dpapi;
  readonly io: { readonly stdout: (text: string) => void };
};

type ExitCode = 0 | 1 | 2;

/** Why nothing was imported: `refused` = exit 1, `not-run` = exit 2. `rule` names the rule, never a value. */
type Failure = { readonly kind: 'refused' | 'not-run'; readonly rule: string };
type Step<T> = Result<T, Failure>;

const refused = <T>(rule: string): Step<T> => ({ ok: false, error: { kind: 'refused', rule } });

const notRun = <T>(rule: string): Step<T> => ({ ok: false, error: { kind: 'not-run', rule } });

/** The step's value, or exit 2 with `rule` when it throws: the caught message may quote the value. */
const orNotRun = async <T>(rule: string, read: () => T | Promise<T>): Promise<Step<T>> => {
  const step = await attempt(rule, read);
  return step.ok ? step : notRun(step.error.rule);
};

// R19: at most 4096 bytes of UTF-8, a byte order mark and one trailing CR LF or LF dropped. The store's save checks the value rule (S3 R4).
const textOf = (bytes: Uint8Array): Step<string> => {
  if (bytes.length > MAX_BYTES) {
    return refused('too-large');
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ok: true, value: text.replace(/\r?\n$/u, '') };
  } catch {
    return refused('character');
  }
};

const importValue = async (o: ImportSessionOptions): Promise<Step<undefined>> => {
  const fs = createFsAdapter();
  const folder = await orNotRun('data-dir', async () => fs.kind(o.dataDir));
  if (!folder.ok || folder.value !== 'dir') {
    return notRun('data-dir');
  }
  const dpapi = await orNotRun('dpapi', o.dpapi);
  if (!dpapi.ok) {
    return dpapi;
  }
  const bytes = await orNotRun('file', async () => fs.readRange(o.file, 0, MAX_BYTES + 1));
  if (!bytes.ok) {
    return bytes;
  }
  const value = textOf(bytes.value);
  if (!value.ok) {
    return value;
  }
  const stored = await orNotRun('data-dir', async () => fs.kind(join(o.dataDir, SESSION_FILE)));
  if (!stored.ok) {
    return stored;
  }
  if (stored.value !== 'absent' && !o.replace) {
    return refused('session-exists');
  }
  const saved = await createSessionStore({ dir: o.dataDir, dpapi: dpapi.value }).save(value.value);
  return saved.ok ? { ok: true, value: undefined } : refused(saved.error.rule);
};

/** Imports the file's value and answers the process exit code. */
export const runImportSession = async (o: ImportSessionOptions): Promise<ExitCode> => {
  const done = await importValue(o);
  o.io.stdout(`${JSON.stringify(done.ok ? { ok: true } : { ok: false, rule: done.error.rule })}\n`);
  if (done.ok) {
    return 0;
  }
  return done.error.kind === 'refused' ? 1 : 2;
};
