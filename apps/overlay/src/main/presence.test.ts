// @layer unit. S6 R26, AC26, S24 R18, AC12: presence posts each attach and detach with the profile's game and keeps the current state alive every 60000 ms; fake watcher, clock and client.
import type { GamePresenceReport } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { GameProfile } from './host-config.ts';
import { startPresence } from './presence.ts';

type Answer = Awaited<ReturnType<Parameters<typeof startPresence>[0]['client']['presence']>>;

const ok = (): Answer => ({
  kind: 'answer',
  status: 200,
  body: '{}',
  contentType: null,
  retryAfter: null,
  rateHeaders: {},
});

/** A fake world: a clock advanced by hand that fires the registered intervals, a watcher the test drives, every report recorded. */
const fakeWorld = (
  reply: (report: GamePresenceReport) => Answer = ok,
  game: GameProfile = 'poe2',
) => {
  let now = 1_000;
  const timers: { ms: number; next: number; tick: () => void; live: boolean }[] = [];
  const attach: (() => void)[] = [];
  const detach: (() => void)[] = [];
  const reports: GamePresenceReport[] = [];
  const lines: string[] = [];
  const presence = startPresence({
    watcher: {
      onAttach: (listener) => attach.push(listener),
      onDetach: (listener) => detach.push(listener),
    },
    client: {
      presence: async (report) => {
        reports.push(report);
        return Promise.resolve(reply(report));
      },
    },
    nowMs: () => now,
    every: (ms, tick) => {
      const timer = { ms, next: now + ms, tick, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    log: (line) => lines.push(line),
    game,
  });
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.live && t.next <= end).sort((a, b) => a.next - b.next)[0];
      if (due === undefined) {
        break;
      }
      now = due.next;
      due.next += due.ms;
      due.tick();
    }
    now = end;
  };
  const fire = (listeners: readonly (() => void)[]): void => {
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    presence,
    reports,
    lines,
    advance,
    attach: () => {
      fire(attach);
    },
    detach: () => {
      fire(detach);
    },
  };
};

/** Lets the reply chains of the fake client run (microtasks only, no timer). */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
};

describe('presence', () => {
  it('attach, detach and 130000 ms detached on a fake clock send running true, running false, then two keepalives with running false', () => {
    const world = fakeWorld();

    world.attach();
    world.advance(5_000);
    world.detach();
    world.advance(130_000);

    expect(world.reports).toEqual([
      { running: true, atMs: 1_000, game: 'poe2' },
      { running: false, atMs: 6_000, game: 'poe2' },
      { running: false, atMs: 61_000, game: 'poe2' },
      { running: false, atMs: 121_000, game: 'poe2' },
    ]);
  });

  it('sends nothing while the state is unknown and nothing for a repeated attach', () => {
    const world = fakeWorld();

    world.advance(60_000);
    world.attach();
    world.attach();

    expect(world.reports).toEqual([{ running: true, atMs: 61_000, game: 'poe2' }]);
  });

  it('drops a report the daemon does not answer and sends the state again on the next keepalive', async () => {
    let calls = 0;
    const world = fakeWorld(() => {
      calls += 1;
      return calls === 1 ? { kind: 'unreachable', cause: 'ECONNREFUSED' } : ok();
    });

    world.attach();
    await settle();
    world.advance(60_000);
    await settle();

    expect(world.reports.map((r) => r.running)).toEqual([true, true]);
    expect(world.lines).toContain('presence: running=true dropped: ECONNREFUSED');
  });

  it('stops the keepalive on stop', () => {
    const world = fakeWorld();

    world.detach();
    world.presence.stop();
    world.advance(180_000);

    expect(world.reports).toHaveLength(1);
  });
});

describe('presence by profile', () => {
  it('attach then detach under poe1 post running true then false with game poe1 and repeat every 60000 ms', () => {
    const world = fakeWorld(ok, 'poe1');

    world.attach();
    world.advance(5_000);
    world.detach();
    world.advance(120_000);

    expect(world.reports).toEqual([
      { running: true, atMs: 1_000, game: 'poe1' },
      { running: false, atMs: 6_000, game: 'poe1' },
      { running: false, atMs: 61_000, game: 'poe1' },
      { running: false, atMs: 121_000, game: 'poe1' },
    ]);
  });
});
