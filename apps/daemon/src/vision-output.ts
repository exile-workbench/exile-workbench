// What one run of the vision program said: its whole stdout as the read lines and the window's height, or the reason there is none: outputOf, checkRefusal.
import { parseJson } from '@exile-workbench/contracts';
import {
  VisionProgramLineSchema,
  type VisionBand,
  type VisionNotSureReason,
  type VisionOcrLine,
  type VisionProgramLine,
} from '@exile-workbench/contracts/vision';

/** No read. `detail` says why for the log: the program's own words or ours, never a line of the screen. */
export type ReadRefusal = {
  readonly ok: false;
  readonly reason: VisionNotSureReason;
  readonly detail: string;
};

export type ScreenRead =
  | {
      readonly ok: true;
      readonly lines: readonly VisionOcrLine[];
      /** The reward panel's place read once more, enlarged; its lines stand in `lines` too, as the whole picture gave them. */
      readonly panel: readonly VisionOcrLine[];
      /** The rows of that panel by their parchment, read or not. */
      readonly bands: readonly VisionBand[];
      readonly height: number;
    }
  | ReadRefusal;

/** The program's refusals a player can act on; every other code is a program that did not work. */
const PLAYER_REASONS = ['not-in-front', 'bad-picture', 'no-english-ocr'] as const;

export const failed = (detail: string): ReadRefusal => ({
  ok: false,
  reason: 'reader-failed',
  detail,
});

const parseLine = (line: string) => parseJson(line, VisionProgramLineSchema, 'VisionProgramLine');

/** Every line of the output parsed; null when one of them is no line of the contract. */
const parsedLines = (stdout: string): readonly VisionProgramLine[] | null => {
  const texts = stdout.split('\n');
  // What stands after the last line end: nothing, or a line the program did not finish.
  const whole = texts.at(-1) === '' ? texts.slice(0, -1) : texts;
  const lines = whole.map(parseLine).filter((line) => line.ok);
  return lines.length === whole.length ? lines.map((line) => line.value) : null;
};

/** The last line decides: `done` after nothing but read lines, or the program's error. */
const readOf = (lines: readonly VisionProgramLine[], code: number): ScreenRead => {
  const last = lines.at(-1);
  if (last !== undefined && 'error' in last) {
    const reason = PLAYER_REASONS.find((known) => known === last.error) ?? 'reader-failed';
    return { ok: false, reason, detail: `${last.error}: ${last.detail}` };
  }
  const read = lines.slice(0, -1).filter((line) => 'words' in line);
  return last !== undefined && 'done' in last && code === 0 && read.length === lines.length - 1
    ? {
        ok: true,
        lines: read.filter(({ panel }) => panel !== true),
        panel: read.filter(({ panel }) => panel === true),
        // Absent = the program saw no row: another game, or no open panel.
        bands: last.rows ?? [],
        height: last.h,
      }
    : failed(`the output has no single end, exit code ${String(code)}`);
};

/** The answer of a program that ended by itself with `code`. */
export const outputOf = (stdout: string, code: number): ScreenRead => {
  const lines = parsedLines(stdout);
  return lines === null
    ? failed('a line of the output is none of the contract')
    : readOf(lines, code);
};

/** The last whole line so far, null when it is none or none of the contract's. */
const lastLine = (stdout: string): VisionProgramLine | null => {
  const [last = ''] = stdout.endsWith('\n') ? stdout.split('\n').slice(-2) : [];
  const parsed = parseLine(last);
  return parsed.ok ? parsed.value : null;
};

/** With `--keep-unsure`: the read the program waits for the verdict on, null while it has not come to that. */
export const awaitingVerdict = (stdout: string): ScreenRead | null => {
  const last = lastLine(stdout);
  if (last !== null && 'done' in last) {
    return outputOf(stdout, 0);
  }
  return last !== null && 'error' in last && last.error === 'bad-picture'
    ? outputOf(stdout, 1)
    : null;
};

/** `--check`: null when the recogniser is there, else why not. */
export const checkRefusal = (stdout: string, code: number): ReadRefusal | null => {
  const lines = parsedLines(stdout);
  if (lines?.length === 1 && lines.every((line) => 'ready' in line)) {
    return null;
  }
  const read = outputOf(stdout, code);
  return read.ok ? failed('--check answered a read') : read;
};
