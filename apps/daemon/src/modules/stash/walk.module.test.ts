// @layer module. S29 R9-R11, AC6, AC8, AC12: the walk over the synthetic 4-tab stash, its close and its event.
import type { StashSnapshotEvent } from '@exile-workbench/contracts';
import type { TestStore } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoredDense } from '../../define-module.ts';
import { poe1PassOf } from '../../poe1-pass.testing.ts';
import {
  ACCOUNT,
  answerOf,
  leagueOf,
  listedTabs,
  NOW,
  stashRig,
  TABS,
  tooMany,
} from './stash-rig.testing.ts';

/** The stored pass whose body prices the fixture stash's chaos, divines and unique. */
const passWithUnique = (): StoredDense => ({
  ...poe1PassOf(leagueOf(), NOW - 60_000),
  body: JSON.stringify({
    itemOverviews: [
      {
        type: 'Currency',
        lines: [
          { name: 'Chaos Orb', chaos: 1 },
          { name: 'Divine Orb', chaos: 200 },
        ],
      },
      {
        type: 'UniqueAccessory',
        lines: [
          { name: 'Mageblood', chaos: 90_000 },
          { name: 'Mageblood', chaos: 40_000, variant: 'Foulborn' },
        ],
      },
    ],
  }),
});

describe('stash walk', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('the synthetic 4-tab answer on a fresh store holds 4 stash_tabs with the NormalStash one untracked, the fake server sees the list call and two tab calls with tab 0 reused, and one snapshot closes complete 1 with tabs_walked 3, and after the user sets the NormalStash tab tracked the next walk keeps it tracked and walks it', async () => {
    const r = stashRig(opened);
    expect(await r.tick()).toBe('changed');
    expect(r.tabs().map((t) => [t.id, t.name, t.type, t.tabIndex, t.tracked])).toEqual([
      [TABS[0], 'Currency', 'CurrencyStash', 0, true],
      [TABS[1], 'Maps', 'PremiumStash', 1, true],
      [TABS[2], 'Junk', 'NormalStash', 2, false],
      [TABS[3], 'Dump', 'QuadStash', 3, true],
    ]);
    expect(r.tabs().map((t) => t.colour)).toEqual(['#ff8000', '#638000', '#7c5436', '#0000ff']);
    expect(r.sent()).toEqual(['1:0', '1:1', '1:3']);
    const asked = ['stash-items', 'background', 'stash-watch-poe1'];
    expect(r.requests.map((q) => [q.family, q.priority, q.origin])).toEqual([asked, asked, asked]);
    expect(r.snapshots()).toMatchObject([
      {
        id: 1,
        complete: true,
        tabsWalked: 3,
        totalChaos: null,
        divineChaos: null,
        passAtMs: null,
        error: null,
      },
    ]);
    expect(r.items(1).map((i) => [i.tabId, i.typeLine])).toEqual([
      [TABS[0], 'Chaos Orb'],
      [TABS[1], 'Crimson Temple Map'],
      [TABS[3], 'Heavy Belt'],
      [TABS[3], 'Divine Orb'],
      [TABS[3], 'Vaal Regalia'],
    ]);

    await r.setTracked(TABS[2], true);
    r.time.now = NOW + 600_000;
    expect(await r.tick()).toBe('changed');
    expect(r.tabs()[2]).toMatchObject({
      tracked: true,
      firstSeenAtMs: NOW,
      lastSeenAtMs: r.time.now,
    });
    expect(r.sent().slice(3)).toEqual(['1:0', '1:1', '1:2', '1:3']);
    expect(r.snapshots()[0]).toMatchObject({ id: 2, complete: true, tabsWalked: 4 });
  });

  it('a tab toggled during the walk is walked as the walk read it at its start', async () => {
    const r = stashRig(opened);
    await r.tick();
    const { stash } = r.test.store;
    r.hooks.onSend = (tabIndex) => {
      if (tabIndex === '1') {
        stash.setTracked(leagueOf(), TABS[3], false).catch(() => undefined);
      }
    };
    r.time.now = NOW + 600_000;
    expect(await r.tick()).toBe('changed');
    expect(r.sent().slice(3)).toEqual(['1:0', '1:1', '1:3']);
    expect(r.snapshots()[0]).toMatchObject({ complete: true, tabsWalked: 3 });
    expect(r.tabs()[3]).toMatchObject({ tracked: false });
  });

  it('the items are priced by the stored pass: the total over the priced ones, the unpriced counted in the log', async () => {
    const r = stashRig(opened, { deps: { ninja: passWithUnique } });
    expect(await r.tick()).toBe('changed');
    const divine = 349.9;
    expect(r.snapshots()).toMatchObject([
      {
        complete: true,
        totalChaos: 42_440,
        divineChaos: divine,
        passAtMs: NOW - 60_000,
        itemCounts: { priced: 3, total: 5 },
      },
    ]);
    expect(r.items(1).map((i) => [i.unitChaos, i.matchKind])).toEqual([
      [1, 'exact'],
      [null, 'none'],
      [40_000, 'approx'],
      [200, 'exact'],
      [null, 'none'],
    ]);
    expect(r.logs).toContainEqual(
      expect.objectContaining({
        event: 'stash-watch.walked',
        items: 5,
        unpriced: 2,
        approx: 1,
        passAtMs: NOW - 60_000,
      }),
    );
  });

  it('no log line or row holds the account', async () => {
    const r = stashRig(opened);
    await r.tick();
    r.answers.set('1', tooMany());
    r.time.now = NOW + 600_000;
    await r.tick();
    const kept = JSON.stringify([
      r.logs,
      r.events,
      r.tabs(),
      r.snapshots(),
      r.items(1),
      r.items(2),
    ]);
    expect(kept).not.toContain(ACCOUNT);
    expect(kept).not.toContain('Seller1');
  });
});

describe('stash walk failures', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it("a 429 on the second tracked tab closes the snapshot complete 0 with the error and keeps the first tab's items", async () => {
    const r = stashRig(opened);
    r.answers.set('1', tooMany());
    expect(await r.tick()).toBe('yielded');
    expect(r.sent()).toEqual(['1:0', '1:1']);
    expect(r.snapshots()).toMatchObject([
      {
        complete: false,
        error: 'trade-error 429 rate-limited',
        tabsWalked: 1,
        totalChaos: null,
        divineChaos: null,
      },
    ]);
    expect(r.items(1).map((i) => i.tabId)).toEqual([TABS[0]]);
    expect(r.test.store.stash.newestComplete(leagueOf())).toEqual({ ok: true, value: null });
  });

  it('a list call that fails, names fewer tabs than its count or none writes nothing', async () => {
    const r = stashRig(opened);
    const tab = { id: TABS[0], n: 'Currency', i: 0, type: 'CurrencyStash' };
    r.answers.set('0', tooMany());
    expect(await r.tick()).toBe('yielded');
    r.answers.set('0', answerOf({ numTabs: 4, tabs: [tab], items: [] }));
    expect(await r.tick()).toBe('failed');
    r.answers.set('0', answerOf({ numTabs: 0, tabs: [], items: [] }));
    expect(await r.tick()).toBe('failed');
    r.answers.set('0', answerOf({ numTabs: 4, items: [] }));
    expect(await r.tick()).toBe('failed');
    expect(r.sent()).toEqual(['1:0', '1:0', '1:0', '1:0']);
    expect([r.tabs(), r.snapshots(), r.events]).toEqual([[], [], []]);
  });

  it('a tab answer whose list names another tab at the index, or no list, ends the walk incomplete: the indexes moved', async () => {
    const [first, second, third, fourth] = listedTabs();
    const moved = [first, second, fourth, third].flatMap((tab, i) =>
      tab === undefined ? [] : [{ ...tab, i }],
    );
    const bodies = [
      { numTabs: 4, tabs: moved, items: [] },
      { numTabs: 4, items: [] },
    ];
    for (const body of bodies) {
      const r = stashRig(opened);
      r.answers.set('3', answerOf(body));
      expect(await r.tick()).toBe('yielded');
      expect(r.snapshots()).toMatchObject([
        { complete: false, error: 'tab moved', tabsWalked: 2, totalChaos: null },
      ]);
    }
  });

  it('an item id seen twice in the walk, in one tab or in two, ends it incomplete before the tab is written', async () => {
    const orb = (id: string) => ({
      id,
      name: '',
      typeLine: 'Chaos Orb',
      baseType: 'Chaos Orb',
      frameType: 5,
    });
    const inTabZero = '01'.repeat(32);
    for (const items of [[orb('x'), orb('x')], [orb(inTabZero)]]) {
      const r = stashRig(opened);
      r.answers.set('1', answerOf({ numTabs: 4, tabs: listedTabs(), items }));
      expect(await r.tick()).toBe('yielded');
      expect(r.snapshots()).toMatchObject([
        { complete: false, error: 'item repeated', tabsWalked: 1, totalChaos: null },
      ]);
      expect(r.items(1)).toHaveLength(1);
    }
  });

  it("a Viscera's modifier lines GGG lists reach the price: the variant they read as prices it, and the row stores no modifier", async () => {
    // The item's member names are GGG's stash ones; a Viscera's real row is not captured yet (synthetic).
    const organ = (id: string, mods: Record<string, unknown>) => ({
      id,
      name: '',
      typeLine: "Greater Brute's Arm",
      baseType: "Greater Brute's Arm",
      frameType: 0,
      ...mods,
    });
    const r = stashRig(opened, {
      deps: {
        ninja: () => ({
          ...poe1PassOf(leagueOf(), NOW - 60_000),
          body: JSON.stringify({
            itemOverviews: [
              {
                type: 'Viscera',
                lines: [
                  { name: "Greater Brute's Arm", variant: '#% increased Strength', chaos: 1489 },
                ],
              },
            ],
          }),
        }),
      },
    });
    const items = [
      organ('v1', { implicitMods: ['5% increased Strength'] }),
      organ('v2', { explicitMods: ['6% increased Strength'] }),
      organ('v3', { explicitMods: [7] }),
      // One malformed member drops only its own lines.
      organ('v4', { implicitMods: ['5% increased Strength'], explicitMods: [7] }),
    ];
    r.answers.set('1', answerOf({ numTabs: 4, tabs: listedTabs(), items }));
    expect(await r.tick()).toBe('changed');
    const rows = r.items(1).filter((i) => i.itemId.startsWith('v'));
    expect(rows.map((i) => [i.itemId, i.unitChaos, i.matchKind])).toEqual([
      ['v1', 1489, 'exact'],
      ['v2', 1489, 'exact'],
      ['v3', null, 'none'],
      ['v4', 1489, 'exact'],
    ]);
    expect(rows[0]).not.toHaveProperty('mods');
  });

  it('with no tab tracked the list is kept and no snapshot opens', async () => {
    const r = stashRig(opened);
    await r.tick();
    for (const id of TABS) {
      await r.setTracked(id, false);
    }
    r.time.now = NOW + 600_000;
    expect(await r.tick()).toBe('unchanged');
    expect(r.snapshots()).toHaveLength(1);
    expect(r.events).toHaveLength(1);
    expect(r.tabs()[0]).toMatchObject({ lastSeenAtMs: r.time.now });
  });

  it("a tab's failed write closes the snapshot incomplete and a failed close publishes nothing", async () => {
    const failed = { ok: false, error: { code: 'store.write', detail: 'x' } } as const;
    const r = stashRig(opened);
    vi.spyOn(r.test.store.stash, 'writeTabItems').mockResolvedValueOnce(failed);
    expect(await r.tick()).toBe('failed');
    expect(r.snapshots()).toMatchObject([{ complete: false, error: 'store store.write' }]);

    vi.spyOn(r.test.store.stash, 'closeSnapshot').mockResolvedValueOnce({
      ok: false,
      error: 'already-closed',
    });
    expect(await r.tick()).toBe('failed');
    expect(r.events).toHaveLength(1);
  });
});

describe('stash walk events', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('one stash.snapshot event with league, id and complete is published after each close, never before the row commits', async () => {
    const seen: unknown[] = [];
    const r = stashRig(opened, {
      deps: {
        publish: (kind, data) => {
          const rows = r.snapshots();
          seen.push([kind, data, rows[0]?.id, rows[0]?.complete]);
        },
      },
    });
    await r.tick();
    r.answers.set('1', tooMany());
    r.time.now = NOW + 600_000;
    await r.tick();
    const event = (id: number, complete: StashSnapshotEvent['complete']) => [
      'stash.snapshot',
      { league: leagueOf(), id, complete },
      id,
      complete,
    ];
    expect(seen).toEqual([event(1, true), event(2, false)]);
  });
});
