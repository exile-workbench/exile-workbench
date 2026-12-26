// The run record of a child job (S10 R8, R9): how a run ended, mapped to its outcome and its `job_runs` draft. Pure.
import type { Game } from '@exile-workbench/contracts';

export type Trigger = 'schedule' | 'catch-up' | 'run-now';

export type StoppedBy = 'owner' | 'timeout' | 'shutdown' | 'game';

/** The one way a run ended (R8). A killed ending carries no exit code: libuv's kill reads as exit 1. */
export type Ending =
  | { readonly kind: 'exited'; readonly code: number }
  | { readonly kind: 'killed'; readonly by: StoppedBy }
  | { readonly kind: 'spawn-failed'; readonly error: string };

type RunOutcome = 'changed' | 'failed' | 'yielded';

/** The spec's `JobRunRow` without `id`: the store's insert answers the id. */
export type JobRunDraft = {
  readonly job: string;
  readonly game: Game | null;
  readonly trigger: Trigger;
  readonly pid: number | null;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly outcome: RunOutcome;
  readonly exitCode: number | null;
  readonly stoppedBy: StoppedBy | null;
  readonly error: string | null;
  readonly progress: { readonly n: number; readonly m: number } | null;
  readonly logTail: string;
};

/** R9: exit 0 changed, any other exit failed (2 = did not run, never a pass), a timeout failed, other kills yielded. */
export const outcomeOf = (ending: Ending): RunOutcome => {
  switch (ending.kind) {
    case 'exited':
      return ending.code === 0 ? 'changed' : 'failed';
    case 'spawn-failed':
      return 'failed';
    case 'killed':
      return ending.by === 'timeout' ? 'failed' : 'yielded';
  }
};

type EndingFields = Pick<JobRunDraft, 'exitCode' | 'stoppedBy' | 'error'>;

// R8: stopped_by comes from the runner's reason alone, a killed child's exit code is never read.
const endingFields = (ending: Ending): EndingFields => {
  switch (ending.kind) {
    case 'exited':
      return { exitCode: ending.code, stoppedBy: null, error: null };
    case 'killed':
      return { exitCode: null, stoppedBy: ending.by, error: null };
    case 'spawn-failed':
      return { exitCode: null, stoppedBy: null, error: ending.error };
  }
};

export const buildRunDraft = (o: {
  readonly job: string;
  readonly game: Game | null;
  readonly trigger: Trigger;
  readonly pid: number | null;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly ending: Ending;
  readonly progress: { readonly n: number; readonly m: number } | null;
  readonly logTail: string;
}): JobRunDraft => {
  const { exitCode, stoppedBy, error } = endingFields(o.ending);
  return {
    job: o.job,
    game: o.game,
    trigger: o.trigger,
    // A child that never started has no pid (R9), whatever the caller holds.
    pid: o.ending.kind === 'spawn-failed' ? null : o.pid,
    startedAt: o.startedAt,
    endedAt: o.endedAt,
    outcome: outcomeOf(o.ending),
    exitCode,
    stoppedBy,
    error,
    progress: o.progress,
    logTail: o.logTail,
  };
};
