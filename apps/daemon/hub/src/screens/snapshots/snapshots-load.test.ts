// @layer unit. S31 AC7, R7: the Snapshots loader's pages, the items read to their last page, the pick rules and the late answers.
import { describe, expect, it } from 'vitest';
import { fakeDaemon, ok, statusOf, type Reply } from '../../hub-daemon.testing.ts';
import { readErrorText } from '../../shell/api.ts';
import type { StashSnapshot } from '../stash/stash-view.ts';
import { createSnapshotsLoader } from './snapshots-load.ts';

const snapshot = (id: number, over: Partial<StashSnapshot> = {}): StashSnapshot => ({
  id,
  takenAtMs: 1_796_000_000_000 + id,
  closedAtMs: null,
  complete: true,
  totalChaos: null,
  divineChaos: null,
  passAtMs: null,
  tabsWalked: 1,
  error: null,
  ...over,
});

const item = (itemId: string, stackSize: number): unknown => ({
  tabId: 't',
  itemId,
  typeLine: 'Divine Orb',
  baseType: 'Divine Orb',
  name: '',
  frameType: 5,
  stackSize,
  ilvl: null,
  unitChaos: 200,
  matchKind: 'exact',
});

// The route's page: newest first, `next` the last id while the page is full.
const pageOf = (path: string, count: number): unknown => {
  const before = Number(new URLSearchParams(path.split('?')[1]).get('before') ?? count + 1);
  const ids = Array.from({ length: count }, (_, i) => count - i).filter((id) => id < before);
  const shown = ids.slice(0, 50);
  return {
    league: 'Mercenaries',
    snapshots: shown.map((id) => snapshot(id)),
    next: shown.length < 50 ? null : (shown.at(-1) ?? null),
  };
};

const settle = async (): Promise<void> => {
  for (let i = 0; i < 100; i += 1) {
    await Promise.resolve();
  }
};

type World = {
  readonly count?: number;
  readonly status?: () => unknown;
  readonly list?: (path: string) => Reply;
  readonly items?: (path: string) => Reply | Promise<Reply>;
};

const itemsOk = (path: string): Reply => {
  const id = Number(/snapshots\/(\d+)/u.exec(path)?.[1]);
  return ok({ id, items: [item('i', id)], next: null });
};

const world = async (o: World = {}) => {
  const daemon = fakeDaemon(async (path) => {
    if (path === '/status') {
      return ok(
        o.status?.() ?? statusOf({ poe1League: 'Mercenaries', workers: ['stash-watch-poe1'] }),
      );
    }
    return path.startsWith('/stash/snapshots?')
      ? (o.list?.(path) ?? ok(pageOf(path, o.count ?? 3)))
      : (o.items ?? itemsOk)(path);
  });
  const loader = createSnapshotsLoader({ read: daemon.deps.read, readErrorText });
  loader.start();
  await settle();
  return { ...daemon, loader };
};

const rowsOf = ({ loader }: Awaited<ReturnType<typeof world>>): readonly number[] => {
  const state = loader.state();
  return state.kind === 'ready' ? state.rows.map((r) => r.id) : [];
};

describe('Snapshots pages', () => {
  it('a list of 51 snapshots paints 50 on the first page and one on the second', async () => {
    const w = await world({ count: 51 });
    expect(w.paths).toEqual(['/status', '/stash/snapshots?league=Mercenaries&limit=50']);
    expect(rowsOf(w)).toHaveLength(50);
    expect(rowsOf(w)[0]).toBe(51);
    w.loader.older();
    await settle();
    expect(w.paths.at(-1)).toBe('/stash/snapshots?league=Mercenaries&limit=50&before=2');
    expect(rowsOf(w)).toEqual([1]);
    expect(w.loader.state()).toMatchObject({ kind: 'ready', page: 2, next: null });
    // A re-read keeps the page on screen, and there is none past the last.
    w.loader.older();
    w.loader.start();
    await settle();
    expect(rowsOf(w)).toEqual([1]);
    w.loader.newer();
    await settle();
    expect(rowsOf(w)).toHaveLength(50);
    w.loader.newer();
    await settle();
    expect(w.loader.state()).toMatchObject({ page: 1 });
  });

  it('a refused older page leaves the page on screen beside its text, and the next press asks it again', async () => {
    const refuse = { on: true };
    const w = await world({
      count: 151,
      list: (path) =>
        path.includes('before=') && refuse.on
          ? { kind: 'refused', status: 503, error: null }
          : ok(pageOf(path, 151)),
    });
    w.loader.older();
    await settle();
    expect(w.loader.state()).toMatchObject({ kind: 'ready', page: 1, failure: 'HTTP 503' });
    expect(rowsOf(w)[0]).toBe(151);
    // A poll reads the page on screen, not the refused one.
    w.paths.length = 0;
    w.loader.start();
    await settle();
    expect(w.paths.at(-1)).toBe('/stash/snapshots?league=Mercenaries&limit=50');
    expect(w.loader.state()).toMatchObject({ page: 1, failure: null });
    refuse.on = false;
    w.loader.older();
    await settle();
    expect(w.loader.state()).toMatchObject({ page: 2, failure: null });
  });

  it('a poll while an older page is read never loses the press', async () => {
    const w = await world({ count: 151 });
    w.loader.older();
    w.loader.start();
    await settle();
    expect(w.loader.state()).toMatchObject({ page: 2 });
  });

  it('two presses of older while the page is read step one page', async () => {
    const w = await world({ count: 151 });
    w.loader.older();
    w.loader.older();
    await settle();
    expect(w.loader.state()).toMatchObject({ page: 2 });
  });
});

describe('Snapshots pick', () => {
  it('one pick reads every page of its items, a second diffs the two, a third replaces the first, and a press again drops one', async () => {
    const w = await world({
      items: (path) =>
        path.includes('/3?') && !path.includes('after=')
          ? ok({ id: 3, items: [item('i', 2)], next: 't/i' })
          : itemsOk(path),
    });
    w.paths.length = 0;
    w.loader.pick(snapshot(3));
    expect(w.loader.detail()).toEqual({ kind: 'loading' });
    await settle();
    expect(w.paths).toEqual([
      '/stash/snapshots/3?limit=500',
      '/stash/snapshots/3?limit=500&after=t%2Fi',
    ]);
    expect(w.loader.detail()).toMatchObject({ kind: 'items', items: [{}, {}] });

    w.loader.pick(snapshot(1));
    await settle();
    expect(w.loader.detail()).toMatchObject({
      kind: 'diff',
      from: { id: 1 },
      to: { id: 3 },
      rows: [{ typeLine: 'Divine Orb', count: 4, chaos: 800 }],
    });
    w.loader.pick(snapshot(2));
    await settle();
    expect(w.loader.picked().map((s) => s.id)).toEqual([1, 2]);
    w.loader.pick(snapshot(1));
    w.loader.pick(snapshot(2));
    await settle();
    expect([w.loader.picked(), w.loader.detail()]).toEqual([[], { kind: 'none' }]);
  });

  it('S29 R16: a pruned snapshot is named as no longer kept, alone, on either side of a diff and between two pages', async () => {
    const pruned = (id: number): Reply => ok({ id, items: [], next: null, itemsPruned: true });
    const w = await world({
      items: (path) => {
        if (path.includes('/2?')) {
          return pruned(2);
        }
        if (path.includes('/3?')) {
          return path.includes('after=')
            ? pruned(3)
            : ok({ id: 3, items: [item('i', 3)], next: 't/i' });
        }
        return itemsOk(path);
      },
    });
    w.loader.pick(snapshot(2));
    await settle();
    expect(w.loader.detail()).toEqual({ kind: 'pruned', gone: [snapshot(2)] });
    w.loader.pick(snapshot(1));
    await settle();
    expect(w.loader.detail()).toEqual({ kind: 'pruned', gone: [snapshot(2)] });
    w.loader.pick(snapshot(2));
    w.loader.pick(snapshot(3));
    await settle();
    expect(w.loader.detail()).toEqual({ kind: 'pruned', gone: [snapshot(3)] });
    w.loader.pick(snapshot(1));
    w.loader.pick(snapshot(2));
    await settle();
    expect(w.loader.detail()).toEqual({ kind: 'pruned', gone: [snapshot(2), snapshot(3)] });
  });

  it('a partial or open snapshot shows its items and never diffs', async () => {
    const w = await world();
    w.loader.pick(snapshot(1, { complete: false }));
    await settle();
    expect(w.loader.detail()).toMatchObject({ kind: 'items' });
    w.paths.length = 0;
    w.loader.pick(snapshot(3));
    await settle();
    expect(w.loader.detail()).toEqual({
      kind: 'error',
      text: 'only two complete snapshots compare',
    });
    expect(w.paths).toEqual([]);
  });

  it('a walk picked while open diffs once a re-read shows it complete', async () => {
    const w = await world();
    w.loader.pick(snapshot(1, { complete: null }));
    await settle();
    w.loader.start();
    await settle();
    w.loader.pick(snapshot(3));
    await settle();
    expect(w.loader.detail()).toMatchObject({ kind: 'diff', from: { id: 1 }, to: { id: 3 } });
  });

  it('the detail is read again when a picked walk closes: an open pair diffs, an open walk shows its new items', async () => {
    const closed = { yet: false };
    const list = (): Reply =>
      ok({
        league: 'Mercenaries',
        snapshots: [snapshot(2, { complete: closed.yet ? true : null }), snapshot(1)],
        next: null,
      });
    const w = await world({
      list,
      items: (path) =>
        path.includes('/2?') && closed.yet
          ? ok({ id: 2, items: [item('i', 2), item('j', 2)], next: null })
          : itemsOk(path),
    });
    w.loader.pick(snapshot(2, { complete: null }));
    await settle();
    expect(w.loader.detail()).toMatchObject({ kind: 'items', items: [{}] });
    const asked = w.paths.length;
    w.loader.start();
    await settle();
    expect(w.paths.slice(asked)).toEqual([
      '/status',
      '/stash/snapshots?league=Mercenaries&limit=50',
    ]);
    closed.yet = true;
    w.loader.start();
    await settle();
    expect(w.loader.detail()).toMatchObject({ kind: 'items', items: [{}, {}] });
    expect(w.loader.detail()).toMatchObject({ snapshot: { complete: true } });

    closed.yet = false;
    const pair = await world({ list });
    pair.loader.pick(snapshot(1));
    pair.loader.pick(snapshot(2, { complete: null }));
    await settle();
    expect(pair.loader.detail().kind).toBe('error');
    closed.yet = true;
    pair.loader.start();
    await settle();
    expect(pair.loader.detail()).toMatchObject({ kind: 'diff', from: { id: 1 }, to: { id: 2 } });
  });

  it('a late answer of an older pick never paints, and a refused read shows its text', async () => {
    const late = Promise.withResolvers<Reply>();
    const w = await world({
      items: async (path) => {
        if (path.includes('/1?')) {
          return late.promise;
        }
        return path.includes('/2?') ? { kind: 'refused', status: 503, error: null } : itemsOk(path);
      },
    });
    w.loader.pick(snapshot(1));
    w.loader.pick(snapshot(1));
    w.loader.pick(snapshot(3));
    await settle();
    late.resolve(itemsOk('/stash/snapshots/1'));
    await settle();
    expect(w.loader.detail()).toMatchObject({ kind: 'items', snapshot: { id: 3 } });
    w.loader.pick(snapshot(2));
    await settle();
    expect(w.loader.detail()).toEqual({ kind: 'error', text: 'HTTP 503' });
  });

  it('another league drops the page, the picks and the detail of the old one', async () => {
    const leagues = ['Mercenaries', 'Standard'];
    const w = await world({
      count: 51,
      status: () => statusOf({ poe1League: leagues.shift() ?? 'Standard' }),
    });
    w.loader.pick(snapshot(3));
    await settle();
    w.loader.older();
    await settle();
    expect(w.loader.picked()).toEqual([]);
    expect(w.loader.detail()).toEqual({ kind: 'none' });
    expect(w.loader.state()).toMatchObject({ kind: 'ready', league: 'Standard', page: 1 });
  });
});
