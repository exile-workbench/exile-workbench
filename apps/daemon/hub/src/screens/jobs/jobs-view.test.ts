// @layer unit. S15a AC22, AC23, R21-R24: the Jobs table rows, the state Badge, the refusal sentences and the run rows from one /jobs answer and its read time.
import type { JobRunRow, JobsAnswer, JobView, WorkerRow } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { fmtAgo, fmtClock, fmtDateTime, fmtDuration, fmtIn } from '../../shell/time.ts';
import { jobRows, refusalSentence, runRows, stateChip } from './jobs-view.ts';

const READ_AT = 1789990060000;

const worker = (over: Partial<WorkerRow>): WorkerRow => ({
  name: 'ninja-poe2',
  game: 'poe2',
  enabled: true,
  lastTick: null,
  nextTick: null,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'in-process',
  progress: null,
  ...over,
});

const job = (status: WorkerRow, owner: string): JobView => ({ status, owner, last: null });

const run = (over: Partial<JobRunRow>): JobRunRow => ({
  id: 9,
  job: 'backup',
  game: null,
  trigger: 'run-now',
  pid: 4,
  startedAt: READ_AT - 120000,
  endedAt: READ_AT - 60000,
  outcome: 'changed',
  exitCode: 0,
  stoppedBy: null,
  error: null,
  progress: null,
  logTail: 'copied 3 files\nverified',
  ...over,
});

describe('jobRows', () => {
  it('definition order, the child row 3 / 8 with a meter and a Stop action, the in-process row without one', () => {
    const answer: JobsAnswer = {
      ok: true,
      jobs: [
        job(
          worker({
            name: 'ninja-poe2',
            lastTick: READ_AT - 30000,
            lastOutcome: 'unchanged',
            nextTick: READ_AT + 90000,
          }),
          'ninja',
        ),
        job(
          worker({ name: 'backup', game: null, kind: 'child', progress: { n: 3, m: 8 } }),
          'backup',
        ),
      ],
    };
    const rows = jobRows(answer, READ_AT);
    expect(rows.map((r) => [r.id, r.name])).toEqual([
      ['ninja-poe2', 'poe.ninja prices, PoE2'],
      ['backup', 'Store backup'],
    ]);

    expect(rows[0]).toMatchObject({
      progress: null,
      last: fmtAgo(READ_AT - 30000, READ_AT),
      outcome: { text: 'no change', variant: 'muted' },
      next: fmtIn(READ_AT + 90000, READ_AT),
      canStop: false,
    });
    expect(rows[1]).toMatchObject({
      progress: { text: '3 / 8', pct: 37.5 },
      last: 'not run yet',
      outcome: null,
      next: '—',
      canStop: true,
    });
    expect(jobRows({ ok: true, jobs: [] }, READ_AT)).toEqual([]);
  });
});

describe('the next run', () => {
  it('a switched-off job names none', () => {
    const row = worker({ enabled: false, nextTick: READ_AT + 60_000 });
    const [view] = jobRows(
      { ok: true, jobs: [{ status: row, owner: 'ninja', last: null }] },
      READ_AT,
    );
    expect(view?.next).toBe('—');
  });
});

describe('stateChip', () => {
  it('off, running, paused until, failing, idle, and off for a disabled failing row', () => {
    const until = READ_AT + 600000;
    expect(stateChip(worker({ enabled: false }), READ_AT)).toEqual({
      text: 'off',
      variant: 'muted',
    });
    expect(stateChip(worker({ kind: 'child', progress: { n: 0, m: 2 } }), READ_AT)).toEqual({
      text: 'running',
      variant: 'pos',
    });
    expect(stateChip(worker({ standDownUntilMs: until, degraded: true }), READ_AT)).toEqual({
      text: `paused until ${fmtClock(until)}`,
      variant: 'warn',
    });
    expect(stateChip(worker({ standDownUntilMs: READ_AT - 1, degraded: true }), READ_AT)).toEqual({
      text: 'failing',
      variant: 'danger',
    });
    expect(stateChip(worker({ standDownUntilMs: READ_AT }), READ_AT)).toEqual({
      text: 'idle',
      variant: 'muted',
    });
    expect(stateChip(worker({ enabled: false, degraded: true }), READ_AT)).toEqual({
      text: 'off',
      variant: 'muted',
    });
  });

  it('review W3: a job warning (a refused new-league rate) is a warn chip where the row would read idle', () => {
    const warning = 'new-league rates refused: poe.ninja is more than 2x off the independent rate';
    expect(stateChip(worker({ warning }), READ_AT)).toEqual({ text: warning, variant: 'warn' });
    expect(stateChip(worker({ warning, degraded: true }), READ_AT)).toEqual({
      text: 'failing',
      variant: 'danger',
    });
  });
});

describe('refusalSentence', () => {
  it('the R23 sentences, Run anyway only for disabled, standing-down and gated, and none for an unknown reason', () => {
    expect(refusalSentence('job.running')).toEqual({
      text: 'it is running already',
      forceable: false,
    });
    expect(refusalSentence('job.stopping')).toEqual({
      text: 'the daemon is stopping',
      forceable: false,
    });
    expect(refusalSentence('job.disabled')).toEqual({
      text: 'switched off in settings',
      forceable: true,
    });
    expect(refusalSentence('job.standing-down')).toEqual({
      text: 'paused after 3 failures',
      forceable: true,
    });
    expect(refusalSentence('job.game-running')).toEqual({
      text: 'waits until the game is closed',
      forceable: false,
    });
    expect(refusalSentence('job.gated')).toEqual({
      text: 'waits for the game state',
      forceable: true,
    });
    expect(refusalSentence('job.not-running')).toEqual({
      text: 'no run to stop',
      forceable: false,
    });
    expect(refusalSentence('job.other')).toBeNull();
    expect(refusalSentence('constructor')).toBeNull();
  });
});

describe('runRows', () => {
  it('the trigger, the span, the duration, the outcome Badge, the exit code and the log tail lines, no output for an empty tail', () => {
    const rows = runRows([
      run({}),
      run({
        id: 8,
        outcome: 'failed',
        exitCode: null,
        stoppedBy: 'timeout',
        error: 'spawn failed',
        progress: { n: 1, m: 4 },
        logTail: '',
      }),
    ]);
    expect(rows[0]).toEqual({
      id: 9,
      trigger: 'by hand',
      span: `${fmtDateTime(READ_AT - 120000)} – ${fmtClock(READ_AT - 60000)}`,
      duration: fmtDuration(60000),
      outcome: { text: 'changed', variant: 'pos' },
      exitCode: '0',
      stoppedBy: '—',
      error: '—',
      progress: '—',
      log: ['copied 3 files', 'verified'],
    });
    expect(rows[1]).toMatchObject({
      id: 8,
      outcome: { text: 'failed', variant: 'danger' },
      exitCode: '—',
      stoppedBy: 'the time limit',
      error: 'spawn failed',
      progress: '1 / 4',
      log: ['no output'],
    });
  });
});
