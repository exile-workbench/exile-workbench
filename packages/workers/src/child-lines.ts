// The child line reader (S10 R7): stdout lines to progress, stderr lines to the daemon log and a tail ring, every line bounded.
import { parseJsonText, parseProgressLine, type ProgressLine } from '@exile-workbench/contracts';

/** The fields of one log call. */
export type LineFields = Readonly<Record<string, unknown>>;

/** The daemon log the reader writes to. */
type LineLog = {
  readonly info: (fields: LineFields) => void;
  readonly warn: (fields: LineFields) => void;
  readonly error: (fields: LineFields) => void;
};

export type LineReaderDeps = { readonly job: string; readonly log: LineLog };

/** Fed the child's output chunks; answers the last valid progress and the stderr tail. */
export type LineReader = {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
  readonly end: () => void;
  readonly progress: () => ProgressLine | null;
  readonly tail: () => string;
};

const MAX_LINE = 2000;
const TAIL_LINES = 100;
const FORWARD_CAP = 1000;

type Splitter = { readonly push: (chunk: string) => void; readonly flush: () => void };

// One extra character is held so a trailing `\r` of a 2,000-character line can be dropped before the cut.
const HOLD = MAX_LINE + 1;

const finish = (raw: string): string =>
  (raw.endsWith('\r') ? raw.slice(0, -1) : raw).slice(0, MAX_LINE).replaceAll('\u0000', '\uFFFD');

// Splits chunks on `\n`. The held partial line never grows past HOLD: the rest up to its newline is dropped (edge "floods stdout").
const createSplitter = (onLine: (line: string) => void): Splitter => {
  let held = '';
  let open = false;
  const take = (chunk: string, from: number, to: number): void => {
    const room = HOLD - held.length;
    if (room > 0) {
      held += chunk.slice(from, Math.min(to, from + room));
    }
  };
  return {
    push: (chunk) => {
      let from = 0;
      let nl = chunk.indexOf('\n', from);
      while (nl !== -1) {
        take(chunk, from, nl);
        onLine(finish(held));
        held = '';
        open = false;
        from = nl + 1;
        nl = chunk.indexOf('\n', from);
      }
      take(chunk, from, chunk.length);
      open = open || from < chunk.length;
    },
    flush: () => {
      if (open) {
        onLine(finish(held));
      }
      held = '';
      open = false;
    },
  };
};

type Level = keyof LineLog;

// A JSON object with a numeric `level`: 40 warn, 50 and above error, anything else info.
const levelOf = (line: string): Level => {
  const parsed = parseJsonText(line);
  if (
    !parsed.ok ||
    typeof parsed.value !== 'object' ||
    parsed.value === null ||
    !('level' in parsed.value)
  ) {
    return 'info';
  }
  const { level } = parsed.value;
  if (typeof level !== 'number') {
    return 'info';
  }
  if (level >= 50) {
    return 'error';
  }
  return level === 40 ? 'warn' : 'info';
};

const createProgress = (
  deps: LineReaderDeps,
): { readonly onLine: (line: string) => void; readonly last: () => ProgressLine | null } => {
  let last: ProgressLine | null = null;
  let bad = 0;
  return {
    onLine: (line) => {
      const parsed = parseProgressLine(line);
      if (parsed !== null) {
        last = parsed;
        return;
      }
      bad += 1;
      // R7: one job.protocol warn per run, the first bad line.
      if (bad === 1) {
        deps.log.warn({ job: deps.job, code: 'job.protocol', line });
      }
    },
    last: () => last,
  };
};

const createStderr = (
  deps: LineReaderDeps,
): { readonly onLine: (line: string) => void; readonly tail: () => string } => {
  const ring: string[] = [];
  let forwarded = 0;
  return {
    onLine: (line) => {
      ring.push(line);
      if (ring.length > TAIL_LINES) {
        ring.shift();
      }
      if (forwarded < FORWARD_CAP) {
        forwarded += 1;
        deps.log[levelOf(line)]({ job: deps.job, line });
      } else if (forwarded === FORWARD_CAP) {
        forwarded += 1;
        deps.log.warn({ job: deps.job, code: 'job.log-capped' });
      }
    },
    tail: () => ring.join('\n'),
  };
};

/** Builds the reader for one run of a child (S10 R7). */
export const createLineReader = (deps: LineReaderDeps): LineReader => {
  const progress = createProgress(deps);
  const stderr = createStderr(deps);
  const out = createSplitter(progress.onLine);
  const err = createSplitter(stderr.onLine);
  return {
    stdout: out.push,
    stderr: err.push,
    end: () => {
      out.flush();
      err.flush();
    },
    progress: progress.last,
    tail: stderr.tail,
  };
};
