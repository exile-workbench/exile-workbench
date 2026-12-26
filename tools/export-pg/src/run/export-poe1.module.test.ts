// @layer module. S36 R5-R10, AC5-AC8, AC10: a --game poe1 run over the old-poe1 fixture writes S11's targets, the stash tabs and the stash history into state-poe1.db, under one retention judgement.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LeagueIdSchema,
  StashSnapshotItemsAnswerSchema,
  type LeagueId,
} from '@exile-workbench/contracts';
import { expiredIds, isShownItem, judgedAt, mapCheck, type Store } from '@exile-workbench/store';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import type { FakeTables } from '../../test/fake-pg.ts';
import { STASH_HEADERS_SQL } from './export-stash.ts';
import {
  oldPoe1Tables,
  poe1World,
  reportOf,
  runPoe1,
  settleOn,
  tableOf,
  type Report,
} from '../../test/poe1-world.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const DAY = 86_400_000;
const LEAGUE: LeagueId = LeagueIdSchema.parse('Standard');
// The fixture's snapshot 103 (SOURCE.md): the walk a test makes the store hold already.
const HELD_TAKEN_AT = 1_793_446_200_000;

const freshStore = (now = NOON): TestStore => createTestStore({ folders: exportPgFolders(), now });

type Snap = { readonly id: number; readonly takenAtMs: number; readonly items: number };

const snapshotsOf = (store: Store): readonly Snap[] => {
  const list = store.stash.snapshots(LEAGUE, null, 1000);
  if (!list.ok) {
    throw new Error(list.error.detail);
  }
  return list.value
    .map((s) => {
      const items = store.stash.items(s.id, null, 1000);
      return { id: s.id, takenAtMs: s.takenAtMs, items: items.ok ? items.value.length : -1 };
    })
    .toSorted((a, b) => a.takenAtMs - b.takenAtMs);
};

const pruned = (store: Store, id: number): boolean => {
  const answer = store.stash.itemsPruned(id);
  return answer.ok && answer.value;
};

/** A UTC instant of October 2026, the fixture's month. */
const at = (day: number, hour: number, minute = 0): number => Date.UTC(2026, 9, day, hour, minute);

/** The store's walk at the fixture's snapshot 103 key, one item, closed complete. */
const seedHeldWalk = async (h: TestStore): Promise<void> => {
  h.wall.set(HELD_TAKEN_AT);
  const opened = await settleOn(h, h.store.stash.openSnapshot(LEAGUE, HELD_TAKEN_AT));
  if (!opened.ok) {
    throw new Error(JSON.stringify(opened.error));
  }
  await settleOn(
    h,
    h.store.stash.writeTabItems(opened.value, 'tab-new', [
      {
        itemId: 'new-1',
        typeLine: 'Chaos Orb',
        baseType: 'Chaos Orb',
        name: '',
        frameType: 5,
        stackSize: 1,
        ilvl: 0,
        unitChaos: 1,
        matchKind: 'exact',
      },
    ]),
  );
  await settleOn(
    h,
    h.store.stash.closeSnapshot(opened.value, {
      complete: true,
      tabsWalked: 1,
      closedAtMs: HELD_TAKEN_AT + 1,
      passAtMs: null,
      totalChaos: 1,
      divineChaos: 150,
    }),
  );
  h.wall.set(NOON);
};

describe('PoE1 rows', () => {
  it('agent price items, my listings and merchant sales land in state-poe1.db by S11s rules, and a PoE1 and a PoE2 ask of one old id get different run_ids', async () => {
    const w = poe1World(freshStore());
    expect(await runPoe1(w)).toBe(0);
    const report = reportOf(w);
    expect(tableOf(report, 'agent_price_items')).toMatchObject({
      inserted: { price_checks: 4 },
      skipped: { 'not-200': 2, replay: 1, 'no-answer': 1, 'status:no-mods': 1 },
    });
    expect(tableOf(report, 'my_listings')).toMatchObject({ inserted: { my_listings: 2 } });
    expect(tableOf(report, 'merchant_sales')).toMatchObject({
      inserted: { merchant_sales: 1, sold_stamps: 1 },
      skipped: { 'null:price_amount': 1 },
    });
    const checks = w.h.store.exportPg.exportedChecks();
    expect(checks.ok && checks.value.count).toBe(4);

    const ask = {
      id: 7,
      created_at: 1,
      status: 200,
      answer: '{}',
      answer_status: 'ok',
      replay_of: null,
    };
    const poe1 = mapCheck(ask, 'poe1');
    const poe2 = mapCheck(ask, 'poe2');
    const hex = (text: string): string =>
      createHash('sha256').update(text).digest('hex').slice(0, 32);
    expect(poe1.kind === 'row' && poe1.row.run_id).toBe(hex('export-pg:poe1:agent_price_items:7'));
    expect(poe2.kind === 'row' && poe2.row.run_id).toBe(hex('export-pg:agent_price_items:7'));
    await w.h.store.close();
  });
});

// S36 AC6 (R6), counts only: two fetch-fixture lines derive 2 rows, the refused raw value is counted with no row. No PoE1 test reads the rows'
// origin: the test store hides its database; packages/store/src/trade/deriver.test.ts proves origin export-pg on the shared derive path.
describe('PoE1 listings', () => {
  it('the poe1 listing_snapshots lines derive 2 rows and the line whose raw value the fetch schema refuses is counted with no row', async () => {
    const w = poe1World(freshStore());
    expect(await runPoe1(w)).toBe(0);
    expect(tableOf(reportOf(w), 'listing_snapshots')).toMatchObject({
      inserted: { listing_snapshots: 2 },
      skipped: { 'no-entry': 1 },
    });
    expect(reportOf(w).targets).toContainEqual(
      expect.objectContaining({ target: 'listing_snapshots', state: 'ok' }),
    );
    await w.h.store.close();
  });
});

/** One run over a store holding the walk at snapshot 103's key and tab-a untracked; read-only to the tests below. */
const heldRun = async (): Promise<{ readonly h: TestStore; readonly report: Report }> => {
  const h = freshStore();
  await seedHeldWalk(h);
  const tabs = await settleOn(
    h,
    h.store.stash.upsertTabs(
      LEAGUE,
      [{ id: 'tab-a', name: 'A', type: 'CurrencyStash', tabIndex: 0, colour: null }],
      NOON,
    ),
  );
  if (!tabs.ok) {
    throw new Error(JSON.stringify(tabs.error));
  }
  await settleOn(h, h.store.stash.setTracked(LEAGUE, 'tab-a', false));
  const w = poe1World(h);
  if ((await runPoe1(w)) !== 0) {
    throw new Error(w.err.join(''));
  }
  return { h, report: reportOf(w) };
};

describe('stash snapshots', () => {
  let run: Awaited<ReturnType<typeof heldRun>>;
  beforeAll(async () => {
    run = await heldRun();
  });
  afterAll(async () => {
    await run.h.store.close();
  });

  it('a new old tab is inserted and a held one kept with the user own tracked choice', () => {
    expect(tableOf(run.report, 'stash_tabs')).toMatchObject({
      inserted: { stash_tabs: 1 },
      kept: { stash_tabs: 1 },
    });
    const held = run.h.store.stash.tabs(LEAGUE);
    expect(held.ok && held.value.find((t) => t.id === 'tab-a')?.tracked).toBe(false);
  });

  it('80 old snapshots: 77 inserted with 44 prune marks, 103 kept, 1 open and 1 hidden counted, the manual row counted manual', () => {
    expect(tableOf(run.report, 'stash_snapshots')).toMatchObject({
      inserted: { stash_snapshots: 77, stash_item_prunes: 44 },
      kept: { stash_snapshots: 1 },
      skipped: { open: 1, hidden: 1, manual: 1 },
    });
  });

  it('snapshot 100 holds its 2 shown rows, 105 none (every row excluded), and the held 103 only its own walk item once', () => {
    const snaps = snapshotsOf(run.h.store);
    const byTime = (t: number): Snap | undefined => snaps.find((s) => s.takenAtMs === t);
    expect(byTime(at(31, 11, 0))?.items).toBe(2);
    expect(byTime(at(31, 11, 50))?.items).toBe(0);
    expect(byTime(HELD_TAKEN_AT)?.items).toBe(1);
    expect(snaps.filter((s) => s.takenAtMs === HELD_TAKEN_AT)).toHaveLength(1);
  });

  it('the old kinds map to exact, approx and none with unit_chaos NULL, and the store items read parses under StashSnapshotItemsAnswerSchema', () => {
    const kinds = snapshotsOf(run.h.store).find((s) => s.takenAtMs === at(31, 11, 40));
    const items = run.h.store.stash.items(kinds?.id ?? -1, null, 1000);
    if (!items.ok) {
      throw new Error(items.error.detail);
    }
    expect(items.value.map((i) => [i.matchKind, i.unitChaos])).toEqual([
      ['exact', 40],
      ['approx', 30],
      ['none', null],
    ]);
    expect(
      StashSnapshotItemsAnswerSchema.safeParse({ id: kinds?.id, items: items.value, next: null })
        .success,
    ).toBe(true);
  });
});

describe('a second run', () => {
  it('inserts nothing, keeps all 78 snapshots and leaves the stash history as it was', async () => {
    const { h } = await heldRun();
    const before = snapshotsOf(h.store);
    const again = poe1World(h);
    expect(await runPoe1(again)).toBe(0);
    expect(tableOf(reportOf(again), 'stash_snapshots')).toMatchObject({
      inserted: {},
      kept: { stash_snapshots: 78 },
    });
    expect(snapshotsOf(h.store)).toEqual(before);
    await h.store.close();
  });
});

describe.each([
  ['at the anchor', NOON],
  ['40 days after the newest old snapshot', NOON + 40 * DAY],
])('retention judged once, wall clock %s', (_name, wall) => {
  let h: TestStore;
  let snaps: readonly Snap[];
  beforeAll(async () => {
    h = freshStore(wall);
    const w = poe1World(h, { wall });
    if ((await runPoe1(w)) !== 0) {
      throw new Error(w.err.join(''));
    }
    snaps = snapshotsOf(h.store);
  });
  afterAll(async () => {
    await h.store.close();
  });

  it('the 45 snapshots of one local day, spread over three pages, keep only the day last items and mark the other 44', () => {
    const busyDay = snaps.filter((s) => s.takenAtMs >= at(20, 6) && s.takenAtMs <= at(20, 13, 20));
    expect(busyDay).toHaveLength(45);
    expect(busyDay.filter((s) => s.items > 0).map((s) => s.takenAtMs)).toEqual([at(20, 13, 20)]);
    expect(busyDay.filter((s) => pruned(h.store, s.id))).toHaveLength(44);
  });

  it('every daily walk, the last 7 days and the older days alike, keeps its items unmarked', () => {
    const daily = snaps.filter(
      (s) =>
        new Date(s.takenAtMs).getUTCHours() === 10 &&
        new Date(s.takenAtMs).getUTCDate() !== 20 &&
        s.takenAtMs < at(31, 11),
    );
    expect(daily).toHaveLength(29);
    expect(daily.filter((s) => s.items !== 2 || pruned(h.store, s.id))).toEqual([]);
  });

  it('a walk 2 days before the anchor and the several walks of the last day keep their items', () => {
    expect(snaps.find((s) => s.takenAtMs === at(29, 10))?.items).toBe(2);
    expect(snaps.find((s) => s.takenAtMs === at(31, 11, 40))?.items).toBe(3);
  });

  it('expiredIds over the held snapshots right after the run returns []', () => {
    const held = h.store.stash.heldSnapshots();
    expect(held.ok && expiredIds(held.value, judgedAt(held.value, wall))).toEqual([]);
  });
});

describe('shown item rule', () => {
  it('STASH_HEADERS_SQL holds the import rule isShownItem as its has_items predicate, and the two agree on every fixture item row, excluded, manual and shown alike', () => {
    expect(STASH_HEADERS_SQL).toContain("i.excluded_at IS NULL AND i.tab_id <> 'manual'");
    const rows = oldPoe1Tables().tables['stash_snapshot_items']?.rows ?? [];
    const sqlSays = (r: (typeof rows)[number]): boolean =>
      r['excluded_at'] === null && r['tab_id'] !== 'manual';
    expect(rows.filter((r) => isShownItem(r) !== sqlSays(r))).toEqual([]);
    // Each side of the predicate occurs in the fixture.
    expect(new Set(rows.map((r) => [isShownItem(r), r['tab_id'] === 'manual'].join()))).toEqual(
      new Set(['true,false', 'false,false', 'false,true']),
    );
  });
});

describe('stash accounting', () => {
  it('every old snapshot and every old item row is landed or counted under one reason, a held key, a null-key snapshot, a null-key item and an item of no snapshot included', async () => {
    const own = oldPoe1Tables();
    const snapshots = own.tables['stash_snapshots'];
    const items = own.tables['stash_snapshot_items'];
    const [snap] = snapshots?.rows ?? [];
    const [item] = items?.rows ?? [];
    if (
      snapshots === undefined ||
      items === undefined ||
      snap === undefined ||
      item === undefined
    ) {
      throw new Error('the old-poe1 fixture has no stash rows');
    }
    const tables: FakeTables = {
      tables: {
        ...own.tables,
        stash_snapshots: {
          ...snapshots,
          rows: [...snapshots.rows, { ...snap, id: 900, league: null }],
        },
        stash_snapshot_items: {
          ...items,
          rows: [
            ...items.rows,
            { ...item, snapshot_id: 900, item_id: 'of-null-key' },
            { ...item, snapshot_id: 899, item_id: 'of-no-snapshot' },
            { ...item, snapshot_id: 100, item_id: null },
          ],
        },
      },
    };
    const h = freshStore();
    await seedHeldWalk(h);
    const w = poe1World(h, { tables });
    expect(await runPoe1(w)).toBe(0);
    const line = tableOf(reportOf(w), 'stash_snapshots');
    const n = (counts: Readonly<Record<string, number>> | undefined, key: string): number =>
      counts?.[key] ?? 0;
    expect(line?.skipped).toMatchObject({ 'null:key': 1, 'null:item': 1, orphan: 1 });
    expect(n(line?.kept, 'stash_snapshots')).toBe(1);
    const snapshotReasons = ['open', 'hidden', 'null:key'];
    expect(
      n(line?.inserted, 'stash_snapshots') +
        n(line?.kept, 'stash_snapshots') +
        snapshotReasons.reduce((sum, key) => sum + n(line?.skipped, key), 0),
    ).toBe(snapshots.rows.length + 1);
    const itemReasons = ['excluded', 'manual', 'pruned', 'null:item', 'with-snapshot', 'orphan'];
    expect(
      n(line?.inserted, 'stash_snapshot_items') +
        itemReasons.reduce((sum, key) => sum + n(line?.skipped, key), 0),
    ).toBe(items.rows.length + 3);
    await h.store.close();
  });
});

/** What a run leaves in the stash history: each snapshot's time, item count and prune mark. */
const historyOf = (store: Store): readonly unknown[] =>
  snapshotsOf(store).map((s) => [s.takenAtMs, s.items, pruned(store, s.id)]);

describe('interrupted run', () => {
  it.each([1, 2, 3])(
    'an import stopped retryable at stash page %i exits 2 export stopped: retryable, and the run after it leaves the store as one whole run does',
    async (stopAt) => {
      const whole = poe1World(freshStore());
      expect(await runPoe1(whole)).toBe(0);

      const h = freshStore();
      let pages = 0;
      const stopped = poe1World(h, {
        exportPg: (own) => ({
          ...own,
          importPage: async (page) => {
            if (page.table === 'stash_snapshots') {
              pages += 1;
              if (pages === stopAt) {
                return {
                  kind: 'retryable',
                  error: { code: 'store.write', detail: 'SQLITE_FULL: stop' },
                } as const;
              }
            }
            return own.importPage(page);
          },
        }),
      });
      expect(await runPoe1(stopped)).toBe(2);
      expect(stopped.err.join('')).toContain('export stopped: retryable');

      expect(await runPoe1(poe1World(h))).toBe(0);
      expect(historyOf(h.store)).toEqual(historyOf(whole.h.store));
      await h.store.close();
      await whole.h.store.close();
    },
  );
});

describe('no other rows', () => {
  it('after a poe1 run the tables of R10s list hold the rows they held before: the op writes only the S11 targets and the stash tables', async () => {
    const w = poe1World(freshStore());
    expect(await runPoe1(w)).toBe(0);
    const written = new Set(reportOf(w).tables.flatMap((t) => Object.keys(t.inserted)));
    const allowed = new Set([
      'price_checks',
      'listing_snapshots',
      'my_listings',
      'merchant_sales',
      'sold_stamps',
      'stash_tabs',
      'stash_snapshots',
      'stash_snapshot_items',
      'stash_item_prunes',
    ]);
    expect([...written].filter((table) => !allowed.has(table))).toEqual([]);
    expect(oldPoe1Tables().tables['price_checks']?.rows).toHaveLength(2);
    expect(tableOf(reportOf(w), 'price_checks')).toMatchObject({ inserted: {}, kept: {} });
    await w.h.store.close();
  });
});
