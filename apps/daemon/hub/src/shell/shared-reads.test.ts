// @layer unit. S14 HS9, R21: one GET per path for reads asked together and during the load, a fresh one after a bus frame, a write, a later resync or a failure.
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { fakeDaemon, ok, type Reply } from '../hub-daemon.testing.ts';
import { shareReads } from './shared-reads.ts';

const S = z.object({ n: z.number() });

const setup = (answer: () => Reply = () => ok({ n: 1 })) => {
  const daemon = fakeDaemon(answer);
  const clock = { now: 0 };
  return { ...daemon, clock, shared: shareReads(daemon.deps, () => clock.now) };
};

describe('shareReads', () => {
  it('two reads of one path together send one request, each parsed by its own schema', async () => {
    const { shared, paths, clock } = setup();
    clock.now = 60_000;
    const [a, b] = await Promise.all([
      shared.read('/status', S),
      shared.read('/status', z.object({ n: z.string() })),
    ]);
    expect(paths).toEqual(['/status']);
    expect(a).toEqual({ kind: 'ok', status: 200, value: { n: 1 } });
    expect(b.kind).toBe('unparsed');
    await shared.read('/status', S);
    expect(paths).toHaveLength(2);
  });

  it("the first hello joins a load's read still under way and asks again for one already answered, a later resync asks once for all its reads", async () => {
    const { shared, paths, clock, resync } = setup();
    const read = (): void => {
      shared.read('/status', S).catch(() => undefined);
    };
    shared.onResync(read);
    shared.onResync(read);
    const load = shared.read('/status', S);
    clock.now = 400;
    resync();
    await load;
    expect(paths).toHaveLength(1);
    clock.now = 500;
    resync();
    expect(paths).toHaveLength(2);
    await shared.read('/status', S);
    expect(paths).toHaveLength(2);
    clock.now = 5000;
    resync();
    expect(paths).toHaveLength(3);
  });

  it('an answer the load is past is let go', async () => {
    const { shared, clock } = setup();
    const held = vi.spyOn(Map.prototype, 'delete');
    await shared.read('/logs?page=1', S);
    clock.now = 60_000;
    await shared.read('/logs?page=2', S);
    expect(held.mock.calls.map(([key]: readonly unknown[]) => key)).toEqual([
      '/logs?page=1',
      '/logs?page=2',
    ]);
    held.mockRestore();
  });

  it('a frame, a write and a failure are each followed by a fresh request', async () => {
    const replies: Reply[] = [{ kind: 'down', cause: 'x' }];
    const { shared, paths, emit } = setup(() => replies.pop() ?? ok({ n: 1 }));
    expect((await shared.read('/status', S)).kind).toBe('down');
    expect((await shared.read('/status', S)).kind).toBe('ok');
    expect(paths).toHaveLength(2);

    shared.on('settings.changed', () => {
      shared.read('/status', S).catch(() => undefined);
    });
    emit('settings.changed', {});
    expect(paths).toHaveLength(3);

    await shared.read('/leagues/switch', S, { method: 'POST' });
    await shared.read('/status', S);
    expect(paths.slice(3)).toEqual(['POST /leagues/switch', '/status']);
  });
});
