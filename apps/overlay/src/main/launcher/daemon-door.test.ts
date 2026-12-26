// @layer unit. S16 R27, R34 (amended 09.12.2026): the routes' daemon answers a starting, restarting or failed supervisor with the typed state; a failed one says a press starts it and only its retry does.
import { describe, expect, it } from 'vitest';
import { daemonDoor } from './daemon-door.ts';
import type { DaemonView } from './supervisor-state.ts';

const door = (views: DaemonView[]) => {
  const retries: number[] = [];
  const state = { view: views[0] ?? { kind: 'stopped' } };
  const supervisor = {
    view: () => state.view,
    awaitSettled: async () => Promise.resolve(state.view),
    retry: () => {
      retries.push(1);
      state.view = views[1] ?? state.view;
    },
  };
  return { ask: daemonDoor(supervisor, () => 23_400), retries };
};

describe('daemon door', () => {
  it('a starting and a restarting supervisor answer their typed state with the elapsed seconds and the attempt', async () => {
    expect(await door([{ kind: 'starting', sinceMs: 0, restarting: null }]).ask()).toMatchObject({
      daemon: { state: 'starting', elapsedSec: 23, attempt: null, of: null },
    });
    expect(
      await door([
        {
          kind: 'starting',
          sinceMs: 20_000,
          restarting: { attempt: 2, of: 3, cause: 'exit code 1' },
        },
      ]).ask(),
    ).toMatchObject({ daemon: { state: 'restarting', elapsedSec: 3, attempt: 2, of: 3 } });
  });

  it('a failed supervisor says a press starts it, retries nothing by itself, and its retry answers the start it began', async () => {
    const d = door([
      {
        kind: 'failed',
        reason: 'The daemon stopped 4 times in a row and was not restarted',
        detail: 'last: exit code 0xC0000005 (STATUS_ACCESS_VIOLATION)',
      },
      { kind: 'starting', sinceMs: 23_400, restarting: null },
    ]);
    const failed = await d.ask();

    expect(failed).toMatchObject({
      kind: 'failed',
      reason:
        'The daemon stopped 4 times in a row and was not restarted. Press the price key again to start it.',
      detail: 'last: exit code 0xC0000005 (STATUS_ACCESS_VIOLATION)',
      daemon: { state: 'failed' },
    });
    expect(d.retries).toEqual([]);
    const retried = failed.kind === 'failed' ? failed.retry?.() : undefined;
    expect(d.retries).toEqual([1]);
    expect(retried).toMatchObject({ daemon: { state: 'starting', elapsedSec: 0 } });
  });
});
