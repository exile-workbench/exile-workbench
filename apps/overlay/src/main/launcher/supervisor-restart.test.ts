// @layer unit. S16 R29a (amended 19.12.2026, review W2): a started daemon that ends itself with the restart exit code is started again at once, never as a crash; more than 3 such restarts within 300000 ms of the last ready stop the restarts with one alert, as R28's crash bound does.
import { DAEMON_RESTART_EXIT_CODE } from '@exile-workbench/contracts/daemon-place';
import { describe, expect, it } from 'vitest';
import { exitOf, readyAfter, world, type World } from './supervisor.testkit.ts';

// The daemon exits asking for a restart, `n` times, 500 ms apart.
const askRestarts = async (w: World, n: number): Promise<void> => {
  for (let i = 0; i < n; i += 1) {
    w.procs.at(-1)?.exit(exitOf(DAEMON_RESTART_EXIT_CODE));
    await w.clock.advance(500);
  }
};

// A started daemon, ready, whose log already holds its stop line.
const runningDaemon = async (): Promise<World> => {
  const w = world({ onSpawn: readyAfter(0) });
  w.supervisor.start();
  await w.clock.advance(1000);
  w.logRead.value = { lastLine: 'stopped', stopping: true };
  return w;
};

describe('supervisor asked-for restart', () => {
  it('three asked restarts in a row are each started again at once, with no alert', async () => {
    const w = await runningDaemon();

    await askRestarts(w, 3);

    expect(w.procs).toHaveLength(4);
    expect(w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'started' });
    expect(w.alerts).toEqual([]);
    expect(w.lines).toContain('launcher: the daemon asked for a restart, starting it again');
  });

  it('a fourth asked restart within 300000 ms of the last ready is not started, fails and alerts once', async () => {
    const w = await runningDaemon();

    await askRestarts(w, 4);
    await w.clock.advance(60_000);

    expect(w.procs).toHaveLength(4);
    expect(w.supervisor.view()).toEqual({
      kind: 'failed',
      reason: 'The daemon asked for 4 restarts in a row and was not restarted',
    });
    expect(w.alerts).toEqual([
      'The daemon asked for 4 restarts in a row and was not restarted. Its log is in C:\\ew-data\\logs.',
    ]);
  });

  it('an asked restart after 300000 ms of a ready daemon starts the count again', async () => {
    const w = await runningDaemon();

    await askRestarts(w, 3);
    await w.clock.advance(300_000);
    await askRestarts(w, 1);

    expect(w.procs).toHaveLength(5);
    expect(w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'started' });
  });
});
