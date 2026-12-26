// @layer module. S29 R3, R4, AC3: the fetch of each picked query, its run row and its vanishes, a partial answer judging nothing.
import type { ClientError } from '@exile-workbench/trade';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOUR, idOf, scannerRig, WORLD } from './scanner-rig.testing.ts';

const NOW = WORLD.now;
const LEAGUE = WORLD.league;
const ten = Array.from({ length: 10 }, (_, i) => i + 1);

const SESSION: ClientError = {
  kind: 'trade-error',
  status: 403,
  code: 8,
  message: 'Seller1#0001',
  class: 'session',
} as const;

describe('scanner tick', () => {
  const opened: ReturnType<typeof scannerRig>[] = [];
  /** A rig and the runs its tick handed the store. */
  const open = () => {
    const r = scannerRig();
    opened.push(r);
    const record = vi.spyOn(r.test.store.scanner, 'record');
    return { r, runs: () => record.mock.calls.map(([run]) => run) };
  };
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(opened.splice(0).map(async (r) => r.close()));
  });

  it('a fetch answering 7 of 10 asked ids writes 3 scan_vanishes with their last asks and one scan_runs complete 1 asked 10 alive 7, a second scan of the same ids writes no vanish, and a refused second chunk of a 2-chunk fetch writes one complete 0 row and no vanish', async () => {
    const { r, runs } = open();
    await r.plant({ q: 'q1', ts: NOW - 2 * HOUR, ids: ten });
    for (const n of [2, 5, 9]) {
      r.gone.add(idOf(n));
    }
    expect(await r.tick()).toBe('changed');
    expect(runs()).toMatchObject([
      { queryId: 'q1', league: LEAGUE, asked: 10, alive: 7, complete: true },
    ]);
    expect(
      r
        .vanishes()
        .map((v) => [v.listingId, v.lastSeenAtMs, v.askAmount, v.askCurrency, v.scanRunId]),
    ).toEqual([2, 5, 9].map((n) => [idOf(n), NOW - 2 * HOUR, 2, 'divine', 1]));

    r.time.now = NOW + 600_000;
    expect(await r.tick()).toBe('changed');
    expect(runs()).toHaveLength(2);
    expect(r.vanishes()).toHaveLength(3);

    const two = open();
    await two.r.plant({ q: 'q2', ts: NOW - 2 * HOUR, ids: [...ten, 11] });
    two.r.gone.add(idOf(1));
    two.r.bank.refuseFrom = 2;
    expect(await two.r.tick({ perQuery: 11 })).toBe('yielded');
    expect(two.r.sent()).toHaveLength(1);
    expect(two.runs()).toEqual([
      {
        scannedAtMs: NOW,
        league: LEAGUE,
        queryId: 'q2',
        asked: 11,
        alive: 9,
        complete: false,
        error: 'refused budget',
      },
    ]);
    expect(two.r.vanishes()).toEqual([]);
  });

  it('sends one background fetch per picked query under origin scanner-poe1 with its query id, archived', async () => {
    const { r } = open();
    await r.plant({ q: 'q1', ts: NOW - 2 * HOUR, ids: [1] });
    await r.plant({ q: 'q2', ts: NOW - 3 * HOUR, ids: [2] });
    expect(await r.tick()).toBe('changed');
    expect(r.sent()).toEqual([
      ['q2', idOf(2)],
      ['q1', idOf(1)],
    ]);
    const asked = ['fetch', 'background', 'scanner-poe1'];
    expect(r.requests.map((q) => [q.family, q.priority, q.origin])).toEqual([asked, asked]);
    expect(r.records.map((x) => [x.game, x.kind, x.queryId, x.origin])).toEqual([
      ['poe1', 'fetch', 'q2', 'scanner-poe1'],
      ['poe1', 'fetch', 'q1', 'scanner-poe1'],
    ]);
  });

  it('with nothing picked the tick is unchanged, with no client, no league or the worker disabled it yields, none sends', async () => {
    const { r } = open();
    expect(await r.tick()).toBe('unchanged');
    await r.plant({ q: 'q1', ts: NOW - 2 * HOUR, ids: [1] });
    expect(await r.tick({ fetch: () => undefined })).toBe('yielded');
    expect(await r.tick({ league: () => null })).toBe('yielded');
    expect(await r.tick({ enabled: () => false })).toBe('yielded');
    expect(r.sent()).toEqual([]);
  });

  it('a fetch that fails outright writes one complete 0 run per query with a short error and no vanish, and the tick fails', async () => {
    const { r, runs } = open();
    await r.plant({ q: 'q1', ts: NOW - 2 * HOUR, ids: [1] });
    const failing = async () =>
      Promise.resolve({ ok: false, error: SESSION, archived: null } as const);
    expect(await r.tick({ fetch: () => failing })).toBe('failed');
    expect(runs()).toMatchObject([{ complete: false, alive: 0, error: 'trade-error 403 session' }]);
    expect(r.vanishes()).toEqual([]);
    expect(JSON.stringify([r.logs, runs()])).not.toContain('Seller1');
  });

  it('an answer that is not complete and names no error is a cancelled run and no vanish', async () => {
    const { r, runs } = open();
    await r.plant({ q: 'q1', ts: NOW - 2 * HOUR, ids: [1] });
    const value = {
      listings: [],
      missing: [idOf(1)],
      unasked: [],
      complete: false,
      error: null,
      warnings: [],
      archived: [],
    } as const;
    const cancelled = async () => Promise.resolve({ ok: true, value, archived: null } as const);
    expect(await r.tick({ fetch: () => cancelled })).toBe('yielded');
    expect(runs()).toMatchObject([{ complete: false, error: 'cancelled' }]);
    expect(r.vanishes()).toEqual([]);
  });

  it('an id GGG did not answer at all makes the run complete 0 with no vanish, its nulls included, and the tick fails', async () => {
    const { r, runs } = open();
    await r.plant({ q: 'q1', ts: NOW - 2 * HOUR, ids: ten });
    r.gone.add(idOf(2));
    r.skipped.add(idOf(5));
    expect(await r.tick()).toBe('failed');
    expect(runs()).toMatchObject([{ asked: 10, alive: 8, complete: false, error: 'unanswered' }]);
    expect(r.vanishes()).toEqual([]);
  });

  it('a null is a vanish, and an answer of nulls only is logged', async () => {
    const { r, runs } = open();
    await r.plant({ q: 'q1', ts: NOW - 2 * HOUR, ids: [1, 2] });
    r.gone.add(idOf(1));
    expect(await r.tick()).toBe('changed');
    const allNull = () => r.logs.filter((l) => l['event'] === 'scanner.all-null');
    expect(allNull()).toEqual([]);

    r.gone.add(idOf(2));
    r.time.now = NOW + 600_000;
    expect(await r.tick()).toBe('changed');
    expect(runs()[1]).toMatchObject({ alive: 0, complete: true });
    expect(r.vanishes().map((v) => v.listingId)).toEqual([idOf(1), idOf(2)]);
    expect(allNull()).toEqual([
      { event: 'scanner.all-null', league: LEAGUE, queryId: 'q1', asked: 2 },
    ]);
  });

  it('a league changed after the pick still scans under the picked league', async () => {
    const { r, runs } = open();
    await r.plant({ q: 'q1', ts: NOW - 2 * HOUR, ids: [1] });
    const leagues = [LEAGUE, null];
    expect(await r.tick({ league: () => leagues.shift() ?? null })).toBe('changed');
    expect(runs()).toMatchObject([{ league: LEAGUE, complete: true }]);
  });
});
