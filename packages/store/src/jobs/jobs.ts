// The jobs store (S10 R5, R10, R16): one facade over the job_runs writes and reads and the job_state put and get, the Store's `jobs` member.
import type Database from 'better-sqlite3';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { Writer } from '../writer/writer.ts';
import { createJobRuns, type JobRuns } from './runs.ts';
import { createJobState, type JobState } from './state.ts';

export type JobsStoreDeps = {
  /** The Store's gated writer: a write after close answers the closed refusal (S5 R18). */
  readonly writer: Writer;
  /** The main-thread read connection (S5 R25). */
  readonly readDb: Database.Database;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** S5 R25: times each read. Untimed when absent. */
  readonly timed?: <T>(name: string, read: () => T) => T;
};

export type JobsStore = {
  readonly insertRun: JobRuns['insertRun'];
  readonly newestRuns: JobRuns['newestRuns'];
  readonly newestChanged: JobRuns['newestChanged'];
  readonly runsPage: JobRuns['runsPage'];
  readonly getState: JobState['get'];
  readonly putState: JobState['put'];
};

export const createJobsStore = (deps: JobsStoreDeps): JobsStore => {
  const runs = createJobRuns(deps);
  const state = createJobState(deps);
  return {
    insertRun: runs.insertRun,
    newestRuns: runs.newestRuns,
    newestChanged: runs.newestChanged,
    runsPage: runs.runsPage,
    getState: state.get,
    putState: state.put,
  };
};
