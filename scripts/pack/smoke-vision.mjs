// The smoke of the packed screen reader (S39 R25): the exe is the file its hash names, as the daemon's own check sees it, and it reads the drawn list from a picture file, no window pictured. A PC without the English recogniser did not run it. Exports smokeVision, DidNotRun.
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, URL } from 'node:url';
import { outputOf } from '../../apps/daemon/src/vision-output.ts';
import { findProgram } from '../../apps/daemon/src/vision-program.ts';

/** The check could not run on this PC: the pack exits 2, never 0. */
export class DidNotRun extends Error {}

const PICTURE = fileURLToPath(
  new URL('../../packages/contracts/fixtures/vision/list-drawn.png', import.meta.url),
);
const WITHIN_MS = 60_000;

/** @typedef {{ readonly stdout: string, readonly status: number | null }} Ran */

/** @param {string} exe @returns {Ran} */
const readPicture = (exe) =>
  spawnSync(exe, ['--image', PICTURE], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: WITHIN_MS,
    cwd: tmpdir(),
  });

/** @param {string} daemonDir The packed daemon's folder. @param {(exe: string) => Ran} [run] */
export const smokeVision = (daemonDir, run = readPicture) => {
  const program = findProgram(daemonDir, (path) => ({ ok: true, value: readFileSync(path) }));
  if (!program.ok) {
    throw new Error(program.error);
  }
  const { stdout, status } = run(program.value);
  const read = outputOf(stdout, status ?? -1);
  if (!read.ok) {
    const why = `ew-vision.exe did not read the drawn list: ${read.detail}`;
    throw read.reason === 'no-english-ocr' ? new DidNotRun(why) : new Error(why);
  }
  if (read.lines.length === 0) {
    throw new Error('ew-vision.exe read no line of the drawn list');
  }
  console.log(`smoke: ew-vision.exe read ${String(read.lines.length)} lines of the drawn list`);
};
