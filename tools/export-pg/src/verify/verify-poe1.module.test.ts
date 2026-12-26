// @layer module. S36 R11, AC11: --verify-only --game poe1 judges the stash snapshots against the old rows, a prune by the store's own rule passes, a missing imported item differs.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { expiredIds, judgedAt } from '@exile-workbench/store';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import type { FakeTables } from '../../test/fake-pg.ts';
import {
  oldPoe1Tables,
  poe1World,
  reportOf,
  runPoe1,
  seedWalk,
  settleOn,
  type Poe1World,
} from '../../test/poe1-world.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const DAY = 86_400_000;
// The fixture's snapshot 104 (SOURCE.md): three imported rows and a manual one.
const KINDS_AT = Date.UTC(2026, 9, 31, 11, 40);
// The fixture's snapshot 103: closed at 1_793_446_260_000, which a walk the store takes never matches.
const HELD_TAKEN_AT = 1_793_446_200_000;

const stashTarget = (w: Poe1World): unknown =>
  reportOf(w).targets.find((t) => t.target === 'stash_snapshots');

const exported = async (): Promise<{ readonly h: TestStore; readonly first: Poe1World }> => {
  const h = createTestStore({ folders: exportPgFolders(), now: NOON });
  const first = poe1World(h);
  expect(await runPoe1(first)).toBe(0);
  return { h, first };
};

const prune = async (h: TestStore, ids: readonly number[], limit: number): Promise<void> => {
  for (const id of ids) {
    const done = await settleOn(h, h.store.stash.pruneItems(id, h.wall.nowMs(), limit));
    expect(done.ok).toBe(true);
  }
};

describe('PoE1 verification', () => {
  it('an untouched run exits 0 with game poe1 on the report line and the stash snapshots ok', async () => {
    const { h, first } = await exported();
    expect(reportOf(first)).toMatchObject({ exit: 0, game: 'poe1' });
    expect(stashTarget(first)).toMatchObject({ state: 'ok' });
    await h.store.close();
  });

  it('--verify-only over an untouched store exits 0', async () => {
    const { h, first } = await exported();
    const untouched = poe1World(h, { images: first.images });
    expect(await runPoe1(untouched, ['--verify-only'])).toBe(0);
    expect(stashTarget(untouched)).toMatchObject({ state: 'ok' });
    await h.store.close();
  });

  it('a state-poe1.db lacking one imported item row of snapshot 104, its snapshot unmarked, makes --verify-only exit 1 with stash_snapshots differs', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const own = oldPoe1Tables();
    const items = own.tables['stash_snapshot_items'];
    const lost = items?.rows.find((r) => r['snapshot_id'] === 104 && r['tab_id'] !== 'manual');
    if (items === undefined || lost === undefined) {
      throw new Error('the old-poe1 fixture has no imported row of snapshot 104');
    }
    const lacking: FakeTables = {
      tables: {
        ...own.tables,
        stash_snapshot_items: { ...items, rows: items.rows.filter((r) => r !== lost) },
      },
    };
    const first = poe1World(h, { tables: lacking });
    expect(await runPoe1(first)).toBe(0);
    const removed = poe1World(h, { images: first.images });
    expect(await runPoe1(removed, ['--verify-only'])).toBe(1);
    expect(stashTarget(removed)).toMatchObject({ state: 'differs' });
    expect(JSON.stringify(stashTarget(removed))).toContain('104 differs');
    await h.store.close();
  });

  it('the stash check reads the store by batches of keys: one read for the fixture world 78 visible snapshots', async () => {
    const { h, first } = await exported();
    let reads = 0;
    const check = poe1World(h, {
      images: first.images,
      exportPg: (own) => ({
        ...own,
        stashSnapshotsAt: (keys) => {
          reads += 1;
          return own.stashSnapshotsAt(keys);
        },
      }),
    });
    expect(await runPoe1(check, ['--verify-only'])).toBe(0);
    expect(reads).toBe(1);
    await h.store.close();
  });

  it('an import whose items went in with tab_id and item_id swapped makes --verify-only exit 1 with stash_snapshots differs', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const own = oldPoe1Tables();
    const items = own.tables['stash_snapshot_items'];
    const swapped: FakeTables = {
      tables: {
        ...own.tables,
        ...(items === undefined
          ? {}
          : {
              stash_snapshot_items: {
                ...items,
                rows: items.rows.map((r) => ({
                  ...r,
                  tab_id: r['item_id'] ?? null,
                  item_id: r['tab_id'] ?? null,
                })),
              },
            }),
      },
    };
    const first = poe1World(h, { tables: swapped });
    expect(await runPoe1(first)).toBe(0);

    const check = poe1World(h, { images: first.images });
    expect(await runPoe1(check, ['--verify-only'])).toBe(1);
    expect(stashTarget(check)).toMatchObject({ state: 'differs' });
    await h.store.close();
  });

  it('a walk the store took at an old snapshot key before the export stands held and --verify-only exits 0', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    await seedWalk(h, { league: LeagueIdSchema.parse('Standard'), takenAtMs: HELD_TAKEN_AT });
    h.wall.set(NOON);
    const first = poe1World(h);
    expect(await runPoe1(first)).toBe(0);

    const check = poe1World(h, { images: first.images });
    expect(await runPoe1(check, ['--verify-only'])).toBe(0);
    expect(stashTarget(check)).toMatchObject({ state: 'ok' });
    expect(JSON.stringify(stashTarget(check))).toContain('held 1');
    await h.store.close();
  });

  it('a stopped prune tick leaving snapshot 104 marked and half deleted exits 0 with it standing pruned', async () => {
    const { h, first } = await exported();
    // One batch of 1 of snapshot 104's three items, marked.
    const held = h.store.stash.heldSnapshots();
    if (!held.ok) {
      throw new Error(held.error.detail);
    }
    const kinds = held.value.find((s) => s.takenAtMs === KINDS_AT);
    await prune(h, kinds === undefined ? [] : [kinds.id], 1);
    const half = poe1World(h, { images: first.images });
    expect(await runPoe1(half, ['--verify-only'])).toBe(0);
    expect(JSON.stringify(stashTarget(half))).toContain('pruned 45');
    await h.store.close();
  });

  it('items deleted by the prune tick 30 days after the run, after a new walk, by the job own rule, exit 0', async () => {
    const { h, first } = await exported();
    await seedWalk(h, { league: LeagueIdSchema.parse('Standard'), takenAtMs: NOON + 30 * DAY });
    const later = h.store.stash.heldSnapshots();
    if (!later.ok) {
      throw new Error(later.error.detail);
    }
    const expired = expiredIds(later.value, judgedAt(later.value, NOON + 30 * DAY));
    expect(expired.length).toBeGreaterThan(0);
    await prune(h, expired, 500);
    const ticked = poe1World(h, { images: first.images });
    expect(await runPoe1(ticked, ['--verify-only'])).toBe(0);
    expect(stashTarget(ticked)).toMatchObject({ state: 'ok' });
    await h.store.close();
  });
});
