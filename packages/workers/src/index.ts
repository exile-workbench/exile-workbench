// @exile-workbench/workers: the one background job abstraction (S8 Task 13), its schedule rules and the M2 child jobs and registry (S10), and the child runner alone for a child started by a request (S39).
export { runChild } from './child.ts';
export type { ChildCommand, ChildRun, Spawn } from './child.ts';
export type { LineReader } from './child-lines.ts';
export type { JobHistoryPort, JobStatePort } from './child-job.ts';
export { JobStateKeyRefused, STAND_DOWN_KEY } from './durable.ts';
export { createChildJob, createJob } from './job.ts';
export type {
  Cancel,
  ChildSpec,
  InProcessSpec,
  Job,
  JobDeps,
  JobKind,
  JobSpec,
  JobStatus,
  M1JobSpec,
  M2Job,
  MonotonicClock,
  RunRequest,
} from './job.ts';
export { createNodeSpawn } from './node-spawn.ts';
export { createJobRegistry } from './registry.ts';
export type { JobRegistry, JobRow, JobStateApi } from './registry.ts';
export type { JobRunDraft, StoppedBy, Trigger } from './run-record.ts';
export {
  failuresAfter,
  firstWakeMs,
  jitteredMs,
  nextBaseMs,
  presenceAllows,
  STAND_DOWN_AFTER_FAILURES,
} from './schedule.ts';
export type { PresencePolicy, PresenceState, TickOutcome } from './schedule.ts';
