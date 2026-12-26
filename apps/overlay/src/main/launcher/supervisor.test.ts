// @layer unit. S16 R26-R32, AC29-AC34 (amended 09.12.2026): the supervisor over a fake daemon process, a fake network and a fake clock: a slow start waits, an early exit and the bound name their cause, a retry resumes, a crash restarts with backoff up to a bound, a deliberate stop is never healed, a vanished reused daemon is replaced.
import { DAEMON_RESTART_EXIT_CODE } from '@exile-workbench/contracts/daemon-place';
import { describe, expect, it } from 'vitest';
import { viewText, type DaemonView } from './supervisor-state.ts';
import { withPriceCause } from './supervisor.ts';
import {
  exitOf,
  OWN_PLACE,
  readyAfter,
  world,
  type Proc,
  type Scene,
  type World,
} from './supervisor.testkit.ts';

const kindOf = (w: World): DaemonView['kind'] => w.supervisor.view().kind;

describe('supervisor start', () => {
  it('a daemon ready only after 30 s is waited for in a starting state whose elapsed time grows, then runs with one spawn', async () => {
    const w = world({ onSpawn: readyAfter(30_000) });
    w.supervisor.start();
    await w.clock.advance(12_000);

    expect(kindOf(w)).toBe('starting');
    expect(viewText(w.supervisor.view(), w.clock.now())).toBe(
      'the daemon is starting (12 s so far)',
    );
    await w.clock.advance(20_000);
    expect(w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'started' });
    expect(w.procs).toHaveLength(1);
    expect(w.procs[0]?.released).toBe(true);
  });

  it('a child exiting before ready fails the start with its daemon.<reason> line and the last log line, and no restart follows', async () => {
    const w = world({
      onSpawn: (proc, ww) => {
        ww.logs({ lastLine: 'store open', stopping: false });
        proc.exit(exitOf(1, 'daemon.store-locked: C:\\ew-data\\store is held by pid 42\n'));
      },
    });
    w.supervisor.start();
    await w.clock.advance(60_000);

    expect(w.supervisor.view()).toEqual({
      kind: 'failed',
      reason:
        'daemon.store-locked: C:\\ew-data\\store is held by pid 42, last log line: store open',
    });
    expect(w.procs).toHaveLength(1);
  });

  it('a child never ready fails at 180 s naming its running process, and a retry resumes that child instead of spawning another', async () => {
    const w = world({ onSpawn: readyAfter(Number.POSITIVE_INFINITY) });
    w.supervisor.start();
    await w.clock.advance(179_000);
    expect(kindOf(w)).toBe('starting');
    await w.clock.advance(2000);

    expect(w.supervisor.view()).toEqual({
      kind: 'failed',
      reason: 'the daemon started 180 s ago and is still not ready, its process runs',
    });
    w.daemon.readyAt = w.clock.now() + 5000;
    w.supervisor.retry();
    await w.clock.advance(6000);
    expect(w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'started' });
    expect(w.procs).toHaveLength(1);
  });

  it('an ask during the first 10 s waits for ready, an ask on an older start answers at once', async () => {
    const w = world({ onSpawn: readyAfter(4000) });
    w.supervisor.start();
    const asked = w.supervisor.awaitSettled();
    await w.clock.advance(5000);
    expect((await asked).kind).toBe('running');

    const slow = world({ onSpawn: readyAfter(60_000) });
    slow.supervisor.start();
    await slow.clock.advance(11_000);
    const late = await slow.supervisor.awaitSettled();
    expect(late.kind).toBe('starting');
  });
});

describe('supervisor crash', () => {
  it('a started daemon exiting 1 after ready restarts after 1000 ms and runs again, the panel state naming attempt 1 of 3', async () => {
    const w = world({ onSpawn: readyAfter(0) });
    w.supervisor.start();
    await w.clock.advance(1000);
    expect(kindOf(w)).toBe('running');

    w.procs[0]?.exit(exitOf(1));
    await w.clock.flush();
    expect(viewText(w.supervisor.view(), w.clock.now())).toBe(
      'the daemon stopped (exit code 1) and is restarting, attempt 1 of 3 (0 s so far)',
    );
    await w.clock.advance(999);
    expect(w.procs).toHaveLength(1);
    await w.clock.advance(1000);
    expect(w.procs).toHaveLength(2);
    expect(kindOf(w)).toBe('running');
  });

  it('a crash loop restarts three times with 1, 5 and 15 s backoff, then stops with the count, the last cause and one alert', async () => {
    const w = world({
      onSpawn: (proc, ww) => {
        if (proc.n === 1) {
          readyAfter(0)(proc, ww);
        } else {
          proc.exit(exitOf(3221225477));
        }
      },
    });
    w.supervisor.start();
    await w.clock.advance(1000);
    w.procs[0]?.exit(exitOf(1));
    await w.clock.advance(60_000);

    expect(w.procs).toHaveLength(4);
    expect(w.supervisor.view()).toEqual({
      kind: 'failed',
      reason: 'The daemon stopped 4 times in a row and was not restarted',
      detail: 'last: daemon exited with code 0xC0000005 (STATUS_ACCESS_VIOLATION) before ready',
    });
    expect(w.alerts).toEqual([
      'The daemon stopped 4 times in a row and was not restarted. Its log is in C:\\ew-data\\logs.',
    ]);
    await w.clock.advance(600_000);
    expect(w.procs).toHaveLength(4);
  });

  it('four crashes each 10 s after ready give three spawns and then failed, never a fifth spawn', async () => {
    const w = world({ onSpawn: readyAfter(0) });
    w.supervisor.start();
    await w.clock.advance(1000);
    for (let crash = 0; crash < 4; crash += 1) {
      await w.clock.advance(10_000);
      expect(kindOf(w)).toBe('running');
      w.procs.at(-1)?.exit(exitOf(1));
      await w.clock.advance(16_000);
    }

    expect(w.procs).toHaveLength(4);
    expect(w.supervisor.view()).toMatchObject({ kind: 'failed' });
    await w.clock.advance(600_000);
    expect(w.procs).toHaveLength(4);
  });

  it('a daemon ready for 300 s after three quick crashes restarts its next crash as attempt 1 of 3', async () => {
    const w = world({ onSpawn: readyAfter(0) });
    w.supervisor.start();
    await w.clock.advance(1000);
    for (let crash = 0; crash < 3; crash += 1) {
      w.procs.at(-1)?.exit(exitOf(1));
      await w.clock.advance(16_000);
    }
    expect(kindOf(w)).toBe('running');
    await w.clock.advance(300_000);
    w.procs.at(-1)?.exit(exitOf(1));
    await w.clock.flush();

    expect(w.supervisor.view()).toMatchObject({
      kind: 'starting',
      restarting: { attempt: 1, of: 3 },
    });
  });
});

describe('supervisor deliberate stops', () => {
  it('the overlay quit sends POST /shutdown and the exit that follows spawns nothing', async () => {
    const w = world({ onSpawn: readyAfter(0) });
    w.supervisor.start();
    await w.clock.advance(1000);
    await w.supervisor.quit();
    await w.clock.advance(60_000);

    expect(w.calls.filter((path) => path === '/shutdown')).toHaveLength(1);
    expect(w.procs).toHaveLength(1);
    expect(kindOf(w)).toBe('stopped');
  });

  it('a quit while the daemon is still starting stops the process this overlay started: POST /shutdown, else a kill', async () => {
    const w = world({ onSpawn: readyAfter(30_000) });
    w.supervisor.start();
    await w.clock.advance(5000);
    await w.supervisor.quit();
    await w.clock.advance(60_000);
    expect(w.calls.filter((path) => path === '/shutdown')).toHaveLength(1);
    expect(w.procs).toHaveLength(1);

    const deaf = world({ onSpawn: () => undefined });
    deaf.supervisor.start();
    await deaf.clock.advance(5000);
    await deaf.supervisor.quit();
    await deaf.clock.advance(60_000);
    expect(deaf.procs[0]?.killed).toBe(true);
    expect(deaf.procs).toHaveLength(1);
  });

  it('the deliberate restart sends POST /restart, the supervisor spawns once on exit 75 and it runs, never counted as a crash (review W4)', async () => {
    const w = world({ onSpawn: readyAfter(0) });
    w.supervisor.start();
    await w.clock.advance(1000);
    const restarted = w.supervisor.restart('league Forbidden Rites written');
    await w.clock.advance(1000);

    expect(await restarted).toEqual({ ok: true, value: undefined });
    expect([w.calls.includes('/restart'), w.calls.includes('/shutdown')]).toEqual([true, false]);
    expect(w.procs).toHaveLength(2);
    await w.clock.advance(60_000);
    expect(w.procs).toHaveLength(2);
    expect(kindOf(w)).toBe('running');
  });

  it('a deliberate restart waits for the old process up to the daemon stop ceiling of 85000 ms, never spawning beside it (S7 R8)', async () => {
    const slow = world({ onSpawn: readyAfter(0), shutdownLeavesProcess: true });
    slow.supervisor.start();
    await slow.clock.advance(1000);
    const restarted = slow.supervisor.restart('league written');
    // The port closed after the drain, the process still holds daemon.lock past the old 10000 ms wait.
    await slow.clock.advance(60_000);
    expect(slow.procs).toHaveLength(1);
    slow.procs[0]?.exit(exitOf(DAEMON_RESTART_EXIT_CODE));
    await slow.clock.advance(1000);
    expect(await restarted).toEqual({ ok: true, value: undefined });
    expect(slow.procs).toHaveLength(2);

    const stuck = world({ onSpawn: readyAfter(0), shutdownLeavesProcess: true });
    stuck.supervisor.start();
    await stuck.clock.advance(1000);
    const failed = stuck.supervisor.restart('league written');
    await stuck.clock.advance(85_000);
    expect(await failed).toEqual({
      ok: false,
      error: 'restart: the daemon still runs 85 s after POST /restart',
    });
    expect(stuck.procs).toHaveLength(1);
  });

  it('a daemon exiting 0 on its own, or 1 after logging stopping, is not restarted and the state says it was stopped', async () => {
    const zero = world({ onSpawn: readyAfter(0) });
    zero.supervisor.start();
    await zero.clock.advance(1000);
    zero.procs[0]?.exit(exitOf(0));
    await zero.clock.advance(60_000);
    expect(zero.procs).toHaveLength(1);
    expect(zero.supervisor.view()).toEqual({
      kind: 'failed',
      reason: 'the daemon was stopped (exit code 0) and is not restarted',
    });

    const logged = world({ onSpawn: readyAfter(0) });
    logged.supervisor.start();
    await logged.clock.advance(1000);
    logged.logRead.value = { lastLine: 'stopped', stopping: true };
    logged.procs[0]?.exit(exitOf(1));
    await logged.clock.advance(60_000);
    expect(logged.procs).toHaveLength(1);
    expect(kindOf(logged)).toBe('failed');
  });

  it('a reused daemon is never restarted on purpose: the restart only logs that the change applies at its next start', async () => {
    const w = world({ upAtStart: true, onSpawn: readyAfter(0) });
    w.supervisor.start();
    await w.clock.advance(100);
    expect(w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'reused' });

    expect(await w.supervisor.restart('league Forbidden Rites written')).toEqual({
      ok: true,
      value: undefined,
    });
    expect(w.calls).not.toContain('/restart');
    expect(w.lines).toContain(
      "launcher: league Forbidden Rites written, it applies at the daemon's next start",
    );
  });
});

describe('supervisor reused', () => {
  // A spawn beside a daemon that holds the port and the lock: it finds that out and exits after 900 ms.
  const refusedAfter900 =
    (reason: string) =>
    (proc: Proc, w: Scene): void => {
      w.after(900, () => {
        proc.exit(exitOf(1, reason));
      });
    };
  const IN_USE = 'daemon.port-in-use: 127.0.0.1:17860\n';

  it.each([
    { late: 1100, place: true },
    { late: 1500, place: true },
    { late: 1850, place: true },
    { late: 1500, place: false },
  ])(
    'a daemon that answers the launch probe after $late ms (daemon-place.json: $place) is reused once the spawn beside it exits: one spawn, no alert',
    async ({ late, place }) => {
      const w = world({
        upAtStart: true,
        statusMs: (n) => (n === 1 ? late : 0),
        reused: { ...OWN_PLACE, dir: place ? OWN_PLACE.dir : null, holdsLockMs: 0 },
        onSpawn: refusedAfter900(IN_USE),
      });
      w.supervisor.start();
      await w.clock.advance(1890);
      expect(kindOf(w)).toBe('starting');
      await w.clock.advance(120_000);

      expect(w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'reused' });
      expect(w.procs).toHaveLength(1);
      expect(w.alerts).toEqual([]);
    },
  );

  it('a daemon that dies right after its late answer fails the launch with the cause of the spawn, which is not repeated', async () => {
    const w = world({
      upAtStart: true,
      statusMs: (n) => (n === 1 ? 1500 : 0),
      onSpawn: refusedAfter900('daemon.store-damaged: core.db\n'),
    });
    w.supervisor.start();
    await w.clock.advance(1510);
    w.daemon.up = false;
    await w.clock.advance(120_000);

    expect(w.supervisor.view()).toEqual({
      kind: 'failed',
      reason: 'daemon.store-damaged: core.db',
    });
    expect(w.procs).toHaveLength(1);
  });

  it('a daemon whose every /status takes 1500 ms is reused and stays so for 10 minutes with the one spawn', async () => {
    const w = world({ upAtStart: true, statusMs: () => 1500, onSpawn: refusedAfter900(IN_USE) });
    w.supervisor.start();
    await w.clock.advance(600_000);

    expect(w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'reused' });
    expect(w.procs).toHaveLength(1);
  });

  it.each([
    { whose: "this copy's own", dir: OWN_PLACE.dir, revision: OWN_PLACE.revision, error: null },
    {
      whose: "another folder's",
      dir: 'D:\\other',
      revision: OWN_PLACE.revision,
      error: 'the daemon found running belongs to another copy',
    },
    {
      whose: "another build's",
      dir: OWN_PLACE.dir,
      revision: 'b'.repeat(40),
      error: 'the daemon found running is of another build',
    },
  ])(
    'a daemon reused by its late answer goes through the same ownership rule on a restart: $whose (S38 R17a)',
    async ({ dir, revision, error }) => {
      const w = world({
        upAtStart: true,
        statusMs: (n) => (n === 1 ? 1500 : 0),
        reused: { dir, revision, holdsLockMs: 0 },
        onSpawn: (proc, scene) => {
          (proc.n === 1 ? refusedAfter900(IN_USE) : readyAfter(0))(proc, scene);
        },
      });
      w.supervisor.start();
      await w.clock.advance(10_000);

      const restarted = w.supervisor.restart('the contact written', { reusedToo: true });
      await w.clock.advance(10_000);

      const done =
        error === null
          ? { ok: true, value: undefined }
          : { ok: false, error: `the contact written: not restarted, ${error}` };
      expect(await restarted).toEqual(done);
      expect(w.calls.filter((call) => call === '/restart')).toHaveLength(error === null ? 1 : 0);
      expect(w.procs).toHaveLength(error === null ? 2 : 1);
      expect(w.supervisor.view()).toMatchObject({
        kind: 'running',
        origin: error === null ? 'started' : 'reused',
      });
    },
  );

  it('a reused daemon that misses three probes is replaced by a launch, whose port-in-use exit fails naming the held port', async () => {
    const w = world({
      upAtStart: true,
      onSpawn: (proc) => {
        proc.exit(exitOf(1, 'daemon.port-in-use: 127.0.0.1:17860\n'));
      },
    });
    w.supervisor.start();
    await w.clock.advance(100);
    w.daemon.up = false;
    await w.clock.advance(14_000);
    expect(w.procs).toHaveLength(0);
    await w.clock.advance(5000);

    expect(w.procs).toHaveLength(1);
    expect(w.supervisor.view()).toEqual({
      kind: 'failed',
      reason: 'daemon.port-in-use: 127.0.0.1:17860',
    });
  });
});

describe('supervisor price cause', () => {
  it('an unreachable price hop answers that the daemon did not answer and to ask again, with the state when not running', async () => {
    const w = world({ onSpawn: readyAfter(0) });
    w.supervisor.start();
    await w.clock.advance(1000);
    const view = w.supervisor.view();
    if (view.kind !== 'running') {
      throw new Error('not running');
    }
    const client = withPriceCause(view.client, () => 'the daemon is starting (2 s so far)');
    w.daemon.up = false;

    expect(await client.price('{}')).toEqual({
      kind: 'unreachable',
      cause:
        'The daemon did not answer this price check. Ask again. the daemon is starting (2 s so far)',
    });
  });
});
