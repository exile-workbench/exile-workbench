// The vision program on this PC (S39 R20): ew-vision.exe beside the daemon, run only when it is the file its sha256 file names; outside the module because the build writes both: PROGRAM, PROGRAM_HASH, findProgram.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';

export const PROGRAM = 'ew-vision.exe';
/** The exe's sha256 as 64 lower-case hex, written beside it by the build that ships it (as `node.sha256` is). */
export const PROGRAM_HASH = 'ew-vision.sha256';

export type ReadFile = (path: string) => Result<Uint8Array, string>;

/** The program's full path, or why the module is off. The hash beside the exe finds a damaged or a half-updated copy; it does not stop someone who can write both files. */
export const findProgram = (binDir: string, read: ReadFile): Result<string, string> => {
  const exe = join(binDir, PROGRAM);
  const bytes = read(exe);
  if (!bytes.ok) {
    return { ok: false, error: `${PROGRAM} cannot be read: ${bytes.error}` };
  }
  const expected = read(join(binDir, PROGRAM_HASH));
  if (!expected.ok) {
    return { ok: false, error: `${PROGRAM_HASH} cannot be read: ${expected.error}` };
  }
  const actual = createHash('sha256').update(bytes.value).digest('hex');
  return new TextDecoder().decode(expected.value).trim() === actual
    ? { ok: true, value: exe }
    : { ok: false, error: `${PROGRAM} is not the file ${PROGRAM_HASH} names` };
};
