// @layer unit. The M2 job engine's child kind (S10 R8, R10, R12-R14, R18, R19, R25): AC3, AC10, AC13, AC13b, AC14, AC18, AC19, AC25 on a fake Spawn and a fake clock.
import { describe, expect, it, vi } from 'vitest';
import { fakeClock } from '@exile-workbench/config/testing';
import type { LineFields } from './child-lines.ts';
import type { JobHistoryPort } from './child-job.ts';
import type { Spawn } from './child.ts';
import { createChildJob, createJob, type ChildSpec, type M2Job } from './job.ts';
import type { JobRunDraft } from './run-record.ts';
import type { PresenceState, TickOutcome } from './schedule.ts';

const WALL0 = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WARM_UP = 120_000;
const RETRY = 60_000;

const flag = (p: Promise<unknown>): (() => boolean) => {
  let v = false;
  p.then(
    () => {
      v = true;
    },
    () => undefined,
  );
  return () => v;
};

const spec = (o: Partial<ChildSpec> = {}): ChildSpec => ({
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
  gatedRetryMs: RETRY,
  warmUpMs: WARM_UP,
  ...o,
});

type Answer = 'ok' | 'refuse';

const ROW: JobRunDraft = {
  job: 'backup',
  game: 'poe2',
  trigger: 'schedule',
  pid: 1,
  startedAt: WALL0,
  endedAt: WALL0,
  outcome: 'changed',
  exitCode: 0,
  stoppedBy: null,
  error: null,
  progress: null,
  logTail: '',
} as const;

type FakeChild = { readonly onClose: ((code: number | null) => void)[]; kills: number };

// A child job over a fake Spawn (every spawn a new child the test closes), a fake history and a log spy.
const rig = (
  o: {
    readonly rows?: readonly JobRunDraft[];
    readonly changed?: JobRunDraft;
    readonly readsFail?: true;
    readonly append?: Answer | 'pending';
    readonly ignoreKill?: true;
  } = {},
) => {
  const fake = fakeClock();
  const env: { presence: PresenceState; append: Answer | 'pending'; wall: number } = {
    presence: 'closed',
    append: o.append ?? 'ok',
    wall: WALL0,
  };
  const children: FakeChild[] = [];
  const rows: { readonly row: JobRunDraft; readonly outcomeSeen: string | null }[] = [];
  const pending: ((answer: Answer) => void)[] = [];
  const log: LineFields[] = [];
  const at = (fields: LineFields) => log.push(fields);
  const ref: { job: M2Job | null } = { job: null };
  const close = (c: FakeChild | undefined, code: number | null): void => {
    for (const fn of c?.onClose ?? []) {
      fn(code);
    }
  };
  const spawn: Spawn = () => {
    const c: FakeChild = { onClose: [], kills: 0 };
    children.push(c);
    return {
      pid: 7000 + children.length,
      onStdout: () => undefined,
      onStderr: () => undefined,
      onError: () => undefined,
      onClose: (fn) => c.onClose.push(fn),
      kill: () => {
        c.kills += 1;
        if (o.ignoreKill !== true) {
          close(c, null);
        }
      },
    };
  };
  const fail = { ok: false, error: 'read failed' } as const;
  const history: JobHistoryPort = {
    newest: () => (o.readsFail === true ? fail : { ok: true, value: o.rows ?? [] }),
    newestChanged: () => (o.readsFail === true ? fail : { ok: true, value: o.changed ?? null }),
    append: async (row) => {
      rows.push({ row, outcomeSeen: ref.job?.status().lastOutcome ?? null });
      const answer =
        env.append === 'pending'
          ? await new Promise<Answer>((resolve) => pending.push(resolve))
          : env.append;
      return answer === 'ok' ? { ok: true, value: null } : { ok: false, error: 'refused' };
    },
  };
  const job = createChildJob(spec(), {
    clock: fake.clock,
    wallMs: () => env.wall + fake.clock.now(),
    rng: () => 0.5,
    presence: () => env.presence,
    history,
    log: { info: at, warn: at, error: at },
    spawn,
    exe: 'B:\\bin\\ew-backup.exe',
    ...(o.readsFail === true ? { state: { get: () => fail, put: () => undefined } } : {}),
  });
  ref.job = job;
  return {
    job,
    fake,
    children,
    rows,
    codes: (code: string) => log.filter((e) => e['code'] === code).length,
    close: (i: number, code: number | null) => {
      close(children[i], code);
    },
    answer: (a: Answer) => pending.shift()?.(a),
    env,
  };
};

describe('child job', () => {
  it('the run row is readable through the history port before status().lastOutcome changes, and a refused append still settles with job.run-not-recorded', async () => {
    const r = rig();
    r.job.start();
    await r.fake.advance(WARM_UP);
    r.close(0, 0);
    await r.fake.advance(0);
    expect(r.rows[0]?.outcomeSeen).toBeNull();
    expect(r.rows[0]?.row).toMatchObject({ trigger: 'catch-up', outcome: 'changed', exitCode: 0 });
    expect(r.job.status().lastOutcome).toBe('changed');

    r.env.append = 'refuse';
    await r.fake.advance(DAY);
    r.close(1, 1);
    await r.fake.advance(0);
    expect(r.rows[1]?.outcomeSeen).toBe('changed');
    expect(r.codes('job.run-not-recorded')).toBe(1);
    expect(r.job.status().lastOutcome).toBe('failed');
    expect(r.fake.nextDue()).toBe(WARM_UP + 2 * DAY);
  });

  it('three wakes meeting running presence re-arm after 60000 ms each and run with the original trigger once presence reads closed, and an in-process job re-arms at its interval', async () => {
    const r = rig();
    r.env.presence = 'running';
    r.job.start();
    for (const n of [1, 2, 3]) {
      await r.fake.advance(n === 1 ? WARM_UP : RETRY);
      expect(r.fake.nextDue()).toBe(WARM_UP + n * RETRY);
    }
    expect(r.children).toHaveLength(0);
    r.env.presence = 'closed';
    await r.fake.advance(RETRY);
    r.close(0, 0);
    await r.fake.advance(0);
    expect(r.rows[0]?.row.trigger).toBe('catch-up');

    const fake = fakeClock();
    const tick = vi.fn(async () => Promise.resolve<TickOutcome>('changed'));
    const inProcess = createJob(
      { ...spec(), intervalMs: 30_000, ceilingMs: 300_000, tick },
      { clock: fake.clock, wallMs: () => WALL0, rng: () => 0.5, presence: () => 'running' },
    );
    inProcess.start();
    await fake.advance(15_000);
    expect(fake.nextDue()).toBe(45_000);
    await fake.advance(30_000);
    expect(fake.nextDue()).toBe(75_000);
    expect(tick).not.toHaveBeenCalled();
    inProcess.stop();
  });

  it('a game kill of a catch-up run re-arms 60000 ms later as catch-up and runs on closed, and changed or owner endings re-arm at the jittered interval', async () => {
    const r = rig();
    r.job.start();
    await r.fake.advance(WARM_UP);
    r.env.presence = 'running';
    await r.fake.advance(5000);
    expect(r.children[0]?.kills).toBe(1);
    expect(r.rows[0]?.row).toMatchObject({
      stoppedBy: 'game',
      outcome: 'yielded',
      trigger: 'catch-up',
    });
    const killedAt = WARM_UP + 5000;
    expect(r.fake.nextDue()).toBe(killedAt + RETRY);
    r.env.presence = 'closed';
    await r.fake.advance(RETRY);
    expect(r.children).toHaveLength(2);
    r.close(1, 0);
    await r.fake.advance(0);
    expect(r.rows[1]?.row.trigger).toBe('catch-up');
    // rng 0.5 puts the jitter at 0: the next wake is the interval.
    const changedAt = killedAt + RETRY;
    expect(r.fake.nextDue()).toBe(changedAt + DAY);
    await r.fake.advance(DAY);
    expect(r.job.cancel()).toBe(true);
    await r.fake.advance(0);
    expect(r.rows[2]?.row).toMatchObject({ stoppedBy: 'owner', trigger: 'schedule' });
    expect(r.fake.nextDue()).toBe(changedAt + 2 * DAY);
  });

  it("stop while the run's row write is pending settles only once the write answers, and 2000 ms after the close with job.run-not-recorded when it never answers", async () => {
    const r = rig({ append: 'pending' });
    r.job.start();
    await r.fake.advance(WARM_UP);
    r.close(0, 0);
    await r.fake.advance(0);
    const stopped = flag(r.job.stop());
    await r.fake.advance(1500);
    expect(stopped()).toBe(false);
    r.answer('ok');
    await r.fake.advance(0);
    expect(stopped()).toBe(true);
    expect(r.codes('job.run-not-recorded')).toBe(0);
    expect(r.fake.pending()).toBe(0);

    const s = rig({ append: 'pending' });
    s.job.start();
    await s.fake.advance(WARM_UP);
    s.close(0, 0);
    await s.fake.advance(500);
    const late = flag(s.job.stop());
    await s.fake.advance(1499);
    expect(late()).toBe(false);
    await s.fake.advance(1);
    expect(late()).toBe(true);
    expect(s.codes('job.run-not-recorded')).toBe(1);
    expect(s.job.status().lastOutcome).toBe('changed');
    expect(s.fake.pending()).toBe(0);
  });

  it('while a child lingers after job.slow-to-end, request answers running, the next wake re-arms after gatedRetryMs without a spawn, and stop settles within 3000 ms of fake time', async () => {
    const r = rig({ ignoreKill: true });
    r.job.start();
    await r.fake.advance(WARM_UP);
    expect(r.job.cancel()).toBe(true);
    await r.fake.advance(10_000);
    expect(r.codes('job.slow-to-end')).toBe(1);
    expect(r.rows[0]?.row.stoppedBy).toBe('owner');
    expect(r.job.request({ force: true })).toEqual({ kind: 'running' });
    expect(r.job.cancel()).toBe(false);
    await r.fake.advance(DAY);
    expect(r.children).toHaveLength(1);
    expect(r.fake.nextDue()).toBe(WARM_UP + 10_000 + DAY + RETRY);
    const stopped = flag(r.job.stop());
    await r.fake.advance(2999);
    expect(stopped()).toBe(false);
    await r.fake.advance(1);
    expect(stopped()).toBe(true);
    expect(r.fake.pending()).toBe(0);
  });

  it('stop during a run writes a shutdown row and settles within 5000 ms of fake time, and a child that ignores the kill settles after 3000 ms plus the row, never 10000 ms', async () => {
    const r = rig();
    r.job.start();
    await r.fake.advance(WARM_UP);
    const stopped = flag(r.job.stop());
    await r.fake.advance(0);
    expect(stopped()).toBe(true);
    expect(r.rows.map((x) => x.row.stoppedBy)).toEqual(['shutdown']);
    expect(r.fake.pending()).toBe(0);

    const s = rig({ ignoreKill: true, append: 'pending' });
    s.job.start();
    await s.fake.advance(WARM_UP);
    const slow = flag(s.job.stop());
    await s.fake.advance(2999);
    expect(s.rows).toHaveLength(0);
    await s.fake.advance(1);
    expect(s.rows.map((x) => x.row.stoppedBy)).toEqual(['shutdown']);
    expect(slow()).toBe(false);
    s.answer('ok');
    await s.fake.advance(0);
    expect(slow()).toBe(true);
    expect(s.fake.pending()).toBe(0);
  });

  it('yielded runs for 72 h of fake time mark degraded and a changed run clears it, an 80 h old changed row is degraded at once and one 5 h in the future is not', async () => {
    const r = rig();
    r.job.start();
    for (let due = r.fake.nextDue(); due !== null && due < 72 * HOUR; due = r.fake.nextDue()) {
      await r.fake.advance(due - r.fake.clock.now());
      expect(r.job.cancel()).toBe(true);
      await r.fake.advance(0);
    }
    expect(r.rows.every((x) => x.row.outcome === 'yielded')).toBe(true);
    expect(r.rows.length).toBeGreaterThanOrEqual(3);
    await r.fake.advance(72 * HOUR - 1 - r.fake.clock.now());
    expect(r.job.status().degraded).toBe(false);
    await r.fake.advance(1);
    expect(r.job.status().degraded).toBe(true);
    await r.fake.advance((r.fake.nextDue() ?? 0) - r.fake.clock.now());
    r.close(r.children.length - 1, 0);
    await r.fake.advance(0);
    expect(r.job.status().degraded).toBe(false);

    const old = rig({ changed: { ...ROW, endedAt: WALL0 - 80 * HOUR } });
    old.job.start();
    expect(old.job.status().degraded).toBe(true);

    const future = rig({ changed: { ...ROW, endedAt: WALL0 + 5 * HOUR } });
    future.job.start();
    expect(future.job.status().degraded).toBe(false);
    future.env.presence = 'running';
    await future.fake.advance(72 * HOUR - 1);
    expect(future.job.status().degraded).toBe(false);
  });

  it('cancel during a run records stopped_by owner and yielded, and cancel on an in-process job or with no run answers false', async () => {
    const r = rig();
    r.job.start();
    expect(r.job.cancel()).toBe(false);
    await r.fake.advance(WARM_UP);
    expect(r.job.cancel()).toBe(true);
    await r.fake.advance(0);
    expect(r.rows[0]?.row).toMatchObject({
      stoppedBy: 'owner',
      outcome: 'yielded',
      exitCode: null,
    });
    expect(r.job.cancel()).toBe(false);

    const fake = fakeClock();
    const inProcess = createJob(
      { ...spec(), tick: async () => new Promise<never>(() => undefined) },
      { clock: fake.clock, wallMs: () => WALL0, rng: () => 0, presence: () => 'closed' },
    );
    expect(inProcess.request({ force: true })).toEqual({ kind: 'started' });
    expect(inProcess.request({ force: false })).toEqual({ kind: 'running' });
    expect(inProcess.cancel()).toBe(false);
    inProcess.stop();
  });

  it('a wall clock stepped back 2 h during a gated retry fires it on monotonic time', async () => {
    const r = rig();
    r.env.presence = 'running';
    r.job.start();
    await r.fake.advance(WARM_UP);
    expect(r.fake.nextDue()).toBe(WARM_UP + RETRY);
    r.env.wall -= 2 * HOUR;
    r.env.presence = 'closed';
    await r.fake.advance(RETRY - 1);
    expect(r.children).toHaveLength(0);
    await r.fake.advance(1);
    expect(r.children).toHaveLength(1);
  });

  it('a history read that fails logs job.history-unread once and wakes after warmUpMs as catch-up', async () => {
    const r = rig({ readsFail: true, rows: [{ ...ROW, endedAt: WALL0 - HOUR }] });
    expect(r.codes('job.history-unread')).toBe(1);
    r.job.start();
    expect(r.fake.nextDue()).toBe(WARM_UP);
    await r.fake.advance(WARM_UP);
    r.close(0, 0);
    await r.fake.advance(0);
    expect(r.rows[0]?.row.trigger).toBe('catch-up');
  });
});
