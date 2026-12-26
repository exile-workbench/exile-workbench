// @layer unit. S31 AC8, R7, R8: the Snapshots screen over a fake daemon: the empty states, the list, the items and the diff as painted.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok, statusOf } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import type { StashSnapshot } from '../stash/stash-view.ts';
import SnapshotsScreen from './SnapshotsScreen.vue';

const snapshot = (over: Partial<StashSnapshot>): StashSnapshot => ({
  id: 1,
  takenAtMs: new Date(2026, 10, 30, 14, 5).getTime(),
  closedAtMs: 1,
  complete: true,
  totalChaos: 400,
  divineChaos: 200,
  passAtMs: 1,
  tabsWalked: 3,
  error: null,
  ...over,
});

const item = (over: Readonly<Record<string, unknown>>): unknown => ({
  tabId: 't',
  itemId: 'i',
  typeLine: 'Divine Orb',
  baseType: 'Divine Orb',
  name: '',
  frameType: 5,
  stackSize: 2,
  ilvl: null,
  unitChaos: 200,
  matchKind: 'exact',
  ...over,
});

const ITEMS: Readonly<Record<string, readonly unknown[]>> = {
  1: [item({})],
  2: [
    item({ stackSize: 4 }),
    item({
      itemId: 'b',
      name: 'Headhunter',
      typeLine: 'Leather Belt',
      stackSize: null,
      unitChaos: 9000,
      matchKind: 'approx',
    }),
    item({ itemId: 'c', typeLine: 'Boots', stackSize: null, unitChaos: null, matchKind: 'none' }),
    item({ itemId: 'd', typeLine: 'Scroll of Wisdom', unitChaos: 0.004 }),
  ],
} as const;

/** Snapshot 3's items are no longer kept. */
const PRUNED: Readonly<Record<string, { readonly itemsPruned: true }>> = {
  3: { itemsPruned: true },
} as const;

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const mounted = async (
  rows: readonly StashSnapshot[],
  workers: readonly string[] = ['stash-watch-poe1'],
) => {
  const refuse = { on: false };
  const daemon = fakeDaemon((path) => {
    if (refuse.on) {
      return { kind: 'refused', status: 503, error: null };
    }
    if (path === '/status') {
      return ok(statusOf({ poe1League: 'Mercenaries', workers }));
    }
    const id = /snapshots\/(\d+)/u.exec(path)?.[1];
    return id === undefined
      ? ok({ league: 'Mercenaries', snapshots: rows, next: null })
      : ok({ id: Number(id), items: ITEMS[id] ?? [], next: null, ...PRUNED[id] });
  });
  const wrapper = mount(SnapshotsScreen, {
    props: { game: 'poe1', query: {} },
    global: { provide: { [HUB_DEPS]: daemon.deps } },
    attachTo: document.body,
  });
  await settle();
  const press = async (nth: number): Promise<void> => {
    await wrapper.findAll('button[aria-pressed]')[nth]?.trigger('click');
    await settle();
  };
  return { ...daemon, wrapper, press, refuse };
};

// Vue's dev build arms a devtools timer at its first mount.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Snapshots empty states', () => {
  it('no snapshot paints no stash snapshot yet, and stash-watch-poe1 disabled says what that stops', async () => {
    const { wrapper } = await mounted([], []);
    expect(wrapper.text()).toContain('no stash snapshot yet');
    expect(wrapper.text()).toContain('Stash watch is off, so no new snapshot is taken.');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
    const on = await mounted([snapshot({})]);
    expect(on.wrapper.text()).not.toContain('Stash watch is off');
    on.wrapper.unmount();
  });
});

describe('Snapshots screen', () => {
  it('lists time, state, total, tabs and error, an unpriced complete walk or one whose pass priced none of its items as unknown and an open one as walking', async () => {
    const { wrapper } = await mounted([
      snapshot({ id: 5, totalChaos: 0, itemCounts: { priced: 0, total: 5 } }),
      snapshot({ id: 4, complete: null, totalChaos: null, tabsWalked: null }),
      snapshot({ id: 3, complete: false, totalChaos: null, tabsWalked: 1, error: 'interrupted' }),
      snapshot({ id: 2, totalChaos: null }),
      snapshot({ id: 1 }),
    ]);
    const rows = wrapper
      .findAll('button[aria-pressed]')
      .map((b) => b.findAll(':scope > span').map((s) => s.text()));
    expect(rows).toEqual([
      ['30.11.2026 14:05', 'complete', 'unknown', '3', ''],
      ['30.11.2026 14:05', 'walking', '—', '—', ''],
      ['30.11.2026 14:05', 'partial', '—', '1', 'the daemon stopped during the walk'],
      ['30.11.2026 14:05', 'complete', 'unknown', '3', ''],
      ['30.11.2026 14:05', 'complete', '400 chaos', '3', ''],
    ]);
    wrapper.unmount();
  });

  it('a picked snapshot shows its items with approx and unpriced marked, two their changes, the row pressed', async () => {
    const { wrapper, press } = await mounted([snapshot({ id: 2 }), snapshot({ id: 1 })]);
    expect(wrapper.text()).toContain('pick one snapshot for its items, two for what changed');
    await press(0);
    expect(wrapper.findAll('button[aria-pressed]')[0]?.attributes('aria-pressed')).toBe('true');
    const text = wrapper.text();
    expect(text).toContain('Items of 30.11.2026 14:05');
    expect(text).toContain('HeadhunterLeather Belt19,000 chaosapprox');
    expect(text).toContain('Divine Orb4200 chaosexact');
    expect(text).toContain('Boots1—unpriced');
    expect(text).toContain('Scroll of Wisdom20.004 chaosexact');
    expect(wrapper.get('span[title="Headhunter Leather Belt"]').text()).toContain('Headhunter');
    await press(1);
    const diff = wrapper.text();
    expect(diff).toContain('Change from 30.11.2026 14:05 to 30.11.2026 14:05');
    expect(diff).toContain('HeadhunterLeather Belt+1+9,000 chaosapprox');
    expect(diff).toContain('Divine Orb+2+400 chaos');
    expect(diff).toContain('Boots+1unknown');
    wrapper.unmount();
  });

  it('S29 R16: a pruned snapshot says in plain words that its items are no longer kept, alone and in a diff, its total still listed', async () => {
    const { wrapper, press } = await mounted([
      snapshot({ id: 3, takenAtMs: new Date(2026, 10, 23, 9, 30).getTime() }),
      snapshot({ id: 1 }),
    ]);
    await press(0);
    const gone = '23.11.2026 09:30items of this snapshot are no longer kept';
    expect(wrapper.text()).toContain(gone);
    expect(wrapper.text()).toContain(
      "Items are kept for 7 days, then only for each day's last complete snapshot; totals are kept for good.",
    );
    expect(wrapper.text()).not.toContain('no item in this snapshot');
    await press(1);
    expect(wrapper.text()).toContain(gone);
    expect(wrapper.text()).not.toContain('nothing changed');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.findAll('button[aria-pressed]')[0]?.text()).toContain('400 chaos');
    wrapper.unmount();
  });

  it('the list takes the whole width with no snapshot and half of a wide screen beside a detail', async () => {
    const alone = await mounted([]);
    expect(alone.wrapper.get('.grid').classes()).not.toContain('2xl:grid-cols-2');
    alone.wrapper.unmount();
    const beside = await mounted([snapshot({})]);
    expect(beside.wrapper.get('.grid').classes()).toContain('2xl:grid-cols-2');
    beside.wrapper.unmount();
  });

  it('a refused re-read keeps the list beside its banner until a poll 60 s later answers', async () => {
    const { wrapper, resync, refuse } = await mounted([snapshot({})]);
    refuse.on = true;
    resync();
    await settle();
    expect(wrapper.get('[role="alert"]').text()).toContain('HTTP 503');
    expect(wrapper.findAll('button[aria-pressed]')).toHaveLength(1);
    refuse.on = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('a stash.snapshot event re-reads the list once', async () => {
    const { wrapper, paths, emit } = await mounted([]);
    paths.length = 0;
    emit('stash.snapshot', { league: 'Mercenaries', id: 4, complete: true });
    await settle();
    expect(paths).toEqual(['/status', '/stash/snapshots?league=Mercenaries&limit=50']);
    wrapper.unmount();
  });
});
