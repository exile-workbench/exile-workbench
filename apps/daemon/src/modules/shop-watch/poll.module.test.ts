// @layer module. The poll write over the real store (S12a R17, R20-R24, AC10, AC21-AC23, AC40): walks given as values,
// no trade2, a fake wall clock, every commit on the writer's next fake monotonic turn.
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import type { OwnListing } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationFolders } from '../../migration-folders.ts';
import { writePoll, type PollInput, type WrittenPoll } from './poll.ts';
import { STOPS } from './walk.ts';

const T0 = 1_793_016_000_000;
const HOUR = 3_600_000;
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const ACCOUNT = 'Placeholder#0001';

const ids = (prefix: string, n: number): ListingId[] =>
  Array.from({ length: n }, (_, i) =>
    ListingIdSchema.parse(`${prefix}${String(i).padStart(4, '0')}`),
  );

type PollOptions = {
  readonly total?: number | null;
  readonly stopped?: string | null;
  readonly resolved?: readonly ListingId[];
};

type Rig = {
  readonly test: TestStore;
  readonly logs: Record<string, unknown>[];
  /** One poll at `at`, committed. */
  readonly poll: (
    at: number,
    walked: readonly ListingId[],
    o?: PollOptions,
  ) => Promise<WrittenPoll>;
  readonly rows: () => readonly OwnListing[];
};

describe('shop poll', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  const rig = (): Rig => {
    const test = createTestStore({ folders: migrationFolders(), now: T0 });
    opened.push(test);
    const logs: Record<string, unknown>[] = [];
    const deps = {
      store: test.store.shopWatch,
      wallMs: () => test.wall.nowMs(),
      log: {
        info: (f: Readonly<Record<string, unknown>>) => logs.push({ ...f, level: 'info' }),
        warn: (f: Readonly<Record<string, unknown>>) => logs.push({ ...f, level: 'warn' }),
      },
    };
    const poll: Rig['poll'] = async (at, walked, o = {}) => {
      test.wall.set(at);
      const resolved = o.resolved ?? [];
      const input: PollInput = {
        league: LEAGUE,
        account: ACCOUNT,
        walk: {
          kind: 'walked',
          ids: walked,
          total: o.total === undefined ? walked.length + resolved.length : o.total,
          firstQueryId: null,
          firstRecordId: null,
          searches: 1,
          fetches: 1,
          pages: 1,
          stopped: o.stopped ?? null,
          boundary: [],
          fetchRefused: false,
        },
        sweep: resolved.length === 0 ? null : { resolved, fetches: 1 },
        describe: { fetches: 1, described: 0 },
      };
      const pending = writePoll(deps, input);
      await test.mono.advanceAsync(0);
      const written = await pending;
      if (!written.ok) {
        throw new Error(written.error);
      }
      return written.value;
    };
    const rows = (): readonly OwnListing[] => {
      const read = test.store.shopWatch.listings(LEAGUE, ACCOUNT, { gone: true });
      if (!read.ok) {
        throw new Error(read.error.detail);
      }
      return read.value;
    };
    return { test, logs, poll, rows };
  };

  const gone = (r: Rig, kind: string): ListingId[] =>
    r
      .rows()
      .filter((row) => row.goneKind === kind)
      .map((row) => row.listingId);

  it('a listing present at poll n and absent at complete polls n+1 and n+2 is stamped vanished by n+2 with gone_poll_id its id, and a chain of one baseline stamps none vanished', async () => {
    const r = rig();
    const [kept, lost] = [ids('a', 9), ids('x', 1)];
    await r.poll(T0, [...kept, ...lost]);
    await r.poll(T0 + HOUR, [...kept, ...lost]);
    const n1 = await r.poll(T0 + 2 * HOUR, kept);
    expect(n1.view.stamped).toBe(0);
    const n2 = await r.poll(T0 + 3 * HOUR, kept);
    expect(n2.view.stamped).toBe(1);
    expect(gone(r, 'vanished')).toEqual(lost);
    expect(r.rows().find((row) => row.listingId === lost[0])?.goneAtMs).toBe(T0 + 3 * HOUR);
    await r.poll(T0 + 4 * HOUR, [...kept, ...lost]);
    expect(r.logs.filter((l) => l['event'] === 'shop-watch.relisted')).toEqual([
      {
        event: 'shop-watch.relisted',
        league: LEAGUE,
        listingId: lost[0],
        pollId: n2.pollId,
        level: 'info',
      },
    ]);

    const one = rig();
    await one.poll(T0, [...kept, ...lost]);
    const second = await one.poll(T0 + HOUR, kept);
    expect(second.view).toMatchObject({ baseline: true, refusal: null, stamped: 0 });
    expect(gone(one, 'vanished')).toEqual([]);
  });

  it('a row last seen before the previous baseline, by an incomplete poll, is never stamped vanished', async () => {
    const r = rig();
    const [kept, early] = [ids('a', 9), ids('x', 1)];
    await r.poll(T0, [...kept, ...early], { total: 12 });
    await r.poll(T0 + HOUR, kept);
    await r.poll(T0 + 2 * HOUR, kept);
    const third = await r.poll(T0 + 3 * HOUR, kept);
    expect(third.view).toMatchObject({ refusal: null, baseline: true, stamped: 0 });
    expect(gone(r, 'vanished')).toEqual([]);
    expect(r.rows().find((row) => row.listingId === early[0])?.goneAtMs).toBeNull();
  });

  it('three complete polls of 40 after a baseline of 100 refuse with counts 1 and 2, poll 3 stamps every absent row delisted and none vanished, and a refused incomplete poll between them carries the count', async () => {
    const r = rig();
    const all = ids('p', 100);
    const forty = all.slice(0, 40);
    await r.poll(T0, all);
    const p1 = await r.poll(T0 + HOUR, forty);
    expect(p1.view.refusal).toBe(
      'the shop appears to have collapsed (100 -> 40) - 1 of 3 confirming polls',
    );
    const between = await r.poll(T0 + 2 * HOUR, forty.slice(0, 30), { total: 40 });
    expect(between.view.refusal).toBe('the enumeration is incomplete (30 of 40)');
    const newest = r.test.store.shopWatch.newestPolls(LEAGUE, ACCOUNT, 1);
    expect(newest.ok && newest.value[0]).toMatchObject({ collapseTotal: 40, collapsePolls: 1 });
    const p2 = await r.poll(T0 + 3 * HOUR, forty);
    expect(p2.view.refusal).toBe(
      'the shop appears to have collapsed (100 -> 40) - 2 of 3 confirming polls',
    );
    const p3 = await r.poll(T0 + 4 * HOUR, forty);
    expect(p3.view).toMatchObject({ refusal: null, baseline: true, stamped: 60 });
    expect(gone(r, 'delisted')).toEqual(all.slice(40));
    expect(gone(r, 'vanished')).toEqual([]);
  });

  it('a vanished row enumerated again reads NULL in its three gone columns and shop-watch.relisted names the listing and the stamp poll', async () => {
    const r = rig();
    const [kept, lost] = [ids('a', 9), ids('x', 1)];
    await r.poll(T0, [...kept, ...lost]);
    await r.poll(T0 + HOUR, [...kept, ...lost]);
    await r.poll(T0 + 2 * HOUR, kept);
    const stamp = await r.poll(T0 + 3 * HOUR, kept);
    expect(gone(r, 'vanished')).toEqual(lost);
    await r.poll(T0 + 4 * HOUR, [...kept, ...lost]);
    const row = r.rows().find((l) => l.listingId === lost[0]);
    expect(row).toMatchObject({ goneAtMs: null, goneKind: null, lastSeenMs: T0 + 4 * HOUR });
    expect(r.logs.filter((l) => l['event'] === 'shop-watch.relisted')).toEqual([
      {
        event: 'shop-watch.relisted',
        league: LEAGUE,
        listingId: lost[0],
        pollId: stamp.pollId,
        level: 'info',
      },
    ]);
  });

  it('a baseline, 4 incomplete polls and a complete poll 7 h later re-bases and delists, and a collapse count of 2, 4 incomplete polls and a third collapsed poll re-bases and delists', async () => {
    const stale = rig();
    const all = ids('p', 100);
    await stale.poll(T0, all);
    for (let i = 1; i <= 4; i += 1) {
      await stale.poll(T0 + i * HOUR, all.slice(0, 50), { total: 100 });
    }
    const late = await stale.poll(T0 + 7 * HOUR, all.slice(0, 90));
    expect(late.view).toMatchObject({ refusal: null, baseline: true, stamped: 10 });
    expect(gone(stale, 'delisted')).toEqual(all.slice(90));

    const collapsed = rig();
    const forty = all.slice(0, 40);
    await collapsed.poll(T0, all);
    await collapsed.poll(T0 + HOUR, forty);
    await collapsed.poll(T0 + 2 * HOUR, forty);
    for (let i = 3; i <= 6; i += 1) {
      await collapsed.poll(T0 + i * HOUR, forty.slice(0, 30), { total: 40 });
    }
    const third = await collapsed.poll(T0 + 7 * HOUR, forty);
    expect(third.view).toMatchObject({ refusal: null, baseline: true, stamped: 60 });
    const row = collapsed.test.store.shopWatch.newestPolls(LEAGUE, ACCOUNT, 1);
    expect(row.ok && row.value[0]).toMatchObject({ delisted: true, collapsePolls: null });
  });

  it('a walk stopped with the budget refused a page whose union still meets total stamps nothing and writes its sightings, and a page cap stop closed by the sweep may stamp', async () => {
    const r = rig();
    const [kept, lost] = [ids('a', 20), ids('x', 1)];
    await r.poll(T0, [...kept, ...lost]);
    await r.poll(T0 + HOUR, [...kept, ...lost]);
    await r.poll(T0 + 2 * HOUR, kept);
    const budget = await r.poll(T0 + 3 * HOUR, kept, { stopped: STOPS.budget });
    expect(budget.view).toMatchObject({ seen: 20, total: 20, stamped: 0, baseline: false });
    expect(budget.view.refusal).not.toBeNull();
    expect(gone(r, 'vanished')).toEqual([]);
    expect(
      r
        .rows()
        .filter((row) => kept.includes(row.listingId))
        .map((row) => row.lastSeenMs),
    ).toEqual(kept.map(() => T0 + 3 * HOUR));

    const capped = await r.poll(T0 + 4 * HOUR, kept.slice(0, 12), {
      stopped: STOPS.pageCap,
      resolved: kept.slice(12),
    });
    expect(capped.view).toMatchObject({ seen: 20, stamped: 1, refusal: null });
    expect(gone(r, 'vanished')).toEqual(lost);
  });

  it('a poll logs one shop-watch.tick line with league, total -1 when absent, searched, resolved, described, added, stamped, pages and stopped, and a stamp of more than a fifth of seen warns shop-watch.anomaly', async () => {
    const r = rig();
    const [kept, lost] = [ids('a', 7), ids('x', 3)];
    await r.poll(T0, kept, { total: null });
    expect(r.logs.filter((l) => l['event'] === 'shop-watch.tick')).toEqual([
      {
        event: 'shop-watch.tick',
        league: LEAGUE,
        total: -1,
        searched: 7,
        resolved: 0,
        described: 0,
        added: 7,
        stamped: 0,
        pages: 1,
        stopped: null,
        level: 'info',
      },
    ]);
    await r.poll(T0 + HOUR, [...kept, ...lost]);
    await r.poll(T0 + 2 * HOUR, [...kept, ...lost]);
    await r.poll(T0 + 3 * HOUR, kept);
    expect(r.logs.filter((l) => l['event'] === 'shop-watch.anomaly')).toEqual([]);
    await r.poll(T0 + 4 * HOUR, kept);
    expect(r.logs.filter((l) => l['event'] === 'shop-watch.anomaly')).toEqual([
      { event: 'shop-watch.anomaly', league: LEAGUE, what: 'mass-stamp', level: 'warn' },
    ]);
    expect(r.logs.filter((l) => l['event'] === 'shop-watch.tick')).toHaveLength(5);
    expect(r.logs.at(-1)).toMatchObject({
      event: 'shop-watch.tick',
      total: 7,
      stamped: 3,
      added: 0,
    });
  });
});
