// @layer module. S12c R6-R12, R15 / AC7-AC11, AC13, AC14, AC17, AC22: the tick over a hand-built history fake answering
// the recorded fixtures, a hand-built shop-watch peer and a real test store.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  ListingIdSchema,
  parseJsonText,
  Trade2HistoryAnswerSchema,
  type ListingId,
  type Result,
} from '@exile-workbench/contracts';
import type {
  OwnAsk,
  OwnListing,
  SalesWatchStore,
  ShopPollView,
  ShopWatchPeer,
  StoreReadError,
} from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { HistoryInput, HistoryResult } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationFolders } from '../../migration-folders.ts';
import { createSalesTick, type SalesTickDeps } from './tick.ts';

const T0 = 1_793_016_000_000;
const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const A = ListingIdSchema.parse('0123456789abcdef'.repeat(4));
const B = ListingIdSchema.parse('fedcba9876543210'.repeat(4));
const D = ListingIdSchema.parse('d'.repeat(64));
const REF = { file: 'trade2-history/2026-10-31.jsonl', offset: 7, length: 819 } as const;

const recordsOf = (name: string): HistoryResult => {
  const json = parseJsonText(readFixture(`packages/contracts/fixtures/trade2/history/${name}`));
  const parsed = Trade2HistoryAnswerSchema.safeParse(json.ok ? json.value : null);
  return parsed.success
    ? { ok: true, value: { records: parsed.data.result, archived: REF } }
    : { ok: false, error: { kind: 'shape', detail: parsed.error.issues[0]?.path.join('.') ?? '' } };
};

const baseline = {
  id: 1,
  ts: T0,
  league: LEAGUE,
  account: 'Seller1#0001',
  total: 2,
  seen: 2,
  baseline: true,
  refusal: null,
  stamped: 0,
  added: 0,
} as const satisfies ShopPollView;

const askAt = (indexedAtMs: number): OwnAsk => ({
  atMs: indexedAtMs,
  amount: 1,
  currency: 'divine',
  priceType: '~price',
  indexedAtMs,
  archive: { file: 'f', offset: 0, length: 1 },
  resultIndex: 0,
});

const own = (
  id: ListingId,
  o: { ask?: OwnAsk | null; gone?: OwnListing['goneKind'] } = {},
): OwnListing => ({
  league: LEAGUE,
  listingId: id,
  account: 'Seller1#0001',
  firstSeenMs: 1,
  lastSeenMs: 1,
  goneAtMs: o.gone === undefined || o.gone === null ? null : 2,
  goneKind: o.gone ?? null,
  ask: o.ask ?? null,
});

const peerOf = (
  listings: Result<readonly OwnListing[], StoreReadError>,
  last: ShopPollView | null = baseline,
): ShopWatchPeer => ({
  account: () => 'Seller1#0001',
  listings: () => listings,
  lastBaseline: () => last,
});

type Rig = {
  readonly test: TestStore;
  readonly calls: HistoryInput[];
  readonly logs: string[];
  readonly tick: () => ReturnType<ReturnType<typeof createSalesTick>>;
  readonly count: (table: 'sales' | 'stamps') => number;
};

const rig = (
  opened: TestStore[],
  o: {
    readonly answers?: readonly HistoryResult[];
    readonly peer?: ShopWatchPeer | undefined;
    readonly enabled?: boolean;
    readonly league?: typeof LEAGUE | null;
    readonly store?: (real: SalesWatchStore) => Pick<SalesWatchStore, 'record' | 'newestStamps'>;
  },
): Rig => {
  const test = createTestStore({ folders: migrationFolders(), now: T0 });
  opened.push(test);
  const calls: HistoryInput[] = [];
  const logs: string[] = [];
  const answers = [...(o.answers ?? [recordsOf('poe1-shape-synthetic.json')])];
  const real = test.store.salesWatch;
  const committed: Pick<SalesWatchStore, 'record' | 'newestStamps'> = {
    record: async (write) => {
      const answer = real.record(write);
      await test.mono.advanceAsync(0);
      return answer;
    },
    newestStamps: real.newestStamps,
  };
  const deps: SalesTickDeps = {
    history: () => async (input) => {
      calls.push(input);
      return Promise.resolve(answers.shift() ?? recordsOf('poe2-empty.json'));
    },
    store: o.store === undefined ? committed : o.store(real),
    shopWatch: () => ('peer' in o ? o.peer : peerOf({ ok: true, value: [own(A), own(B), own(D)] })),
    league: () => (o.league === undefined ? LEAGUE : o.league),
    rates: () => null,
    enabled: () => o.enabled ?? true,
    wallMs: () => test.wall.nowMs(),
    log: {
      info: (f) => logs.push(String(f['line'] ?? f['event'])),
      warn: (f) => logs.push(String(f['line'] ?? f['event'])),
    },
  };
  const tick = createSalesTick(deps);
  const page = (): number => {
    const read = real.salesPage(LEAGUE, null, 500);
    return read.ok ? read.value.rows.length : -1;
  };
  const stamps = (): number => {
    const read = real.newestStamps(LEAGUE, null);
    return read.ok ? read.value.length : -1;
  };
  return {
    test,
    calls,
    logs,
    tick: async () => tick(new AbortController().signal),
    count: (table) => (table === 'sales' ? page() : stamps()),
  };
};

const byText = (x: string, y: string): number => (x < y ? -1 : Number(x > y));

const tradeError = (status: number, cls: 'session' | 'rate-limited'): HistoryResult => ({
  ok: false,
  error: { kind: 'trade-error', status, code: null, message: 'x', class: cls },
});

describe('sales-watch tick', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('the section disabled, an empty league, a null lastBaseline or every own listing stamped sends nothing, logs sales-watch skipped with its reason and answers changed, and only delisted listings unstamped sends one request', async () => {
    const disabled = rig(opened, { enabled: false });
    expect(await disabled.tick()).toBe('changed');
    const noLeague = rig(opened, { league: null });
    expect(await noLeague.tick()).toBe('changed');
    const noBaseline = rig(opened, { peer: peerOf({ ok: true, value: [own(A)] }, null) });
    expect(await noBaseline.tick()).toBe('changed');
    // A and B are stamped by the first tick, so the second sees every own listing sold.
    const sold = rig(opened, { peer: peerOf({ ok: true, value: [own(A), own(B)] }) });
    await sold.tick();
    expect(await sold.tick()).toBe('changed');
    expect([disabled, noLeague, noBaseline].map((r) => [r.calls.length, r.logs])).toEqual([
      [0, ['sales-watch skipped reason=disabled']],
      [0, ['sales-watch skipped reason=no-league']],
      [0, ['sales-watch skipped reason=no-baseline']],
    ]);
    expect(sold.calls).toHaveLength(1);
    expect(sold.logs.at(-1)).toBe('sales-watch skipped reason=all-sold');
    const delisted = rig(opened, {
      peer: peerOf({ ok: true, value: [own(D, { gone: 'delisted' })] }),
    });
    await delisted.tick();
    expect(delisted.calls).toHaveLength(1);
  });

  it('a relisted listing whose only sold stamp is older than its newest ask indexedAtMs counts as unsold and sends one request', async () => {
    const shop = { listings: [own(A), own(B)] };
    const r = rig(opened, {
      peer: {
        account: () => 'Seller1#0001',
        listings: () => ({ ok: true, value: shop.listings }),
        lastBaseline: () => baseline,
      },
    });
    await r.tick();
    expect(r.count('stamps')).toBe(2);
    // A is re-indexed after its sale (01.09.2026 12:00): sold reads null, so the gate stays open.
    shop.listings = [own(A, { ask: askAt(Date.UTC(2026, 8, 2)) }), own(B)];
    expect(await r.tick()).toBe('changed');
    expect(r.calls).toHaveLength(2);
  });

  it('background.enabled false sends nothing, answers yielded: the history fake answering the bank Err refused background-off writes no row and answers yielded', async () => {
    const r = rig(opened, {
      answers: [
        {
          ok: false,
          error: {
            kind: 'refused',
            reason: 'budget',
            retryAfterMs: 60_000,
            detail: 'background-off',
          },
        },
      ],
    });
    expect(await r.tick()).toBe('yielded');
    expect(r.calls).toHaveLength(1);
    expect(r.count('sales')).toBe(0);
  });

  it('one tick over every scripted answer makes at most one history call', async () => {
    const answers: HistoryResult[] = [
      recordsOf('poe1-shape-synthetic.json'),
      recordsOf('missing-time.json'),
      tradeError(401, 'session'),
      { ok: false, error: { kind: 'refused', reason: 'budget', retryAfterMs: 1, detail: 'x' } },
    ];
    for (const answer of answers) {
      const r = rig(opened, { answers: [answer] });
      await r.tick();
      expect(r.calls).toHaveLength(1);
    }
  });

  it('a bank refusal answers yielded, a 401 and a 403 answer changed with one sales-watch session refused line each, a network failure and a TradeError of class rate-limited answer changed, and none writes a row', async () => {
    const cases: readonly [HistoryResult, string, readonly string[]][] = [
      [
        { ok: false, error: { kind: 'refused', reason: 'budget', retryAfterMs: 1, detail: 'x' } },
        'yielded',
        [],
      ],
      [tradeError(401, 'session'), 'changed', ['sales-watch session refused status=401']],
      [tradeError(403, 'session'), 'changed', ['sales-watch session refused status=403']],
      [
        {
          ok: false,
          error: {
            kind: 'transport',
            cause: 'network',
            status: null,
            detail: 'reset',
            retryAfterMs: null,
          },
        },
        'changed',
        ['sales-watch.transport'],
      ],
      [tradeError(429, 'rate-limited'), 'changed', ['sales-watch.trade-error']],
    ];
    for (const [answer, outcome, lines] of cases) {
      const r = rig(opened, { answers: [answer] });
      expect(await r.tick()).toBe(outcome);
      expect(r.logs).toEqual(lines);
      expect([r.count('sales'), r.count('stamps')]).toEqual([0, 0]);
    }
  });

  it('missing-time writes no merchant_sales or sold_stamps row, logs sales-watch unknown shape with league and detail and answers unchanged', async () => {
    const r = rig(opened, { answers: [recordsOf('missing-time.json')] });
    expect(await r.tick()).toBe('unchanged');
    expect(r.logs).toEqual([`sales-watch unknown shape league=${LEAGUE} detail=result.0.time`]);
    expect([r.count('sales'), r.count('stamps')]).toEqual([0, 0]);
  });

  it('poe1-shape-synthetic read by two ticks inserts 3 then 0 and the table holds 3', async () => {
    const r = rig(opened, {
      answers: [recordsOf('poe1-shape-synthetic.json'), recordsOf('poe1-shape-synthetic.json')],
    });
    expect([await r.tick(), await r.tick()]).toEqual(['changed', 'changed']);
    expect(r.logs).toEqual([
      `sales-watch tick league=${LEAGUE} fetched=3 inserted=3 stamped=2`,
      `sales-watch tick league=${LEAGUE} fetched=3 inserted=0 stamped=0`,
    ]);
    expect(r.count('sales')).toBe(3);
  });

  it('2 fresh records naming own listings of the peer and 1 not stamp 2, and the same answer again stamps 0', async () => {
    const r = rig(opened, {
      answers: [recordsOf('poe1-shape-synthetic.json'), recordsOf('poe1-shape-synthetic.json')],
    });
    await r.tick();
    expect(r.count('stamps')).toBe(2);
    const stamped = r.test.store.salesWatch.newestStamps(LEAGUE, null);
    expect(stamped.ok ? stamped.value.map((s) => s.listingId).toSorted(byText) : null).toEqual(
      [A, B].toSorted(byText),
    );
    await r.tick();
    expect(r.count('stamps')).toBe(2);
  });

  it('a refused write answers failed with no row', async () => {
    const r = rig(opened, {
      store: (real) => ({
        newestStamps: real.newestStamps,
        record: async () =>
          Promise.resolve({ ok: false, error: { code: 'store.write', detail: 'refused' } }),
      }),
    });
    expect(await r.tick()).toBe('failed');
    expect(r.count('sales')).toBe(0);
    expect(r.logs).toEqual([]);
  });

  it('each row archive pointer is the history call ref and its result_index the record position', async () => {
    const r = rig(opened, {});
    await r.tick();
    const page = r.test.store.salesWatch.salesPage(LEAGUE, null, 10);
    const rows = page.ok ? page.value.rows.toSorted((x, y) => x.resultIndex - y.resultIndex) : [];
    expect(rows.map((row) => [row.archive, row.resultIndex])).toEqual([
      [REF, 0],
      [REF, 1],
      [REF, 2],
    ]);
  });

  it('a peer listings Err answers failed and sends nothing, and an absent shop-watch peer answers changed with reason no-shop-watch', async () => {
    const down = rig(opened, {
      peer: peerOf({ ok: false, error: { code: 'store.read', detail: 'x' } }),
    });
    expect(await down.tick()).toBe('failed');
    expect(down.calls).toHaveLength(0);
    const absent = rig(opened, { peer: undefined });
    expect(await absent.tick()).toBe('changed');
    expect(absent.calls).toHaveLength(0);
    expect(absent.logs).toEqual(['sales-watch skipped reason=no-shop-watch']);
  });

  it('the tick line is logged after record resolves and not before', async () => {
    const release: { resolve: () => void } = { resolve: () => undefined };
    const r = rig(opened, {
      store: (real) => ({
        newestStamps: real.newestStamps,
        record: async () => {
          await new Promise<void>((resolve) => {
            release.resolve = resolve;
          });
          return { ok: true, value: { inserted: 3, stamped: 0 } };
        },
      }),
    });
    const ticking = r.tick();
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
    expect(r.logs).toEqual([]);
    release.resolve();
    expect(await ticking).toBe('changed');
    expect(r.logs).toEqual([`sales-watch tick league=${LEAGUE} fetched=3 inserted=3 stamped=0`]);
  });
});
