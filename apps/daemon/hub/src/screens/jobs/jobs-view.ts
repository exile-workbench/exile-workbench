// Jobs rows (S15a R21-R24): the table rows of a /jobs answer, the state Badge, the refusal sentences and an opened row's run rows, in plain words. Pure: no Vue, no clock.
import type { JobRunRow, JobsAnswer, WorkerRow } from '@exile-workbench/contracts';
import { fmtAgo, fmtClock, fmtDateTime, fmtDuration, fmtIn, hasTime } from '../../shell/time.ts';
import { jobName, NOT_RUN, outcomeChip, pausedText, type WordChip } from '../shared/job-words.ts';
import { MISSING } from '../shared/text.ts';

export type JobTableRow = {
  /** The job's own id, the name's hover. */
  readonly id: string;
  readonly name: string;
  readonly state: WordChip;
  /** `<n> / <m>` and the meter's percent while a child run runs, else null. */
  readonly progress: { readonly text: string; readonly pct: number } | null;
  readonly last: string;
  readonly outcome: WordChip | null;
  readonly next: string;
  /** Stop shows only on a child row (R21). */
  readonly canStop: boolean;
};

export type RunViewRow = {
  readonly id: number;
  readonly trigger: string;
  readonly span: string;
  readonly duration: string;
  readonly outcome: WordChip | null;
  readonly exitCode: string;
  readonly stoppedBy: string;
  readonly error: string;
  readonly progress: string;
  readonly log: readonly string[];
};

const TRIGGER = {
  schedule: 'on schedule',
  'catch-up': 'for a missed run',
  'run-now': 'by hand',
} as const satisfies Record<JobRunRow['trigger'], string>;

const STOPPED_BY = {
  owner: 'you',
  timeout: 'the time limit',
  shutdown: 'the daemon stopping',
  game: 'the game starting',
} as const satisfies Record<NonNullable<JobRunRow['stoppedBy']>, string>;

// R23's table: the reason word, its sentence, and whether Run anyway may force it.
const REFUSALS = [
  ['job.running', 'it is running already', false],
  ['job.stopping', 'the daemon is stopping', false],
  ['job.disabled', 'switched off in settings', true],
  ['job.standing-down', 'paused after 3 failures', true],
  ['job.game-running', 'waits until the game is closed', false],
  ['job.gated', 'waits for the game state', true],
  ['job.not-running', 'no run to stop', false],
] as const;

/** R22, first match wins: off, running, paused until, failing, the job's warning, idle. */
export const stateChip = (row: WorkerRow, readAt: number): WordChip => {
  if (!row.enabled) {
    return { text: 'off', variant: 'muted' };
  }
  if (row.progress !== null) {
    return { text: 'running', variant: 'pos' };
  }
  if (row.standDownUntilMs !== null && row.standDownUntilMs > readAt) {
    return { text: pausedText(row.standDownUntilMs), variant: 'warn' };
  }
  if (row.degraded) {
    return { text: 'failing', variant: 'danger' };
  }
  // Review W3: a job's own warning (a refused new-league rate) is not idle.
  return row.warning === undefined
    ? { text: 'idle', variant: 'muted' }
    : { text: row.warning, variant: 'warn' };
};

const progressOf = (row: WorkerRow): JobTableRow['progress'] =>
  row.progress === null
    ? null
    : {
        text: `${String(row.progress.n)} / ${String(row.progress.m)}`,
        pct: row.progress.m > 0 ? (row.progress.n / row.progress.m) * 100 : 0,
      };

/** R21: one row per job in definition order. */
export const jobRows = (answer: JobsAnswer, readAt: number): readonly JobTableRow[] =>
  answer.jobs.map(({ status }) => ({
    id: status.name,
    name: jobName(status.name, status.game),
    state: stateChip(status, readAt),
    progress: progressOf(status),
    last: hasTime(status.lastTick) ? fmtAgo(status.lastTick, readAt) : NOT_RUN,
    outcome: outcomeChip(status.lastOutcome),
    // A switched-off job's timer still ticks and runs nothing.
    next: status.nextTick === null || !status.enabled ? MISSING : fmtIn(status.nextTick, readAt),
    canStop: status.kind === 'child',
  }));

/** R23: a refusal reason as the banner's sentence, `forceable` when Run anyway may override it; null for a reason with no sentence here. */
export const refusalSentence = (reason: unknown): { text: string; forceable: boolean } | null => {
  const found = REFUSALS.find(([word]) => word === reason);
  return found === undefined ? null : { text: found[1], forceable: found[2] };
};

const orMissing = (value: string | null): string =>
  value === null || value === '' ? MISSING : value;

/** R24: an opened row's runs, newest first as on the wire. */
export const runRows = (runs: readonly JobRunRow[]): readonly RunViewRow[] =>
  runs.map((r) => ({
    id: r.id,
    trigger: TRIGGER[r.trigger],
    span: `${fmtDateTime(r.startedAt)} – ${fmtClock(r.endedAt)}`,
    duration: fmtDuration(r.endedAt - r.startedAt),
    outcome: outcomeChip(r.outcome),
    exitCode: r.exitCode === null ? MISSING : String(r.exitCode),
    stoppedBy: r.stoppedBy === null ? MISSING : STOPPED_BY[r.stoppedBy],
    error: orMissing(r.error),
    progress: r.progress === null ? MISSING : `${String(r.progress.n)} / ${String(r.progress.m)}`,
    log: r.logTail === '' ? ['no output'] : r.logTail.split('\n'),
  }));
