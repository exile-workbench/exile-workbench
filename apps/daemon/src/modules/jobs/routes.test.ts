// @layer module. The job routes (S10 R20, R21, R22; AC20, AC21, AC22) through createServer's guards and inject, over the real test store and a fake registry.
import {
  ApiErrorSchema,
  JobRunAnswerSchema,
  JobRunsAnswerSchema,
  JobsAnswerSchema,
  JobStopAnswerSchema,
  parseJson,
  type JobRunRow,
} from '@exile-workbench/contracts';
import type { JobsStore } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { JobRow, JobRunDraft, M2Job, RunRequest } from '@exile-workbench/workers';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { createServer } from '../../http/server.ts';
import { migrationFolders } from '../../migration-folders.ts';
import type { JobsRegistryView } from './route-logic.ts';
import { registerJobRoutes } from './routes.ts';
import { createJobsStoreAdapter } from './store-adapter.ts';

const PORT = 17861;
const TOKEN = 'b2'.repeat(32);
const T0 = 1_793_016_000_000;
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;

const rowOf = (name: string, kind: M2Job['kind']): JobRow => ({
  name,
  game: 'poe2',
  enabled: true,
  lastTick: null,
  nextTick: T0 + 60_000,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind,
  progress: null,
});

/** A job that starts on request, answers `running` until cancelled, and is killed by cancel. */
const fakeJob = (kind: M2Job['kind']): M2Job => {
  let running = false;
  const request = (): RunRequest => {
    if (running) {
      return { kind: 'running' };
    }
    running = true;
    return { kind: 'started' };
  };
  return {
    kind,
    start: () => undefined,
    runNow: async () => Promise.resolve('unchanged'),
    request,
    cancel: () => {
      const was = running && kind === 'child';
      running = false;
      return was;
    },
    progress: () => null,
    status: () => rowOf('unused', kind),
    stop: async () => Promise.resolve(),
  };
};

type FakeEntry = { readonly name: string; readonly owner: string; readonly job: M2Job };

const fakeRegistry = (last: () => JobRunRow | null): JobsRegistryView => {
  const entries: readonly FakeEntry[] = [
    { name: 'backup', owner: 'backup', job: fakeJob('child') },
    { name: 'ninja-poe2', owner: 'ninja', job: fakeJob('in-process') },
  ];
  return {
    rows: () => entries.map((e) => rowOf(e.name, e.job.kind)),
    find: (name) => {
      const e = entries.find((x) => x.name === name);
      return e === undefined
        ? null
        : { job: e.job, owner: e.owner, last: () => (e.name === 'backup' ? last() : null) };
    },
  };
};

/** The store's jobs member with every read counted (AC20). */
const countedReads = (
  jobs: JobsStore,
): { readonly jobs: JobsStore; readonly reads: () => number } => {
  let reads = 0;
  const counted =
    <A extends unknown[], R>(read: (...args: A) => R) =>
    (...args: A): R => {
      reads += 1;
      return read(...args);
    };
  return {
    reads: () => reads,
    jobs: {
      ...jobs,
      newestRuns: counted(jobs.newestRuns),
      newestChanged: counted(jobs.newestChanged),
      runsPage: counted(jobs.runsPage),
      getState: counted(jobs.getState),
    },
  };
};

const draft = (i: number): JobRunDraft => ({
  job: 'backup',
  game: 'poe2',
  trigger: 'schedule',
  pid: 1_000 + i,
  startedAt: T0 + i * 1_000,
  endedAt: T0 + i * 1_000 + 500,
  outcome: 'changed',
  exitCode: 0,
  stoppedBy: null,
  error: null,
  progress: { n: i, m: 25 },
  logTail: '',
});

type Rig = {
  readonly app: FastifyInstance;
  readonly reads: () => number;
  readonly seed: (count: number) => Promise<JobRunRow[]>;
};

const bodyOf = <T>(res: LightMyRequestResponse, schema: z.ZodType<T>): T => {
  const parsed = parseJson(res.body, schema, 'reply');
  if (!parsed.ok) {
    throw new Error(`reply ${String(res.statusCode)} does not parse: ${res.body}`);
  }
  return parsed.value;
};

describe('job routes', () => {
  const stores: TestStore[] = [];
  const apps: FastifyInstance[] = [];
  const rig = async (): Promise<Rig> => {
    const test = createTestStore({ folders: migrationFolders(), now: T0 });
    stores.push(test);
    const { jobs, reads } = countedReads(test.store.jobs);
    const adapter = createJobsStoreAdapter(jobs);
    const written: JobRunRow[] = [];
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerJobRoutes(app, {
      registry: fakeRegistry(() => written.at(-1) ?? null),
      runsPage: adapter.runsPage,
    });
    const seed = async (count: number): Promise<JobRunRow[]> => {
      for (let i = 1; i <= count; i += 1) {
        const pending = adapter.history.append(draft(i));
        await test.mono.advanceAsync(0);
        const id = await pending;
        if (!id.ok) {
          throw new Error('seed insert refused');
        }
        written.push({ id: id.value.id, ...draft(i) });
      }
      return written;
    };
    return { app, reads, seed };
  };
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
    await Promise.all(stores.splice(0).map(async (t) => t.store.close()));
  });

  it('POST /jobs/backup/stop with a body answers 400 bad_request parsing with ApiErrorSchema', async () => {
    const { app } = await rig();

    const res = await app.inject({
      method: 'POST',
      url: '/jobs/backup/stop',
      headers: AUTH,
      payload: { x: 1 },
    });

    expect([res.statusCode, bodyOf(res, ApiErrorSchema).code]).toEqual([400, 'bad_request']);
  });

  it('a failed runs read answers the minimal 500 and logs the store detail', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'error' }, { write: (line: string) => lines.push(line) });
    const app = createServer({ port: PORT, token: TOKEN, logger });
    apps.push(app);
    await registerJobRoutes(app, {
      registry: fakeRegistry(() => null),
      runsPage: () => ({ ok: false, error: { detail: 'job_runs row 9 unreadable' } }),
    });

    const res = await app.inject({ method: 'GET', url: '/jobs/backup/runs', headers: AUTH });

    expect([res.statusCode, bodyOf(res, ApiErrorSchema).code]).toEqual([500, 'internal_error']);
    expect(res.body).not.toContain('job_runs row 9');
    expect(lines.join('')).toContain('job_runs row 9 unreadable');
  });
  it('GET /jobs answers from memory with a read spy at 0 and parses with JobsAnswerSchema', async () => {
    const { app, reads, seed } = await rig();
    const rows = await seed(2);
    const before = reads();

    const res = await app.inject({ method: 'GET', url: '/jobs', headers: AUTH });

    expect(res.statusCode).toBe(200);
    expect(reads() - before).toBe(0);
    expect(bodyOf(res, JobsAnswerSchema)).toEqual({
      ok: true,
      jobs: [
        { status: rowOf('backup', 'child'), owner: 'backup', last: rows[1] },
        { status: rowOf('ninja-poe2', 'in-process'), owner: 'ninja', last: null },
      ],
    });
  });

  it('over 25 rows GET /jobs/backup/runs answers the newest 20, limit 5 before the 6th newest the next 5, limit 101 and x=1 answer 400 bad_request, an unknown name 404 not_found with details.job, each refusal parsing with ApiErrorSchema', async () => {
    const { app, seed } = await rig();
    const rows = await seed(25);
    const newest = [...rows].reverse();
    const sixth = newest[5]?.id ?? 0;
    const get = async (url: string) => app.inject({ method: 'GET', url, headers: AUTH });

    const first = await get('/jobs/backup/runs');
    const next = await get(`/jobs/backup/runs?limit=5&before=${String(sixth)}`);
    const tooMany = await get('/jobs/backup/runs?limit=101');
    const unknownKey = await get('/jobs/backup/runs?x=1');
    const unknownJob = await get('/jobs/nope/runs');

    expect(bodyOf(first, JobRunsAnswerSchema)).toEqual({ ok: true, runs: newest.slice(0, 20) });
    expect(bodyOf(next, JobRunsAnswerSchema)).toEqual({ ok: true, runs: newest.slice(6, 11) });
    expect([tooMany.statusCode, unknownKey.statusCode, unknownJob.statusCode]).toEqual([
      400, 400, 404,
    ]);
    expect(bodyOf(tooMany, ApiErrorSchema).code).toBe('bad_request');
    expect(bodyOf(unknownKey, ApiErrorSchema).code).toBe('bad_request');
    expect(bodyOf(unknownJob, ApiErrorSchema)).toEqual({
      code: 'not_found',
      message: 'no such route',
      details: { job: 'nope' },
    });
  });

  it('POST /jobs/backup/run answers 401 without the token, 202 started with it, 409 conflict job.running on the second call, and POST /jobs/backup/stop 202 then 409 job.not-running, POST /jobs/ninja-poe2/stop 409 job.not-stoppable', async () => {
    const { app } = await rig();
    const post = async (url: string, headers: Readonly<Record<string, string>> = AUTH) =>
      app.inject({ method: 'POST', url, headers, payload: {} });
    const conflict = (reason: string, job = 'backup') => ({
      code: 'conflict',
      message: 'the job cannot do that now',
      details: { job, reason },
    });

    const noToken = await post('/jobs/backup/run', { host: AUTH.host });
    const started = await post('/jobs/backup/run');
    const again = await post('/jobs/backup/run');
    const stopped = await post('/jobs/backup/stop');
    const stopAgain = await post('/jobs/backup/stop');
    const inProcess = await post('/jobs/ninja-poe2/stop');
    const badBody = await app.inject({
      method: 'POST',
      url: '/jobs/backup/run',
      headers: AUTH,
      payload: { force: true, extra: 1 },
    });

    expect(noToken.statusCode).toBe(401);
    expect([started.statusCode, bodyOf(started, JobRunAnswerSchema)]).toEqual([
      202,
      { ok: true, run: 'started' },
    ]);
    expect([again.statusCode, bodyOf(again, ApiErrorSchema)]).toEqual([
      409,
      conflict('job.running'),
    ]);
    expect([stopped.statusCode, bodyOf(stopped, JobStopAnswerSchema)]).toEqual([202, { ok: true }]);
    expect([stopAgain.statusCode, bodyOf(stopAgain, ApiErrorSchema)]).toEqual([
      409,
      conflict('job.not-running'),
    ]);
    expect([inProcess.statusCode, bodyOf(inProcess, ApiErrorSchema)]).toEqual([
      409,
      conflict('job.not-stoppable', 'ninja-poe2'),
    ]);
    expect([badBody.statusCode, bodyOf(badBody, ApiErrorSchema).code]).toEqual([
      400,
      'bad_request',
    ]);
  });
});
