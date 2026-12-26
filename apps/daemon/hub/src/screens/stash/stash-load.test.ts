// @layer unit. S31 R5, R6: the Stash loader's newest-request rule, a tracked write over a read in flight, and a disposed loader.
import { describe, expect, it } from 'vitest';
import { fakeDaemon, ok, statusOf, type Reply } from '../../hub-daemon.testing.ts';
import { readErrorText } from '../../shell/api.ts';
import { createStashLoader } from './stash-load.ts';
import type { StashSnapshot } from './stash-view.ts';

const tabsBody = (tracked: 'on' | 'off'): unknown => ({
  league: 'Mercenaries',
  tabs: [
    {
      id: 'a/1',
      name: 'Currency',
      type: 'CurrencyStash',
      tabIndex: 0,
      colour: null,
      tracked: tracked === 'on',
      firstSeenAtMs: 1,
      lastSeenAtMs: 2,
    },
  ],
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 50; i += 1) {
    await Promise.resolve();
  }
};

// A loader over answers in order: each /stash/tabs read and each PUT takes its queue's next reply.
const world = (queues: { readonly tabs: Promise<Reply>[]; readonly puts?: Promise<Reply>[] }) => {
  const daemon = fakeDaemon(async (path, init) => {
    if (init.method === 'PUT') {
      return queues.puts?.shift() ?? ok(tabsBody('off'));
    }
    if (path === '/status') {
      return ok(statusOf({ poe1League: 'Mercenaries', workers: ['stash-watch-poe1'] }));
    }
    return path.startsWith('/stash/tabs')
      ? (queues.tabs.shift() ?? ok(tabsBody('on')))
      : ok({ league: 'Mercenaries', snapshots: [], next: null });
  });
  return { ...daemon, loader: createStashLoader({ read: daemon.deps.read, readErrorText }) };
};

const trackedOf = (loader: ReturnType<typeof createStashLoader>): boolean | undefined => {
  const state = loader.state();
  return state.kind === 'ready' ? state.tabs[0]?.tracked : undefined;
};

const tab = (id: string, tracked: 'on' | 'off'): unknown => ({
  id,
  name: id,
  type: 'PremiumStash',
  tabIndex: 0,
  colour: null,
  tracked: tracked === 'on',
  firstSeenAtMs: 1,
  lastSeenAtMs: 2,
});
const two = (a: 'on' | 'off', b: 'on' | 'off', league = 'Mercenaries'): Reply =>
  ok({ league, tabs: [tab('a', a), tab('b', b)] });
const switches = (loader: ReturnType<typeof createStashLoader>): readonly boolean[] => {
  const state = loader.state();
  return state.kind === 'ready' ? state.tabs.map((t) => t.tracked) : [];
};

const snapshot = (id: number, complete: StashSnapshot['complete']): unknown => ({
  id,
  takenAtMs: 1_796_000_000_000 + id,
  closedAtMs: 1,
  complete,
  totalChaos: complete === true ? id : null,
  divineChaos: null,
  passAtMs: null,
  tabsWalked: 1,
  error: null,
});

// The snapshots route over ids newest first: a page of 200, next the last id of a full page.
const pagedWorld = (ids: () => readonly number[], complete: ReadonlySet<number> | 'all') => {
  const refuse = { on: false };
  const daemon = fakeDaemon((path) => {
    if (path === '/status') {
      return ok(statusOf({ poe1League: 'Mercenaries' }));
    }
    if (path.startsWith('/stash/tabs')) {
      return ok(tabsBody('on'));
    }
    if (refuse.on) {
      return { kind: 'refused', status: 503, error: null };
    }
    const before = Number(new URLSearchParams(path.split('?')[1]).get('before') ?? Infinity);
    const page = ids()
      .filter((id) => id < before)
      .slice(0, 200);
    return ok({
      league: 'Mercenaries',
      snapshots: page.map((id) => snapshot(id, complete === 'all' || complete.has(id))),
      next: page.length < 200 ? null : (page.at(-1) ?? null),
    });
  });
  const loader = createStashLoader({ read: daemon.deps.read, readErrorText });
  const pages = (): readonly string[] => daemon.paths.filter((p) => p.includes('/snapshots'));
  return { ...daemon, refuse, loader, pages };
};
const down = (from: number): readonly number[] => Array.from({ length: from }, (_, i) => from - i);
const idsOf = (loader: ReturnType<typeof createStashLoader>): readonly number[] => {
  const state = loader.state();
  return state.kind === 'ready' ? state.snapshots.map((s) => s.id) : [];
};
const settleLong = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) {
    await settle();
  }
};

describe('Stash chart pages', () => {
  it('the first read pages through next to the league end and a refresh reads the newest page only', async () => {
    let newest = 450;
    const { loader, paths, pages } = pagedWorld(() => down(newest), 'all');
    loader.start();
    await settleLong();
    expect(idsOf(loader)).toEqual(down(450));
    expect(pages()).toHaveLength(3);
    paths.length = 0;
    newest = 452;
    loader.start();
    await settleLong();
    expect(idsOf(loader)).toEqual(down(452));
    expect(pages()).toEqual(['/stash/snapshots?league=Mercenaries&limit=200']);
    // A refresh far behind pages on until it meets the held rows.
    paths.length = 0;
    newest = 900;
    loader.start();
    await settleLong();
    expect(idsOf(loader)).toEqual(down(900));
    expect(pages()).toHaveLength(3);
  });

  it('3,000 rows are the most it holds, and a complete walk behind 200 partial ones is found', async () => {
    const long = pagedWorld(() => down(3500), 'all');
    long.loader.start();
    await settleLong();
    expect(idsOf(long.loader)).toHaveLength(3000);
    expect(long.pages()).toHaveLength(15);
    const hidden = pagedWorld(() => down(250), new Set([5]));
    hidden.loader.start();
    await settleLong();
    expect(idsOf(hidden.loader)).toContain(5);
  });

  it('a refused refresh keeps the held rows with its text until a read answers', async () => {
    const { loader, refuse } = pagedWorld(() => down(3), 'all');
    loader.start();
    await settleLong();
    refuse.on = true;
    loader.start();
    await settleLong();
    expect(idsOf(loader)).toEqual([3, 2, 1]);
    expect(loader.state()).toMatchObject({ kind: 'ready', failure: 'HTTP 503' });
    refuse.on = false;
    loader.start();
    await settleLong();
    expect(loader.state()).toMatchObject({ kind: 'ready', failure: null });
  });
});

describe('Stash tracked writes', () => {
  it('two writes answered out of order keep both switches', async () => {
    const a = Promise.withResolvers<Reply>();
    const b = Promise.withResolvers<Reply>();
    const { loader } = world({
      tabs: [Promise.resolve(two('off', 'off'))],
      puts: [a.promise, b.promise],
    });
    loader.start();
    await settle();
    loader.track('a', { tracked: true });
    loader.track('b', { tracked: true });
    b.resolve(two('on', 'on'));
    await settle();
    a.resolve(two('on', 'off'));
    await settle();
    expect(switches(loader)).toEqual([true, true]);
  });

  it('a second press of a tab in flight sends no second write', async () => {
    const a = Promise.withResolvers<Reply>();
    const { loader, paths } = world({
      tabs: [Promise.resolve(two('off', 'off'))],
      puts: [a.promise],
    });
    loader.start();
    await settle();
    loader.track('a', { tracked: true });
    loader.track('a', { tracked: false });
    await settle();
    expect(paths.filter((p) => p.startsWith('PUT'))).toHaveLength(1);
    a.resolve(two('on', 'off'));
    await settle();
    expect(switches(loader)).toEqual([true, false]);
  });

  it("a write of the old league answered after the league changed leaves the new league's tabs", async () => {
    const put = Promise.withResolvers<Reply>();
    const leagues = ['Mercenaries', 'Standard'];
    const daemon = fakeDaemon(async (path, init) => {
      if (init.method === 'PUT') {
        return put.promise;
      }
      if (path === '/status') {
        return ok(statusOf({ poe1League: leagues.shift() ?? 'Standard' }));
      }
      const league = path.includes('Standard') ? 'Standard' : 'Mercenaries';
      return path.startsWith('/stash/tabs')
        ? two('off', 'off', league)
        : ok({ league, snapshots: [], next: null });
    });
    const loader = createStashLoader({ read: daemon.deps.read, readErrorText });
    loader.start();
    await settle();
    loader.track('a', { tracked: true });
    loader.start();
    await settle();
    put.resolve(two('on', 'off'));
    await settle();
    expect(loader.state()).toMatchObject({ kind: 'ready', league: 'Standard' });
    expect(switches(loader)).toEqual([false, false]);
  });
});

describe('Stash loader', () => {
  it('a re-read started later wins over the late answer of the earlier one', async () => {
    const late = Promise.withResolvers<Reply>();
    const { loader } = world({ tabs: [late.promise, Promise.resolve(ok(tabsBody('off')))] });
    loader.start();
    await settle();
    loader.start();
    await settle();
    expect(trackedOf(loader)).toBe(false);
    late.resolve(ok(tabsBody('on')));
    await settle();
    expect(trackedOf(loader)).toBe(false);
  });

  it('a read in flight when a write settles is asked again, so its old switch never paints', async () => {
    const held = Promise.withResolvers<Reply>();
    const { loader, paths } = world({
      tabs: [
        Promise.resolve(ok(tabsBody('on'))),
        held.promise,
        Promise.resolve(ok(tabsBody('off'))),
      ],
    });
    loader.start();
    await settle();
    loader.start();
    await settle();
    loader.track('a/1', { tracked: false });
    await settle();
    expect(paths).toContain('PUT /stash/tabs/a%2F1?league=Mercenaries');
    held.resolve(ok(tabsBody('on')));
    await settle();
    expect(trackedOf(loader)).toBe(false);
    expect(loader.writes().busy.size).toBe(0);
  });

  it('a league that is no name is an error, and a disposed loader paints nothing more', async () => {
    const bad = fakeDaemon(() => ok(statusOf({ poe1League: '..' })));
    const badLoader = createStashLoader({ read: bad.deps.read, readErrorText });
    badLoader.start();
    await settle();
    expect(badLoader.state()).toMatchObject({
      kind: 'error',
      text: 'the PoE1 league ".." is not a league name',
      off: true,
    });

    const held = Promise.withResolvers<Reply>();
    const { loader } = world({ tabs: [held.promise] });
    loader.start();
    await settle();
    loader.dispose();
    held.resolve(ok(tabsBody('on')));
    await settle();
    expect(loader.state()).toEqual({ kind: 'loading' });
  });
});
