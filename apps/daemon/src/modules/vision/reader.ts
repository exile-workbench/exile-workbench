// The vision program's runs (S39 R4, R20, R21): one windowless child per read over S10's child runner, ended after 3000 ms, by its request's abort, by the next read and by the daemon's stop: createReader.
import type { Game, Result } from '@exile-workbench/contracts';
import { runChild, type ChildRun, type LineReader, type Spawn } from '@exile-workbench/workers';
import type { BaseContext } from '../../define-module.ts';
import {
  awaitingVerdict,
  checkRefusal,
  failed,
  outputOf,
  type ReadRefusal,
  type ScreenRead,
} from '../../vision-output.ts';

const TIMEOUT_MS = 3000;
/** A full screen of text is some 50 kB; past this the program is not the one we know. */
const MAX_OUTPUT = 2 ** 20;

type ReaderDeps = {
  readonly spawn: Spawn;
  readonly exe: string;
  readonly clock: Pick<BaseContext['clock'], 'monoMs' | 'setTimer'>;
  readonly log: Parameters<typeof runChild>[0]['log'];
};

type Output = LineReader & { readonly text: () => string | null };

/** The child's whole stdout, null past MAX_OUTPUT, `hear` told of it as it grows. stderr is dropped unread: a panic's text may quote the screen (R23). */
const createOutput = (hear: (text: string) => void): Output => {
  let held = '';
  return {
    stdout: (chunk) => {
      held = held.length > MAX_OUTPUT ? held : held + chunk;
      hear(held);
    },
    stderr: () => undefined,
    end: () => undefined,
    progress: () => null,
    tail: () => '',
    text: () => (held.length > MAX_OUTPUT ? null : held),
  };
};

const REPLACED: ReadRefusal = {
  ok: false,
  reason: 'replaced',
  detail: 'ended for a newer read, a caller that left or the stop',
} as const;
const TIMED_OUT: ReadRefusal = {
  ok: false,
  reason: 'timed-out',
  detail: 'no answer in 3000 ms',
} as const;

type Finished = { readonly ok: true; readonly text: string; readonly code: number } | ReadRefusal;

/** How the child ended, as an answer: its output only when it ended by itself. */
const finishedOf = ({ ending }: Awaited<ChildRun['done']>, text: string | null): Finished => {
  switch (ending.kind) {
    case 'spawn-failed':
      return failed(`the program did not start: ${ending.error}`);
    case 'killed':
      return ending.by === 'timeout' ? TIMED_OUT : REPLACED;
    case 'exited':
      return text === null ? failed('too much output') : { ok: true, text, code: ending.code };
  }
};

type ReadJob<T> = {
  readonly game: Game;
  readonly gone: AbortSignal;
  /** Called once: with the keeping on, while the program still holds the picture. */
  readonly decide: (read: ScreenRead) => T;
  /** R24: where a picture may be kept and for which decision; null = none is. */
  readonly keep: {
    readonly dataDir: string;
    readonly isWanted: (decided: T) => boolean;
  } | null;
};

/** The call comes from the child's stdout, where a throw would end the daemon: it waits for `of`. */
const attempt = <T>(decide: () => T): Result<T, Error> => {
  let made: Result<T, Error>;
  try {
    made = { ok: true, value: decide() };
  } catch (error) {
    made = { ok: false, error: error instanceof Error ? error : new Error(String(error)) };
  }
  return made;
};

/** The verdict on one read: `hear` answers the line to say the first time the program waits for it. */
const createVerdict = <T>({ decide, keep }: ReadJob<T>) => {
  let decided: Result<T, Error> | null = null;
  return {
    hear: (stdout: string): string | null => {
      const read = keep === null || decided !== null ? null : awaitingVerdict(stdout);
      if (keep === null || read === null) {
        return null;
      }
      decided = attempt(() => decide(read));
      return decided.ok && keep.isWanted(decided.value) ? 'keep\n' : 'drop\n';
    },
    /** What was decided for the verdict, however the program ended after it, else the decision over the whole run. A replaced read stays replaced (R4). */
    of: (finished: Finished): T => {
      if (decided === null || (!finished.ok && finished.reason === 'replaced')) {
        return decide(finished.ok ? outputOf(finished.text, finished.code) : finished);
      }
      if (!decided.ok) {
        throw decided.error;
      }
      return decided.value;
    },
    /** R24: true when the picture asked for may not be there. */
    isKeepLost: (finished: Finished): boolean => {
      if (finished.ok) {
        return finished.text.includes('"keep-failed"');
      }
      return decided?.ok === true && keep?.isWanted(decided.value) === true;
    },
  };
};

type ChildJob = {
  readonly args: readonly string[];
  readonly gone: AbortSignal;
  /** The line to say after what was heard so far, null for none; absent = the child has no stdin. */
  readonly hear?: (stdout: string) => string | null;
};

export type Reader = {
  /** Reads the game's window once and decides. A newer read or the abort ends it. */
  readonly read: <T>(job: ReadJob<T>) => Promise<T>;
  /** R8: is the English recogniser on this PC; null = yes, else why not. */
  readonly check: () => Promise<ReadRefusal | null>;
  readonly stop: () => Promise<void>;
};

const startChild = (deps: ReaderDeps, { args, hear }: ChildJob) => {
  const output = createOutput((text) => {
    const line = hear?.(text) ?? null;
    if (line !== null) {
      child.say(line);
    }
  });
  const child = runChild({
    spawn: deps.spawn,
    exe: deps.exe,
    command: { exe: deps.exe, args: () => args, timeoutMs: TIMEOUT_MS },
    job: 'vision',
    clock: { now: deps.clock.monoMs, setTimer: deps.clock.setTimer },
    // The read is asked for while the game runs: its presence never ends the child.
    presence: () => 'unknown',
    policy: 'ignore',
    lines: output,
    log: deps.log,
    ...(hear === undefined ? {} : { stdin: 'pipe' }),
  });
  return { child, output };
};

export const createReader = (deps: ReaderDeps): Reader => {
  const running = new Set<ChildRun>();
  const endAll = (by: 'owner' | 'shutdown'): void => {
    for (const child of running) {
      child.cancel(by);
    }
  };
  const run = async (job: ChildJob): Promise<Finished> => {
    const { child, output } = startChild(deps, job);
    const abort = (): void => {
      child.cancel('owner');
    };
    running.add(child);
    job.gone.addEventListener('abort', abort, { once: true });
    const result = await child.done;
    job.gone.removeEventListener('abort', abort);
    running.delete(child);
    return finishedOf(result, output.text());
  };
  return {
    read: async (job) => {
      const { game, gone, keep } = job;
      // R4: the older press's child ends before the newer one starts.
      endAll('owner');
      if (gone.aborted) {
        return job.decide(REPLACED);
      }
      const verdict = createVerdict(job);
      const finished = await run(
        keep === null
          ? { args: ['--game', game], gone }
          : {
              args: ['--game', game, '--keep-unsure', keep.dataDir],
              gone,
              hear: verdict.hear,
            },
      );
      if (verdict.isKeepLost(finished)) {
        deps.log.warn({ event: 'vision.keep-failed' });
      }
      return verdict.of(finished);
    },
    check: async () => {
      const finished = await run({ args: ['--check'], gone: new AbortController().signal });
      return finished.ok ? checkRefusal(finished.text, finished.code) : finished;
    },
    stop: async () => {
      const closed = [...running].map(async (child) => child.closed);
      endAll('shutdown');
      await Promise.all(closed);
    },
  };
};
