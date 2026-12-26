// The job registry (S10 R1-R5, R16, R20): Registry of every job by name and owner, its presence, exe, state rule and rows.
import { win32 } from 'node:path';
import type { Game, JobRunRow, Result, WorkerRow } from '@exile-workbench/contracts';
import type { JobHistoryPort, JobStatePort } from './child-job.ts';
import type { LineReaderDeps } from './child-lines.ts';
import type { Spawn } from './child.ts';
import type { MonotonicClock } from './clock.ts';
import { checkStateKey } from './durable.ts';
import {
  createChildJob,
  createJob,
  type ChildSpec,
  type InProcessSpec,
  type JobSpec,
  type JobStatus,
  type M2Job,
} from './job.ts';
import type { JobRunDraft } from './run-record.ts';
import type { PresenceState } from './schedule.ts';

/** A worker row: the engine's status, the job kind and the running child's last valid line (R1). */
export type JobRow = JobStatus & Pick<WorkerRow, 'kind' | 'progress'>;

/** `ctx.jobs.state` (R16): the durable state of the calling module's jobs, keys checked before any port call. */
export type JobStateApi = JobStatePort;

/** The `job_runs` port of the registry: rows read carry their id, an append answers it (R20). */
type RegistryHistoryPort = {
  readonly newest: (job: string, n: number) => Result<readonly JobRunRow[], unknown>;
  readonly newestChanged: (job: string) => Result<JobRunRow | null, unknown>;
  readonly append: (row: JobRunDraft) => Promise<Result<{ readonly id: number }, unknown>>;
};

export type JobRegistryDeps = {
  readonly clock: MonotonicClock;
  readonly wallMs: () => number;
  readonly rng: () => number;
  /** `peers.game()` (R4): `running`, and the report's `game` for `pause-while-other-game` only (S28 R7). */
  readonly game: () => { readonly running: boolean | null; readonly game?: Game };
  readonly spawn: Spawn;
  /** The folder of the running bundle, from the composition root (R5). */
  readonly binDir: string;
  readonly history: RegistryHistoryPort;
  readonly state: JobStatePort;
  readonly log: LineReaderDeps['log'];
  /** What a stop aborts an in-process tick's signal with; absent = the signal's own default reason. */
  readonly stopReason?: Error;
};

type FoundJob = {
  readonly job: M2Job;
  readonly owner: string;
  /** The newest row read at define or written since (R20). */
  readonly last: () => JobRunRow | null;
};

export type JobRegistry = {
  readonly define: (module: string, spec: JobSpec) => M2Job;
  readonly stateFor: (module: string) => JobStateApi;
  readonly rows: () => readonly JobRow[];
  readonly find: (name: string) => FoundJob | null;
  readonly stopAll: () => Promise<void>;
};

type Entry = FoundJob & { readonly name: string };

// R4: whatever the report's `game`, only `running` decides.
const presenceOf = (running: boolean | null): PresenceState => {
  if (running === null) {
    return 'unknown';
  }
  return running ? 'running' : 'closed';
};

type Report = ReturnType<JobRegistryDeps['game']>;

/** S28 R7: one overlay runs one game, so a report speaks only of the game it names. */
const otherGamePresence = (game: Game | null, report: Report): PresenceState => {
  if (game === null || report.game === undefined || report.running === null) {
    return 'unknown';
  }
  if (report.game !== game) {
    return report.running ? 'running' : 'closed';
  }
  // The job's own game runs, so the other one does not; the job's game closed says nothing of the other.
  return report.running ? 'closed' : 'unknown';
};

/** The presence a job reads: its game decides only under `pause-while-other-game`. */
const presenceFor = (spec: Pick<JobSpec, 'game' | 'presence'>, report: Report): PresenceState =>
  spec.presence.policy === 'pause-while-other-game'
    ? otherGamePresence(spec.game, report)
    : presenceOf(report.running);

// R5: a bare name is a file in binDir, an absolute path runs as given, any other relative path is a caller's bug.
const resolveExe = (binDir: string, exe: string): string => {
  if (win32.isAbsolute(exe)) {
    return exe;
  }
  if (win32.basename(exe) !== exe) {
    throw new Error(`job exe "${exe}" is neither a bare file name nor an absolute path`);
  }
  return win32.join(binDir, exe);
};

/** The history port one job's engine reads at define and appends to: it keeps the newest row, no read of its own (R20). */
const trackedHistory = (
  history: RegistryHistoryPort,
): { readonly port: JobHistoryPort; readonly last: () => JobRunRow | null } => {
  let last: JobRunRow | null = null;
  const port: JobHistoryPort = {
    newest: (job, n) => {
      const got = history.newest(job, n);
      if (got.ok) {
        last = got.value[0] ?? null;
      }
      return got;
    },
    newestChanged: (job) => history.newestChanged(job),
    append: async (row) => {
      const answer = await history.append(row);
      // A given-up run's append can land after a newer run's (R14): only a newer id replaces `last`.
      if (answer.ok && answer.value.id > (last?.id ?? -1)) {
        last = { id: answer.value.id, ...row };
      }
      return answer;
    },
  };
  return { port, last: () => last };
};

const inProcessJob = (spec: InProcessSpec, deps: JobRegistryDeps): M2Job => {
  const job = createJob(spec, {
    clock: deps.clock,
    wallMs: deps.wallMs,
    rng: deps.rng,
    presence: () => presenceFor(spec, deps.game()),
    state: deps.state,
    log: deps.log,
    ...(deps.stopReason === undefined ? {} : { stopReason: deps.stopReason }),
  });
  // An in-process stop drops the tick at once: nothing to await.
  return {
    ...job,
    stop: async () => {
      job.stop();
      await Promise.resolve();
    },
  };
};

const childJob = (spec: ChildSpec, deps: JobRegistryDeps, history: JobHistoryPort): M2Job =>
  createChildJob(spec, {
    clock: deps.clock,
    wallMs: deps.wallMs,
    rng: deps.rng,
    presence: () => presenceFor(spec, deps.game()),
    state: deps.state,
    history,
    log: deps.log,
    spawn: deps.spawn,
    exe: resolveExe(deps.binDir, spec.command.exe),
  });

/** R16, R3: the rule on the owning module, then the key rule, both before the port sees the call. */
const ownedState = (o: {
  readonly module: string;
  readonly owner: (job: string) => string | null;
  readonly state: JobStatePort;
}): JobStateApi => {
  const check = (job: string, key: string): void => {
    if (o.owner(job) !== o.module) {
      throw new Error(`job "${job}" is not defined by module "${o.module}"`);
    }
    checkStateKey(key);
  };
  return {
    get: (job, key) => {
      check(job, key);
      return o.state.get(job, key);
    },
    put: (job, key, value) => {
      check(job, key);
      o.state.put(job, key, value);
    },
  };
};

const rowOf = (job: M2Job): JobRow => ({
  ...job.status(),
  kind: job.kind,
  progress: job.kind === 'child' ? job.progress() : null,
});

/** One registry per daemon (R2): jobs in definition order, each under the module that defined it. */
export const createJobRegistry = (deps: JobRegistryDeps): JobRegistry => {
  const entries = new Map<string, Entry>();
  const define = (module: string, spec: JobSpec): M2Job => {
    const known = entries.get(spec.name);
    if (known !== undefined) {
      throw new Error(`job "${spec.name}" is already defined by module "${known.owner}"`);
    }
    const tracked = trackedHistory(deps.history);
    const job =
      spec.kind === 'child' ? childJob(spec, deps, tracked.port) : inProcessJob(spec, deps);
    entries.set(spec.name, { name: spec.name, job, owner: module, last: tracked.last });
    return job;
  };
  return {
    define,
    stateFor: (module) =>
      ownedState({ module, owner: (job) => entries.get(job)?.owner ?? null, state: deps.state }),
    rows: () => [...entries.values()].map((e) => rowOf(e.job)),
    find: (name) => {
      const e = entries.get(name);
      return e === undefined ? null : { job: e.job, owner: e.owner, last: e.last };
    },
    stopAll: async () => {
      await Promise.allSettled(
        [...entries.values()].map(async (e) => {
          await e.job.stop();
        }),
      );
    },
  };
};
