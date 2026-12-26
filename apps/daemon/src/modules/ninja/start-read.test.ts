// @layer unit. S8 Task 17 (R30, AC35): the start read of the newest stored pass, its failure and an unreadable row.
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NinjaPriceTableSchema,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { createNinjaRuntime } from './runtime.ts';
import { guardTick } from './start-read.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const WALL_MS = 1_800_000_000_000;
const MONO_MS = 50_000_000;
const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';

const TABLE = NinjaPriceTableSchema.parse({
  v: 1,
  divineChaos: 10,
  exaltedPerDivine: 500,
  exaltedChaos: 0.02,
  byTradeId: { chaos: 1, divine: 10, exalted: 0.02 },
  lines: {},
  readTypes: [...NINJA_EXCHANGE_TYPES],
  currencySha256: SHA,
});

const row = (id: number, prices: string): NinjaPassRow =>
  Object.freeze({
    id,
    league: LEAGUE,
    ts: WALL_MS - 60_000,
    first_download_ms: WALL_MS - 60_000,
    currency_sha256: SHA,
    divine_chaos: 10,
    exalted_per_divine: 500,
    types: JSON.stringify(NINJA_EXCHANGE_TYPES),
    missing: '[]',
    parts: '{}',
    prices_v: 1,
    prices,
    payload: '{}',
  });

type NewestAnswer = Result<NinjaPassRow[], { code: 'store.read'; detail: string }>;

/** A store whose `newest` answers by script, the last answer repeating; it counts its reads and has no write. */
const scriptedStore = (
  answers: readonly NewestAnswer[],
): { store: Pick<NinjaStore, 'newest'>; reads: () => number } => {
  const calls: string[] = [];
  return {
    store: {
      newest: (league) => {
        calls.push(league);
        return answers[Math.min(calls.length, answers.length) - 1] ?? { ok: true, value: [] };
      },
    },
    reads: () => calls.length,
  };
};

const runtimeOver = (store: Pick<NinjaStore, 'newest'>, runNows: string[]) =>
  createNinjaRuntime({
    store,
    leagues: [LEAGUE],
    clock: { now: () => MONO_MS, setTimer: () => () => undefined },
    wallMs: () => WALL_MS,
    // S16 A16: no league epoch in these reads.
    notBeforeMs: () => null,
    enabled: () => true,
    gameRunning: () => null,
    fillOf: () => ({ state: 'idle', waitMs: null }),
    runNow: async (o) => {
      runNows.push(`force=${String(o.force)}`);
      return Promise.resolve('yielded');
    },
  });

const reasonOf = (view: ReturnType<ReturnType<typeof runtimeOver>['view']>): string =>
  view.kind === 'missing' ? view.reason : 'ready';

describe('start read', () => {
  it('a failing start read is missing store-unavailable and sends nothing until a read succeeds, a row whose prices is {} is missing unreadable and the row is unchanged', async () => {
    const refused: NewestAnswer = {
      ok: false,
      error: { code: 'store.read', detail: 'connection refused' },
    };
    const good = row(7, JSON.stringify(TABLE));
    const { store, reads } = scriptedStore([
      refused,
      refused,
      refused,
      { ok: true, value: [good] },
    ]);
    const runNows: string[] = [];
    const runtime = runtimeOver(store, runNows);
    expect(reads()).toBe(1);

    // A view read after a failed read retries it once; this one still fails.
    const failed = runtime.view(LEAGUE);
    expect(failed).toMatchObject({
      kind: 'missing',
      reason: 'store-unavailable',
      storeReason: 'connection refused',
    });
    expect(reads()).toBe(2);

    const sent: LeagueId[] = [];
    const tick = guardTick({
      league: () => LEAGUE,
      ensureRead: runtime.state.ensureRead,
      tick: async () => {
        sent.push(LEAGUE);
        return Promise.resolve('changed');
      },
    });
    const signal = new AbortController().signal;
    // The third read still fails: the tick sends nothing and yields, one store read per tick.
    await expect(tick(signal)).resolves.toBe('yielded');
    expect(sent).toHaveLength(0);
    expect(reads()).toBe(3);
    // The fourth read succeeds: the same tick goes on to send, and the view serves the row.
    await expect(tick(signal)).resolves.toBe('changed');
    expect(sent).toHaveLength(1);
    expect(reads()).toBe(4);
    expect(runtime.view(LEAGUE)).toMatchObject({ kind: 'ready', from: { overviewId: 7 } });
    // A read once succeeded is not repeated per tick or per view read.
    await tick(signal);
    expect(reads()).toBe(4);

    const unreadable = row(8, '{}');
    const before = { ...unreadable };
    const second = scriptedStore([{ ok: true, value: [unreadable] }]);
    const kept = runtimeOver(second.store, []);
    const view = kept.view(LEAGUE);
    expect(reasonOf(view)).toBe('unreadable');
    expect(view).toMatchObject({ storeReason: null });
    expect(kept.state.ensureRead(LEAGUE)).toBe(true);
    expect(unreadable).toStrictEqual(before);
    expect(kept.state.newestRow(LEAGUE)).toStrictEqual({
      askedAll: false,
      id: 8,
      firstDownloadMs: WALL_MS - 60_000,
      table: null,
    });
  });
});
