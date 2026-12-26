// @layer unit. A plugin family declared after the bank restored its row, as the daemon starts (S48 R23, AC44): the declared window governs from the first grant, an undeclared family's row is kept.
import { describe, expect, it } from 'vitest';
import { acquireNow, advance, request, WALL_START_MS, type Harness } from '../testing/fake-bank.ts';
import {
  FEED,
  feedOf,
  perSpan,
  rowsAfterGrants,
  rowsWith,
  savedRow,
  startUndeclared,
  stopped,
  waitMs,
  warnings,
} from '../testing/saved-feed.ts';
import type { RawRows } from './types.ts';

const OLD_ROWS = rowsWith({
  windows: [{ ...perSpan(20, 60_000), releasesMs: [WALL_START_MS + 30_500] }],
});

const TWO = [
  { id: 'own', account: 'acc', exit: 'direct' },
  { id: 'second', account: 'acc-2', exit: 'direct' },
] as const;

// Under `rule`, `own` spent 1 with no gate, `second` spent 2 and is gated 40 s.
const rowsOfTwo = (rule: string): RawRows => {
  const window = perSpan(20, 60_000, rule);
  const at = WALL_START_MS + 30_500;
  const own = rowsWith({ windows: [{ ...window, releasesMs: [at] }] });
  const second = rowsWith({
    gateUntilMs: WALL_START_MS + 40_000,
    windows: [{ ...window, releasesMs: [at, at + 1000] }],
  });
  return { ...own, snapshots: { ...own.snapshots, second: second.snapshots['own'] ?? '' } };
};

const gatesOfTwo = (h: Harness): readonly unknown[] =>
  TWO.map(({ id }) => h.bank.statusOf(id)?.families[FEED]?.gatedMs);

describe('bank late declaration', () => {
  it('a window declared after the load governs from the first grant, the saved spend counted', async () => {
    const rows = await rowsAfterGrants(perSpan(4, 10_000), 1);
    const { h, declare } = await startUndeclared(rows, { afterMs: 1000 });
    declare(perSpan(2, 10_000));
    expect(waitMs(h)).toBe(0);
    expect((await acquireNow(h, request(FEED))).grant).toEqual({ kind: 'granted' });
    expect((await acquireNow(h, request(FEED))).grant).toBeNull();
    expect(feedOf(h)).toEqual([':2:10 used 2']);
    await advance(h, 9500);
    expect(h.bank.status().families[FEED]).toMatchObject({ queued: 0, spend: { test: 2 } });
  });

  it('a window declared after a status and a save governs too, a slot the old period freed counted again', async () => {
    const gateUntilMs = WALL_START_MS + 20_000;
    const foreignBurns = [{ atMs: WALL_START_MS - 1000, requests: 2 }];
    const old = { ...perSpan(20, 10_000), releasesMs: [WALL_START_MS - 5000] };
    const { h, declare } = await startUndeclared(
      rowsWith({ gateUntilMs, foreignBurns, windows: [old] }),
    );
    h.bank.status();
    expect((await acquireNow(h, request('fetch'))).grant).toEqual({ kind: 'granted' });
    declare(perSpan(7, 60_000));
    expect(feedOf(h)).toEqual([':7:60 used 1']);
    expect(waitMs(h)).toBe(20_000);
    const row = savedRow(await stopped(h));
    expect(row).toMatchObject({
      families: [
        {},
        {
          name: FEED,
          gateUntilMs,
          foreignBurns,
          windows: [{ ...perSpan(7, 60_000), releasesMs: [WALL_START_MS + 45_000] }],
        },
      ],
    });
  });

  it('a window declared while the snapshot is unread governs after its late read', async () => {
    const { h, declare } = await startUndeclared(OLD_ROWS, { unreadFirst: true });
    declare(perSpan(7, 60_000));
    await advance(h, 5000);
    expect(feedOf(h)).toEqual([':7:60 used 1']);
  });

  it('a window declared after a late read governs', async () => {
    const { h, declare } = await startUndeclared(OLD_ROWS, { unreadFirst: true });
    await advance(h, 5000);
    h.bank.status();
    declare(perSpan(7, 60_000));
    expect(feedOf(h)).toEqual([':7:60 used 1']);
  });

  it('a window declared late governs on two identities, each with its own spend and gate', async () => {
    const { h, declare } = await startUndeclared(rowsOfTwo(''), { identities: TWO });
    h.bank.status();
    declare(perSpan(7, 60_000));
    expect(feedOf(h, 'own')).toEqual([':7:60 used 1']);
    expect(feedOf(h, 'second')).toEqual([':7:60 used 2']);
    expect(gatesOfTwo(h)).toEqual([0, 40_000]);
    expect(warnings(h)).toEqual([]);
  });

  it('a late declaration kept out on two identities is told once for each, their spend and gates kept', async () => {
    const { h, declare } = await startUndeclared(rowsOfTwo('Ip'), { identities: TWO });
    declare(perSpan(7, 60_000));
    expect(feedOf(h, 'own')).toEqual(['Ip:20:60 used 1']);
    expect(feedOf(h, 'second')).toEqual(['Ip:20:60 used 2']);
    expect(gatesOfTwo(h)).toEqual([0, 40_000]);
    expect(warnings(h)).toMatchObject([
      { event: 'restore-declaration-not-applied', identity: 'own' },
      { event: 'restore-declaration-not-applied', identity: 'second' },
    ]);
  });
  it('the row of a family no plugin declares takes no answer and is saved as it was', async () => {
    const saved = {
      name: FEED,
      gateUntilMs: 0,
      windows: [{ ...perSpan(20, 60_000), releasesMs: [WALL_START_MS - 30_000_000] }],
      foreignBurns: [],
    };
    const { h } = await startUndeclared(rowsWith(saved));
    const seen = h.bank.observe({
      ...{ identity: 'own', family: FEED, spender: 'outside', status: 429 },
      headers: { 'Retry-After': '600' },
    });
    expect(seen).toEqual({ observed: false, burned: 0 });
    expect(waitMs(h)).toBeNull();
    expect(savedRow(await stopped(h))).toMatchObject({ families: [saved] });
    expect(warnings(h)).toEqual([]);
  });

  it("a late declaration the site's windows keep out is told once, at the declaration", async () => {
    const site = { ...perSpan(10, 300_000, 'Ip'), releasesMs: [] };
    const { h, declare } = await startUndeclared(rowsWith({ windows: [site] }));
    h.bank.status();
    expect(warnings(h)).toEqual([]);
    declare(perSpan(7, 60_000));
    expect(feedOf(h)).toEqual(['Ip:10:300 used 0']);
    h.bank.status();
    await stopped(h);
    expect(warnings(h)).toMatchObject([
      { event: 'restore-declaration-not-applied', declared: perSpan(7, 60_000) },
    ]);
  });
});
