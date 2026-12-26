// @layer unit. The run record (S10 R8, R9): AC9's ending-to-outcome mapping and R8's stopped_by from the runner's reason.
import { describe, expect, it } from 'vitest';
import {
  buildRunDraft,
  outcomeOf,
  type Ending,
  type JobRunDraft,
  type StoppedBy,
  type Trigger,
} from './run-record.ts';

const STARTED = 1_800_000_000_000;
const ENDED = STARTED + 42_000;
const TRIGGER: Trigger = 'schedule';

const draftOf = (ending: Ending): JobRunDraft =>
  buildRunDraft({
    job: 'backup',
    game: 'poe2',
    trigger: TRIGGER,
    pid: 4242,
    startedAt: STARTED,
    endedAt: ENDED,
    ending,
    progress: { n: 3, m: 7 },
    logTail: 'line one\nline two',
  });

describe('run record', () => {
  it('exits 0, 1, 2 and 3 read changed, failed, failed, failed with their codes, a spawn error reads failed with error set and pid null, timeout reads failed and owner, game and shutdown read yielded with exit code null', () => {
    const exits = [0, 1, 2, 3].map((code) => draftOf({ kind: 'exited', code }));
    expect(exits.map((d) => [d.outcome, d.exitCode, d.stoppedBy, d.error, d.pid])).toEqual([
      ['changed', 0, null, null, 4242],
      ['failed', 1, null, null, 4242],
      ['failed', 2, null, null, 4242],
      ['failed', 3, null, null, 4242],
    ]);

    const spawnFailed = draftOf({ kind: 'spawn-failed', error: 'spawn ENOENT' });
    expect(spawnFailed).toMatchObject({
      outcome: 'failed',
      error: 'spawn ENOENT',
      pid: null,
      exitCode: null,
      stoppedBy: null,
    });

    const reasons: readonly StoppedBy[] = ['timeout', 'owner', 'game', 'shutdown'];
    const killed = reasons.map((by) => draftOf({ kind: 'killed', by }));
    expect(killed.map((d) => [d.stoppedBy, d.outcome, d.exitCode, d.error, d.pid])).toEqual([
      ['timeout', 'failed', null, null, 4242],
      ['owner', 'yielded', null, null, 4242],
      ['game', 'yielded', null, null, 4242],
      ['shutdown', 'yielded', null, null, 4242],
    ]);
    expect(reasons.map((by) => outcomeOf({ kind: 'killed', by }))).toEqual([
      'failed',
      'yielded',
      'yielded',
      'yielded',
    ]);
    expect(outcomeOf({ kind: 'exited', code: -1 })).toBe('failed');
    expect(outcomeOf({ kind: 'spawn-failed', error: 'x' })).toBe('failed');
  });

  it('an ending killed by the user whose exit code reads 1 still records stopped_by owner and exit code null', () => {
    // libuv ends a killed child through TerminateProcess(handle, 1): the child's own code is never read (R8).
    const childReported = { kind: 'killed', by: 'owner', code: 1 } as const;
    const draft = draftOf(childReported);
    expect(draft.stoppedBy).toBe('owner');
    expect(draft.exitCode).toBeNull();
    expect(draft.outcome).toBe('yielded');
  });

  it('carries the caller fields through unchanged, in the spec order', () => {
    const draft = draftOf({ kind: 'exited', code: 0 });
    expect(Object.keys(draft)).toEqual([
      'job',
      'game',
      'trigger',
      'pid',
      'startedAt',
      'endedAt',
      'outcome',
      'exitCode',
      'stoppedBy',
      'error',
      'progress',
      'logTail',
    ]);
    expect(draft).toMatchObject({
      job: 'backup',
      game: 'poe2',
      trigger: 'schedule',
      startedAt: STARTED,
      endedAt: ENDED,
      progress: { n: 3, m: 7 },
      logTail: 'line one\nline two',
    });
    const gameless = buildRunDraft({
      job: 'sweep',
      game: null,
      trigger: 'catch-up',
      pid: null,
      startedAt: STARTED,
      endedAt: ENDED,
      ending: { kind: 'spawn-failed', error: 'spawn EACCES' },
      progress: null,
      logTail: '',
    });
    expect(gameless).toMatchObject({
      game: null,
      trigger: 'catch-up',
      progress: null,
      logTail: '',
    });
  });

  it('a spawn failure drops a pid the caller passed', () => {
    expect(draftOf({ kind: 'spawn-failed', error: 'spawn ENOENT' }).pid).toBeNull();
  });
});
