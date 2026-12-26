// @layer unit. S31 AC5, AC6, R5, R6, R8: the Stash screen over a fake daemon: total, chart, tabs, the tracked switch's every outcome and the empty states.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok, statusOf, type Reply } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import StashScreen from './StashScreen.vue';

const at = (day: number, hour: number, minute: number): number =>
  new Date(2026, 10, day, hour, minute).getTime();

const tab = (id: string, tabIndex: number, type: string): Record<string, unknown> => ({
  id,
  name: `Tab ${id}`,
  type,
  tabIndex,
  colour: null,
  tracked: type !== 'NormalStash',
  firstSeenAtMs: at(1, 9, 0),
  lastSeenAtMs: at(30, 9, 5),
});

const tabsBody = (tracked: Readonly<Record<string, boolean>> = {}): unknown => ({
  league: 'Mercenaries',
  tabs: [
    tab('a', 0, 'CurrencyStash'),
    tab('b', 1, 'PremiumStash'),
    tab('c', 2, 'NormalStash'),
    tab('d', 3, 'DivinationCardStash'),
  ].map((t) => ({ ...t, tracked: tracked[String(t['id'])] ?? t['tracked'] })),
});

type Walk = {
  readonly id: number;
  readonly takenAtMs: number;
  readonly totalChaos: number | null;
  readonly divineChaos?: number | null;
  readonly passAtMs?: number | null;
  readonly itemCounts?: { readonly priced: number; readonly total: number };
};

const walk = (w: Walk): unknown => ({
  closedAtMs: w.takenAtMs + 60_000,
  complete: true,
  divineChaos: 200,
  passAtMs: at(30, 13, 0),
  tabsWalked: 3,
  error: null,
  ...w,
});

const snapshotsBody = (walks: readonly unknown[]): unknown => ({
  league: 'Mercenaries',
  snapshots: walks,
  next: null,
});

const THREE = [
  { id: 3, takenAtMs: new Date(2026, 10, 30, 14, 5).getTime(), totalChaos: 500 },
  { id: 2, takenAtMs: new Date(2026, 10, 29, 14, 5).getTime(), totalChaos: 450 },
  { id: 1, takenAtMs: new Date(2026, 10, 28, 4, 5).getTime(), totalChaos: 400 },
] as const satisfies readonly Walk[];

type World = {
  readonly status?: unknown;
  readonly tabs?: () => Reply;
  readonly snapshots?: unknown;
  readonly put?: (path: string) => Reply | Promise<Reply>;
};

const ON = ['stash-watch-poe1'] as const;

const mounted = async (world: World = {}) => {
  const status = world.status ?? statusOf({ poe1League: 'Mercenaries', workers: ON });
  const daemon = fakeDaemon(async (path, init) => {
    if (init.method === 'PUT') {
      return world.put?.(path) ?? ok(tabsBody());
    }
    if (path === '/status') {
      return ok(status);
    }
    return path.startsWith('/stash/tabs')
      ? (world.tabs?.() ?? ok(tabsBody()))
      : ok(world.snapshots ?? snapshotsBody(THREE.map(walk)));
  });
  const wrapper = mount(StashScreen, {
    props: { game: 'poe1', query: {} },
    global: { provide: { [HUB_DEPS]: daemon.deps } },
    attachTo: document.body,
  });
  await flushPromises();
  const switchOf = (name: string) => wrapper.get(`[role="switch"][aria-label="track ${name}"]`);
  return { ...daemon, wrapper, switchOf };
};

// Settles pending promises on the fake clock.
const flushPromises = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

// Vue's dev build arms a devtools timer at its first mount.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Stash screen', () => {
  it('the fixture answers of 4 tabs and 3 complete snapshots show the 4 tabs with their switches, the newest total in chaos and divines, a 3-point chart labelled DD.MM.YYYY HH:mm, a dash when divine_chaos is null, and one re-read per stash.snapshot event', async () => {
    const { wrapper, paths, emit } = await mounted();
    const READS = [
      '/status',
      '/stash/tabs?league=Mercenaries',
      '/stash/snapshots?league=Mercenaries&limit=200',
    ];
    expect(paths).toEqual(READS);
    const rows = wrapper.findAll('tbody tr').map((r) => r.findAll('td').map((c) => c.text()));
    expect(rows).toEqual([
      ['Tab a', 'Currency', '30.11.2026 09:05', ''],
      ['Tab b', 'Premium', '30.11.2026 09:05', ''],
      ['Tab c', 'Normal', '30.11.2026 09:05', ''],
      ['Tab d', 'Divination card', '30.11.2026 09:05', ''],
    ]);
    expect(wrapper.findAll('[role="switch"]').map((s) => s.attributes('aria-checked'))).toEqual([
      'true',
      'true',
      'false',
      'true',
    ]);
    expect(wrapper.get('[aria-label="wealth in chaos"]').text()).toBe('500 chaos');
    expect(wrapper.get('[aria-label="wealth in divines"]').text()).toBe('2.5 divine');
    expect(wrapper.text()).toContain('30.11.2026 14:05');
    expect(wrapper.text()).toContain('poe.ninja pass of 30.11.2026 13:00');
    expect(wrapper.findAll('svg rect title').map((t) => t.text())).toEqual([
      '28.11.2026 04:05  400 chaos',
      '29.11.2026 14:05  450 chaos',
      '30.11.2026 14:05  500 chaos',
    ]);
    expect(wrapper.get('figcaption').text()).toBe('28.11.2026 04:0530.11.2026 14:05');

    paths.length = 0;
    emit('stash.snapshot', { league: 'Mercenaries', id: 4, complete: true });
    await flushPromises();
    expect(paths).toEqual(READS);
    wrapper.unmount();
    paths.length = 0;
    emit('stash.snapshot', { league: 'Mercenaries', id: 5, complete: true });
    expect(paths).toEqual([]);

    const noRate = await mounted({
      snapshots: snapshotsBody([walk({ ...THREE[0], divineChaos: null })]),
    });
    expect(noRate.wrapper.get('[aria-label="wealth in divines"]').text()).toBe('—');
    noRate.wrapper.unmount();
  });

  it('a total no pass priced reads unknown, never 0, and the chart keeps its gap', async () => {
    const { wrapper } = await mounted({
      snapshots: snapshotsBody([
        walk({ id: 9, takenAtMs: at(30, 15, 0), totalChaos: null, divineChaos: null }),
        ...THREE.map(walk),
      ]),
    });
    expect(wrapper.get('[aria-label="wealth in chaos"]').text()).toBe('unknown');
    expect(wrapper.get('[aria-label="wealth in divines"]').text()).toBe('—');
    expect(wrapper.findAll('svg rect')).toHaveLength(3);
    wrapper.unmount();
  });

  // S29 R14: the total sums the priced items and is null only with no pass; the snapshot's counts (TS-MOD-27) tell a pass
  // that priced none of the items (a new league's first pass) from a stash worth nothing.
  it('a walk with no pass reads unknown, a dash and no poe.ninja pass to price it; a pass that priced none of N reads unknown and says so; and the chart leaves it out', async () => {
    const noPass = await mounted({
      snapshots: snapshotsBody([
        walk({
          id: 9,
          takenAtMs: at(30, 15, 0),
          totalChaos: null,
          divineChaos: null,
          passAtMs: null,
        }),
      ]),
    });
    const wealth = (w: typeof noPass.wrapper) => [
      w.get('[aria-label="wealth in chaos"]').text(),
      w.get('[aria-label="wealth in divines"]').text(),
    ];
    expect(wealth(noPass.wrapper)).toEqual(['unknown', '—']);
    expect(noPass.wrapper.text()).toContain('no poe.ninja pass to price it');
    noPass.wrapper.unmount();

    // The other counted states (some priced, an empty stash) are the view model's: stash-view.test.ts.
    const pricedNothing = await mounted({
      snapshots: snapshotsBody([
        walk({
          id: 9,
          takenAtMs: at(30, 15, 0),
          totalChaos: 0,
          itemCounts: { priced: 0, total: 1472 },
        }),
        ...THREE.map(walk),
      ]),
    });
    expect(wealth(pricedNothing.wrapper)).toEqual(['unknown', '—']);
    expect(pricedNothing.wrapper.text()).toContain('poe.ninja pass of 30.11.2026 13:00');
    expect(pricedNothing.wrapper.text()).toContain(
      'the poe.ninja pass priced none of the 1,472 items',
    );
    expect(pricedNothing.wrapper.findAll('svg rect')).toHaveLength(3);
    pricedNothing.wrapper.unmount();
  });

  it('no snapshot, no tab and a worker off paint their texts, no league its banner, and a refused read its banner', async () => {
    const empty = await mounted({
      status: statusOf({ poe1League: 'Mercenaries' }),
      tabs: () => ok({ league: 'Mercenaries', tabs: [] }),
      snapshots: snapshotsBody([]),
    });
    expect(empty.wrapper.text()).toContain('no stash snapshot yet');
    expect(empty.wrapper.text()).toContain('Stash watch is off, so no new snapshot is taken.');
    expect(empty.wrapper.get('a[href^="#/run/jobs"]').text()).toBe('Turn it on in Jobs');
    expect(empty.wrapper.get('h2').text()).toBe('Stash');
    expect(empty.wrapper.text()).toContain('no stash tab listed yet');
    expect(empty.wrapper.find('[role="alert"]').exists()).toBe(false);
    empty.wrapper.unmount();

    const noLeague = await mounted({ status: statusOf({ poe1League: '', workers: ON }) });
    expect(noLeague.wrapper.text()).toContain(
      'no PoE1 league is set, pick it here: tray icon, Configure Exile Workbench...',
    );
    const link = noLeague.wrapper.get('a[href="/hub/launcher.html?game=poe1"]');
    expect(link.text()).toBe('Open Configure');
    expect(noLeague.paths).toEqual(['/status']);
    noLeague.wrapper.unmount();

    const down = await mounted({
      tabs: () => ({
        kind: 'refused',
        status: 503,
        error: { code: 'internal_error', message: 'PoE1 store unavailable' },
      }),
    });
    expect(down.wrapper.get('[role="alert"]').text()).toContain('PoE1 store unavailable');
    down.wrapper.unmount();
  });

  it('TS-MOD-25: a tab list cut at its cap shows the first 1,000 tabs Badge, a whole one none', async () => {
    const whole = await mounted({ tabs: () => ok(tabsBody()) });
    expect(whole.wrapper.text()).not.toContain('first 1,000 tabs');
    whole.wrapper.unmount();

    const tabs = tabsBody();
    const cut = await mounted({
      tabs: () =>
        ok(typeof tabs === 'object' && tabs !== null ? { ...tabs, truncated: true } : tabs),
    });
    expect(cut.wrapper.text()).toContain('first 1,000 tabs');
    cut.wrapper.unmount();
  });

  it('a refused re-read keeps the held rows beside its banner, and a poll 60 s later clears it', async () => {
    const answers: Reply[] = [
      ok(tabsBody()),
      { kind: 'refused', status: 503, error: null },
      ok(tabsBody()),
    ];
    const { wrapper, resync } = await mounted({ tabs: () => answers.shift() ?? ok(tabsBody()) });
    resync();
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('HTTP 503');
    expect(wrapper.findAll('tbody tr')).toHaveLength(4);
    expect(wrapper.get('[aria-label="wealth in chaos"]').text()).toBe('500 chaos');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.findAll('tbody tr')).toHaveLength(4);
    wrapper.unmount();
  });

  it('a total reads grouped in both places, the chart paints no area and a tab name carries its title', async () => {
    const { wrapper } = await mounted({
      snapshots: snapshotsBody([
        walk({ ...THREE[0], totalChaos: 17_332.9, divineChaos: 349.9 }),
        walk(THREE[1]),
      ]),
    });
    expect(wrapper.get('[aria-label="wealth in chaos"]').text()).toBe('17,333 chaos');
    expect(wrapper.get('[aria-label="wealth in divines"]').text()).toBe('49.5 divine');
    expect(wrapper.get('figure').text()).toContain('17,333 chaos');
    expect(wrapper.get('tbody td').attributes('title')).toBe('Tab a');
    expect(wrapper.findAll('svg path').map((p) => p.attributes('fill'))).toEqual(['none', 'none']);
    wrapper.unmount();
  });
});

describe('Stash tracked switch', () => {
  it("a press disables the switch until the PUT settles and then shows the server's value, a 404 shows unknown tab, another refusal the daemon refused with its error, and a timeout the daemon did not answer, try again with the old value", async () => {
    const held = Promise.withResolvers<Reply>();
    const puts = [
      held.promise,
      Promise.resolve<Reply>({ kind: 'refused', status: 404, error: null }),
      Promise.resolve<Reply>({
        kind: 'refused',
        status: 503,
        error: { code: 'internal_error', message: 'the stash is unavailable' },
      }),
      Promise.resolve<Reply>({ kind: 'down', cause: 'no answer in 10000 ms' }),
    ];
    const { wrapper, paths, switchOf } = await mounted({
      put: async () => puts.shift() ?? ok(tabsBody()),
    });
    await switchOf('Tab c').trigger('click');
    expect(paths.at(-1)).toBe('PUT /stash/tabs/c?league=Mercenaries');
    expect(switchOf('Tab c').attributes('disabled')).toBeDefined();
    expect(switchOf('Tab a').attributes('disabled')).toBeUndefined();
    const sent = paths.length;
    await switchOf('Tab c').trigger('click');
    expect(paths).toHaveLength(sent);
    held.resolve(ok(tabsBody({ c: true })));
    await flushPromises();
    expect(switchOf('Tab c').attributes('disabled')).toBeUndefined();
    expect(switchOf('Tab c').attributes('aria-checked')).toBe('true');

    const press = async (): Promise<string> => {
      await switchOf('Tab a').trigger('click');
      await flushPromises();
      expect(switchOf('Tab a').attributes('disabled')).toBeUndefined();
      expect(switchOf('Tab a').attributes('aria-checked')).toBe('true');
      return wrapper.get('td [role="alert"]').text();
    };
    expect(await press()).toBe('unknown tab');
    expect(await press()).toBe('the daemon refused: the stash is unavailable');
    expect(await press()).toBe('the daemon did not answer, try again');
    wrapper.unmount();
  });
});
