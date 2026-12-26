// @layer unit. The job route logic (S10 R20, R21, R22): views from memory, the run and stop reasons, the 404 and 409 refusals.
import type { JobRunRow } from '@exile-workbench/contracts';
import type { JobRow, M2Job, RunRequest } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import { RouteRefusal } from '../../http/api-error.ts';
import {
  conflictFor,
  foundOrRefuse,
  jobViews,
  runRefusalReason,
  stopRefusalReason,
  type JobsRegistryView,
} from './route-logic.ts';

const row = (name: string): JobRow => ({
  name,
  game: null,
  enabled: true,
  lastTick: null,
  nextTick: null,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'child',
  progress: null,
});

const LAST: JobRunRow = {
  id: 7,
  job: 'backup',
  game: null,
  trigger: 'schedule',
  pid: 11,
  startedAt: 1_000,
  endedAt: 2_000,
  outcome: 'changed',
  exitCode: 0,
  stoppedBy: null,
  error: null,
  progress: { n: 3, m: 3 },
  logTail: '',
} as const;

const stubJob = (o: Pick<M2Job, 'kind' | 'cancel'>): M2Job => ({
  ...o,
  start: () => undefined,
  runNow: async () => Promise.resolve('unchanged'),
  request: () => ({ kind: 'started' }),
  progress: () => null,
  status: () => row('x'),
  stop: async () => Promise.resolve(),
});

const registryOf = (
  entries: readonly {
    readonly name: string;
    readonly owner: string;
    readonly last: JobRunRow | null;
  }[],
): JobsRegistryView => ({
  rows: () => entries.map((e) => row(e.name)),
  find: (name) => {
    const e = entries.find((x) => x.name === name);
    return e === undefined
      ? null
      : {
          job: stubJob({ kind: 'child', cancel: () => false }),
          owner: e.owner,
          last: () => e.last,
        };
  },
});

describe('route logic', () => {
  it('each RunRequest refusal maps to its job.<why> reason and running to job.running', () => {
    const whys = ['disabled', 'standing-down', 'gated', 'game-running', 'stopping'] as const;
    const reasons = whys.map((why) => runRefusalReason({ kind: 'refused', why }));
    const running: RunRequest = { kind: 'running' };

    expect(reasons).toEqual([
      'job.disabled',
      'job.standing-down',
      'job.gated',
      'job.game-running',
      'job.stopping',
    ]);
    expect(runRefusalReason(running)).toBe('job.running');
    expect(runRefusalReason({ kind: 'started' })).toBeNull();
  });

  it('a stop of an in-process job is job.not-stoppable without a cancel, a child answers by its cancel', () => {
    let cancels = 0;
    const inProcess = stubJob({
      kind: 'in-process',
      cancel: () => {
        cancels += 1;
        return true;
      },
    });

    expect(stopRefusalReason(inProcess)).toBe('job.not-stoppable');
    expect(cancels).toBe(0);
    expect(stopRefusalReason(stubJob({ kind: 'child', cancel: () => true }))).toBeNull();
    expect(stopRefusalReason(stubJob({ kind: 'child', cancel: () => false }))).toBe(
      'job.not-running',
    );
  });

  it('job views keep definition order, owner and the last row from the registry', () => {
    const registry = registryOf([
      { name: 'backup', owner: 'backup', last: LAST },
      { name: 'ninja-poe2', owner: 'ninja', last: null },
    ]);

    expect(jobViews(registry)).toEqual([
      { status: row('backup'), owner: 'backup', last: LAST },
      { status: row('ninja-poe2'), owner: 'ninja', last: null },
    ]);
  });

  it('a row with no registry entry is a bug that throws, never an empty view', () => {
    const registry: JobsRegistryView = { rows: () => [row('ghost')], find: () => null };

    expect(() => jobViews(registry)).toThrow('job "ghost" has a row but no registry entry');
  });

  it('an unknown name throws the 404 refusal with details.job, a conflict the 409 with job and reason', () => {
    const registry = registryOf([{ name: 'backup', owner: 'backup', last: null }]);
    let thrown: unknown = null;
    try {
      foundOrRefuse(registry, 'nope');
    } catch (error) {
      thrown = error;
    }
    const conflict = conflictFor({ job: 'backup', reason: 'job.running' });

    expect(foundOrRefuse(registry, 'backup').owner).toBe('backup');
    expect(thrown).toBeInstanceOf(RouteRefusal);
    expect(thrown).toMatchObject({ statusCode: 404, details: { job: 'nope' } });
    expect(conflict).toMatchObject({
      statusCode: 409,
      details: { job: 'backup', reason: 'job.running' },
    });
  });
});
