// @layer unit. S6 R25, AC25 (amended 23.12.2026): the overlay's quit stops the daemon it uses, started or reused, asks again until it is heard, waits for its process and ends one that outlives the stop ceiling; what it leaves running it says in the log; settings.json's keepRunning and a daemon of another data folder are left alone. Fake process, network and clock.
import { describe, expect, it } from 'vitest';
import { firstRunning } from './daemon-door.ts';
import {
  exitOf,
  OWN_PLACE,
  readyAfter,
  world,
  type Proc,
  type ReusedDaemon,
  type Scene,
  type World,
} from './supervisor.testkit.ts';

const FOUND = { ...OWN_PLACE, holdsLockMs: 0 } as const satisfies ReusedDaemon;
const FOREVER = Number.POSITIVE_INFINITY;

type Setup = Parameters<typeof world>[0];

/** An overlay that found a daemon running and uses it. */
const reusing = async (setup: Partial<Setup> = {}): Promise<World> => {
  const w = world({ upAtStart: true, reused: FOUND, onSpawn: readyAfter(0), ...setup });
  w.supervisor.start();
  await w.clock.advance(100);
  return w;
};

/** The quit under way: whether it settled is read as the clock moves. */
const quitting = (w: World): { readonly settled: () => boolean } => {
  const state = { settled: false };
  w.supervisor.quit().then(
    () => {
      state.settled = true;
    },
    () => undefined,
  );
  return { settled: () => state.settled };
};

const shutdowns = (w: World): number => w.calls.filter((path) => path === '/shutdown').length;

describe('the quit and a reused daemon', () => {
  it('stops it with one POST /shutdown and settles once its process is gone, not when the port closes', async () => {
    const w = await reusing({ reused: { ...FOUND, holdsLockMs: 3000 } });
    expect(w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'reused' });

    const quit = quitting(w);
    await w.clock.advance(2000);
    expect([shutdowns(w), quit.settled()]).toEqual([1, false]);
    await w.clock.advance(1500);

    expect([quit.settled(), w.kills]).toEqual([true, []]);
  });

  it('leaves it running when settings.json says keepRunning by the time of the quit', async () => {
    const settings: { daemon: { keepRunning?: boolean } } = { daemon: {} };
    const w = await reusing({ settings });
    settings.daemon.keepRunning = true;

    await w.supervisor.quit();

    expect([shutdowns(w), w.daemon.up]).toEqual([0, true]);
  });

  it("leaves another data folder's daemon alone: it refuses this folder's token", async () => {
    const w = await reusing({ refusesToken: true });

    await w.supervisor.quit();

    expect([w.daemon.up, w.kills]).toEqual([true, []]);
    expect(w.lines).toContain(
      'launcher: quit: the daemon on the port is of another data folder, left running',
    );
  });

  it('ends the process of one that answered and is still there 90000 ms later, past the 85000 ms its own stop may take', async () => {
    const w = await reusing({ reused: { ...FOUND, holdsLockMs: FOREVER } });

    const quit = quitting(w);
    await w.clock.advance(89_000);
    expect([quit.settled(), w.kills]).toEqual([false, []]);
    await w.clock.advance(1500);

    expect([quit.settled(), w.kills]).toEqual([true, [w.reusedPid]]);
  });

  it('ends nothing when the number went to another program between the last look and the end of the wait', async () => {
    const w = await reusing({ reused: { ...FOUND, holdsLockMs: FOREVER } });

    const quit = quitting(w);
    await w.clock.advance(60_000);
    w.reusedNumber.taken = true;
    await w.clock.advance(31_000);

    expect([quit.settled(), w.kills]).toEqual([true, []]);
  });

  it('says so in the log when Windows refuses to end the process', async () => {
    const w = await reusing({
      reused: { ...FOUND, holdsLockMs: FOREVER },
      killFails: 'kill EPERM',
    });

    quitting(w);
    await w.clock.advance(91_000);

    expect(w.lines.at(-1)).toBe(
      'launcher: quit: process 4242 was not ended, left running: kill EPERM',
    );
  });

  it.each([
    { what: 'daemon-place.json names it', reused: FOUND },
    { what: 'it has not written daemon-place.json yet', reused: { ...FOUND, dir: null } },
  ])(
    'asks one that does not listen yet again until it hears, and ends nothing: $what',
    async ({ reused }) => {
      const w = await reusing({ reused });
      w.daemon.up = false;

      const quit = quitting(w);
      await w.clock.advance(20_000);
      expect(quit.settled()).toBe(false);
      w.daemon.up = true;
      await w.clock.advance(2000);

      expect([quit.settled(), w.daemon.up, w.kills]).toEqual([true, false, []]);
    },
  );

  it('with an unreadable token neither waits nor ends anything, and says why the daemon is left running', async () => {
    const w = await reusing({ noToken: true });

    await w.supervisor.quit();

    expect([w.daemon.up, w.kills]).toEqual([true, []]);
    expect(w.lines.at(-1)).toBe(
      "launcher: quit: the daemon's token file cannot be read, so it was not asked to stop: one that runs is left running",
    );
  });

  it('with an unreadable process list it still waits for the process, ends nothing it cannot name and says so', async () => {
    const w = await reusing({ listFails: true });
    w.daemon.up = false;

    const quit = quitting(w);
    await w.clock.advance(60_000);
    expect(quit.settled()).toBe(false);
    await w.clock.advance(31_000);

    expect([quit.settled(), w.kills]).toEqual([true, []]);
    expect(w.lines.at(-1)).toBe(
      'launcher: quit: the process list cannot be read, so whether a daemon still runs is not known: one that does is left running',
    );
  });

  it('ends the process of one that does not answer POST /shutdown', async () => {
    const w = await reusing();
    w.daemon.up = false;

    const quit = quitting(w);
    await w.clock.advance(91_000);

    expect([quit.settled(), w.kills]).toEqual([true, [w.reusedPid]]);
  });

  it("neither waits for nor ends another program that has a dead daemon's process number", async () => {
    const w = await reusing();
    w.daemon.up = false;
    w.reusedNumber.taken = true;

    await w.supervisor.quit();

    expect(w.kills).toEqual([]);
  });
});

describe('the quit and a daemon this overlay started', () => {
  it('stops the daemon started from outside in its place, though the view says the first one was stopped', async () => {
    const w = world({ reused: FOUND, onSpawn: readyAfter(0) });
    w.supervisor.start();
    await w.clock.advance(1000);
    w.procs[0]?.exit(exitOf(0));
    await w.clock.advance(100);
    w.daemon.holder = 0;
    w.daemon.up = true;
    expect(w.supervisor.view().kind).toBe('failed');

    await w.supervisor.quit();

    expect([shutdowns(w), w.daemon.up]).toEqual([1, false]);
  });

  it('ends its process when it answered and is still there 90000 ms later', async () => {
    const w = world({ onSpawn: readyAfter(0), shutdownLeavesProcess: true });
    w.supervisor.start();
    await w.clock.advance(1000);

    const quit = quitting(w);
    await w.clock.advance(89_000);
    expect([quit.settled(), w.procs[0]?.killed]).toEqual([false, false]);
    await w.clock.advance(1500);

    expect([quit.settled(), w.procs[0]?.killed]).toEqual([true, true]);
  });

  it('beside a late daemon it ends its own process first, then stops that daemon (AC25)', async () => {
    const besideIt = (proc: Proc, scene: Scene): void => {
      scene.after(900, () => {
        proc.exit(exitOf(1, 'daemon.port-in-use: 127.0.0.1:17860\n'));
      });
    };
    const w = world({
      upAtStart: true,
      reused: FOUND,
      statusMs: (n) => (n === 1 ? 1500 : 0),
      onSpawn: besideIt,
    });
    w.supervisor.start();
    await w.clock.advance(1700);

    await w.supervisor.quit();

    expect(w.procs.map((p) => p.killed)).toEqual([true]);
    expect([shutdowns(w), w.daemon.up]).toEqual([1, false]);
  });
});

describe('the wait for a first running state', () => {
  it('ends with none once the overlay is quitting, so a quit while the daemon starts is not held by it', async () => {
    const w = world({ onSpawn: () => undefined });
    w.supervisor.start();
    const seen: unknown[] = [];
    firstRunning(w.supervisor).then(
      (view) => seen.push(view),
      () => undefined,
    );
    await w.clock.advance(5000);
    expect(seen).toEqual([]);

    w.supervisor.detach();
    await w.clock.advance(0);

    expect(seen).toEqual([null]);
  });
});
