// @layer unit. The job registry (S10 R1-R5, R16, R20): AC3, AC4, AC5 (the bare name), AC16 on a fake Spawn, fake ports and a fake clock.
import type { JobRunRow } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { fakeClock } from '@exile-workbench/config/testing';
import type { LineFields } from './child-lines.ts';
import type { Spawn } from './child.ts';
import { JobStateKeyRefused } from './durable.ts';
import type { ChildSpec, InProcessSpec } from './job.ts';
import {
  createJobRegistry,
  type JobRegistry,
  type JobRegistryDeps,
  type JobRow,
  type JobStateApi,
} from './registry.ts';

const WALL0 = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WARM_UP = 120_000;

const childSpec = (o: Partial<ChildSpec> = {}): ChildSpec => ({
  kind: 'child',
  name: 'backup',
  game: 'poe2',
  intervalMs: DAY,
  ceilingMs: DAY,
  jitter: 0.1,
  standDownMs: HOUR,
  degradedAfterMs: 72 * HOUR,
  presence: { policy: 'only-while-closed', unknown: 'pause' },
  enabled: () => true,
  command: { exe: 'ew-backup.exe', args: () => ['--game', 'poe2'], timeoutMs: HOUR },
  gatedRetryMs: 60_000,
  warmUpMs: WARM_UP,
  ...o,
});

const inProcessSpec = (name: string): InProcessSpec => ({
  kind: 'in-process',
  name,
  game: 'poe2',
  intervalMs: HOUR,
  ceilingMs: DAY,
  jitter: 0.1,
  standDownMs: HOUR,
  degradedAfterMs: DAY,
  presence: { policy: 'ignore', unknown: 'run' },
  enabled: () => true,
  tick: async () => await Promise.resolve('changed' as const),
});

const ROW: JobRunRow = {
  id: 41,
  job: 'backup',
  game: 'poe2',
  trigger: 'schedule',
  pid: 1,
  startedAt: WALL0 - DAY,
  endedAt: WALL0 - DAY,
  outcome: 'changed',
  exitCode: 0,
  stoppedBy: null,
  error: null,
  progress: null,
  logTail: '',
} as const;

type FakeChild = {
  readonly exe: string;
  readonly stdout: ((chunk: string) => void)[];
  readonly close: ((code: number | null) => void)[];
};

type Op = { readonly op: string; readonly job: string; readonly key: string };

// An append answered at once: ids from 100 in append order, null for a refusal.
const instantId = (answer: 'ok' | 'fail', count: number): number | null =>
  answer === 'ok' ? 100 + count : null;

// A registry over fake ports: every spawn a child the test closes, every port call recorded.
const rig = (
  o: {
    readonly readsFail?: true;
    readonly rows?: readonly JobRunRow[];
    readonly stopReason?: Error;
  } = {},
) => {
  const fake = fakeClock();
  const env: {
    report: { readonly running: boolean | null; readonly game?: 'poe2' };
    append: 'ok' | 'fail' | 'pending';
    ignoreKill: boolean;
  } = { report: { running: false }, append: 'ok', ignoreKill: false };
  const answers: ((id: number | null) => void)[] = [];
  const children: FakeChild[] = [];
  const ops: Op[] = [];
  const appended: JobRunRow[] = [];
  const log: LineFields[] = [];
  const at = (fields: LineFields) => log.push(fields);
  const fail = { ok: false, error: 'read failed' } as const;
  const spawn: Spawn = (req) => {
    const c: FakeChild = { exe: req.exe, stdout: [], close: [] };
    children.push(c);
    return {
      pid: 7000 + children.length,
      onStdout: (fn) => c.stdout.push(fn),
      onStderr: () => undefined,
      onError: () => undefined,
      onClose: (fn) => c.close.push(fn),
      kill: () => {
        if (env.ignoreKill) {
          return;
        }
        for (const fn of c.close) {
          fn(null);
        }
      },
    };
  };
  const deps: JobRegistryDeps = {
    clock: fake.clock,
    wallMs: () => WALL0 + fake.clock.now(),
    rng: () => 0.5,
    game: () => env.report,
    spawn,
    binDir: 'B:\\bin',
    history: {
      newest: (job) => {
        ops.push({ op: 'newest', job, key: '' });
        return o.readsFail === true ? fail : { ok: true, value: o.rows ?? [] };
      },
      newestChanged: (job) => {
        ops.push({ op: 'newestChanged', job, key: '' });
        return o.readsFail === true ? fail : { ok: true, value: null };
      },
      append: async (row) => {
        const id =
          env.append === 'pending'
            ? await new Promise<number | null>((resolve) => answers.push(resolve))
            : instantId(env.append, appended.length);
        if (id === null) {
          return { ok: false, error: 'refused' } as const;
        }
        appended.push({ id, ...row });
        return { ok: true, value: { id } } as const;
      },
    },
    state: {
      get: (job, key) => {
        ops.push({ op: 'get', job, key });
        return o.readsFail === true ? fail : { ok: true, value: null };
      },
      put: (job, key) => {
        ops.push({ op: 'put', job, key });
      },
    },
    log: { info: at, warn: at, error: at },
    ...(o.stopReason === undefined ? {} : { stopReason: o.stopReason }),
  };
  const registry: JobRegistry = createJobRegistry(deps);
  return {
    registry,
    fake,
    env,
    children,
    ops,
    appended,
    answer: async (i: number, id: number | null) => {
      answers[i]?.(id);
      await fake.advance(0);
    },
    codes: (code: string) => log.filter((e) => e['code'] === code).length,
    stdout: (i: number, chunk: string) => {
      for (const fn of children[i]?.stdout ?? []) {
        fn(chunk);
      }
    },
    close: (i: number, code: number | null) => {
      for (const fn of children[i]?.close ?? []) {
        fn(code);
      }
    },
  };
};

const KEYS_REFUSED = [
  'queue-cursor',
  'head-position',
  'Stand-down',
  'a b',
  '',
  'a'.repeat(65),
] as const;

describe('registry', () => {
  it("a stop aborts an in-process tick's signal with the registry's stop reason", async () => {
    const stopReason = new Error('stopping');
    const r = rig({ stopReason });
    const held: { signal: AbortSignal | null } = { signal: null };
    const job = r.registry.define('ninja', {
      ...inProcessSpec('ninja'),
      tick: async (signal) => {
        held.signal = signal;
        return new Promise<never>(() => undefined);
      },
    });
    job.request({ force: true });
    await r.fake.advance(0);
    await r.registry.stopAll();
    expect(held.signal?.aborted).toBe(true);
    expect(held.signal?.reason).toBe(stopReason);
  });

  it('a second job named as an existing one throws naming the job, and failing history and state reads define the job with one job.history-unread warn and a warm-up catch-up first wake', async () => {
    const r = rig({ readsFail: true });
    const job = r.registry.define('backup', childSpec());
    expect(() => r.registry.define('ninja', childSpec())).toThrow(/"backup"/);
    expect(() => r.registry.define('ninja', inProcessSpec('backup'))).toThrow(/"backup"/);
    expect(r.codes('job.history-unread')).toBe(1);
    // The registry hands the engine its ports: one define read each, never a second.
    expect(r.ops.filter((x) => x.op === 'newest')).toHaveLength(1);
    expect(r.ops.filter((x) => x.op === 'newestChanged')).toHaveLength(1);

    job.start();
    await r.fake.advance(WARM_UP - 1);
    expect(r.children).toHaveLength(0);
    await r.fake.advance(1);
    expect(r.children).toHaveLength(1);
    r.close(0, 0);
    await r.fake.advance(0);
    expect(r.appended[0]).toMatchObject({ trigger: 'catch-up', outcome: 'changed' });
    expect(r.codes('job.history-unread')).toBe(1);
    await r.registry.stopAll();
  });

  it('game running null, running true with game poe2 and running false read unknown, running and closed', () => {
    const r = rig();
    const job = r.registry.define('backup', childSpec());
    r.env.report = { running: null };
    expect(job.request({ force: true })).toEqual({ kind: 'refused', why: 'gated' });
    r.env.report = { running: true, game: 'poe2' };
    expect(job.request({ force: true })).toEqual({ kind: 'refused', why: 'game-running' });
    r.env.report = { running: false };
    expect(job.request({ force: true })).toEqual({ kind: 'started' });
    expect(r.children).toHaveLength(1);
  });

  it('exe ew-backup.exe spawns binDir\\ew-backup.exe and an absolute exe spawns as given', () => {
    const r = rig();
    const bare = r.registry.define('backup', childSpec());
    const absolute = r.registry.define(
      'backup',
      childSpec({
        name: 'other',
        command: { exe: 'C:\\tools\\ew-other.exe', args: () => [], timeoutMs: HOUR },
      }),
    );
    bare.request({ force: true });
    absolute.request({ force: true });
    expect(r.children.map((c) => c.exe)).toEqual([
      'B:\\bin\\ew-backup.exe',
      'C:\\tools\\ew-other.exe',
    ]);
    // A relative path that is not a bare name is a caller's bug: refused at define.
    for (const exe of ['..\\ew-backup.exe', 'C:ew-backup.exe', 'sub\\ew-backup.exe']) {
      expect(() =>
        r.registry.define(
          'backup',
          childSpec({ name: 'up', command: { exe, args: () => [], timeoutMs: HOUR } }),
        ),
      ).toThrow(/ew-backup\.exe/);
    }
    expect(r.registry.find('up')).toBeNull();
  });

  it('state.get and state.put for a job another module defined throw, a refused key reaches no store op, and stand-down writes one op', () => {
    const r = rig();
    r.registry.define('backup', childSpec());
    r.registry.define('ninja', inProcessSpec('ninja'));
    const state: JobStateApi = r.registry.stateFor('backup');
    const before = r.ops.length;
    for (const key of KEYS_REFUSED) {
      expect(() => state.get('backup', key)).toThrow(JobStateKeyRefused);
      expect(() => {
        state.put('backup', key, '1');
      }).toThrow(JobStateKeyRefused);
    }
    expect(() => state.get('ninja', 'stand-down')).toThrow(/"ninja"/);
    expect(() => {
      state.put('ninja', 'stand-down', 'null');
    }).toThrow(/"ninja"/);
    expect(() => state.get('missing', 'stand-down')).toThrow(/"missing"/);
    expect(r.ops).toHaveLength(before);

    state.put('backup', 'stand-down', 'null');
    expect(r.ops.slice(before)).toEqual([{ op: 'put', job: 'backup', key: 'stand-down' }]);
    expect(state.get('backup', 'stand-down')).toEqual({ ok: true, value: null });
  });

  it("rows answers every job's row in definition order with kind and progress, an in-process row's progress null", () => {
    const r = rig();
    const ninja = r.registry.define('ninja', inProcessSpec('ninja'));
    r.registry.define('backup', childSpec());
    const rows: readonly JobRow[] = r.registry.rows();
    expect(rows.map((x) => [x.name, x.kind, x.progress])).toEqual([
      ['ninja', 'in-process', null],
      ['backup', 'child', null],
    ]);
    expect(rows[0]).toEqual({ ...ninja.status(), kind: 'in-process', progress: null });
  });

  it("a child row's progress is the running run's last valid line and null before the run and after it ends", async () => {
    const r = rig();
    const job = r.registry.define('backup', childSpec());
    const progress = () => r.registry.rows()[0]?.progress;
    expect(progress()).toBeNull();
    job.request({ force: true });
    r.stdout(0, 'progress 1/3\nprogress 2/3\n');
    expect(progress()).toEqual({ n: 2, m: 3 });
    r.stdout(0, 'progress 9/3\n');
    expect(progress()).toEqual({ n: 2, m: 3 });
    r.close(0, 0);
    await r.fake.advance(0);
    expect(progress()).toBeNull();
  });

  it('find answers the job, its owner and the newest row read at define or written since, and stopAll settles once every stop settles', async () => {
    const r = rig({ rows: [ROW] });
    const job = r.registry.define('backup', childSpec());
    r.registry.define('ninja', inProcessSpec('ninja'));
    expect(r.registry.find('missing')).toBeNull();
    const found = r.registry.find('backup');
    expect(found?.job).toBe(job);
    expect(found?.owner).toBe('backup');
    expect(found?.last()).toEqual(ROW);

    job.request({ force: true });
    r.close(0, 0);
    await r.fake.advance(0);
    expect(found?.last()).toEqual(r.appended[0]);
    expect(found?.last()?.id).toBe(100);

    // A refused append keeps the row before it.
    r.env.append = 'fail';
    job.request({ force: true });
    r.close(1, 1);
    await r.fake.advance(0);
    expect(r.codes('job.run-not-recorded')).toBe(1);
    expect(found?.last()?.id).toBe(100);

    // stopAll waits for a child that has not closed yet.
    r.env.append = 'ok';
    r.env.ignoreKill = true;
    job.request({ force: true });
    let settled = false;
    const stopping = r.registry.stopAll().then(() => {
      settled = true;
    });
    await r.fake.advance(0);
    expect(settled).toBe(false);
    r.close(2, null);
    await r.fake.advance(0);
    await stopping;
    expect(settled).toBe(true);
    expect(r.appended[1]).toMatchObject({ stoppedBy: 'shutdown' });
  });

  it("last never goes back to an older row when a given-up run's append lands after a newer run's", async () => {
    const r = rig({ rows: [ROW] });
    const job = r.registry.define('backup', childSpec());
    const last = () => r.registry.find('backup')?.last()?.id;
    r.env.append = 'pending';
    job.request({ force: true });
    r.close(0, 0);
    await r.fake.advance(0);
    // The daemon stops: the pending row write is given up after 2,000 ms.
    const stopping = r.registry.stopAll();
    await r.fake.advance(2000);
    await stopping;
    expect(r.codes('job.run-not-recorded')).toBe(1);

    job.start();
    expect(job.request({ force: true })).toEqual({ kind: 'started' });
    r.close(1, 0);
    await r.fake.advance(0);
    await r.answer(1, 200);
    expect(last()).toBe(200);
    await r.answer(0, 150);
    expect(last()).toBe(200);
    await r.registry.stopAll();
  });
});
