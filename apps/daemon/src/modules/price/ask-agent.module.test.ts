// @layer module. The agent door's ask runs the overlay's own paid ask: one flight with the overlay, its
// cache window maxAgeMinutes, its rows origin agent, its trade calls at priority agent and origin agent-price.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  PriceRunSchema,
  ListingIdSchema,
  QueryIdSchema,
  type PriceRun,
} from '@exile-workbench/contracts';
import { DIGEST_SERVABLE_MS, type PricingInput, type runPricing } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { archivedRates, ladderInput, ninjaWith } from '../../ladder-ask.testing.ts';
import { createPaidAsk, type PaidAsk, type PaidAskDeps } from './ask.ts';
import { countingTrade2, health, memoryStore } from './ask-testing.ts';

const RING = readFixture('packages/contracts/fixtures/price/run-ring.json');
const LEAGUE = LeagueIdSchema.parse('Dawn');
const NOW_MS = 1_800_000_000_000;
const MINUTE_MS = 60_000;
const AGENT = { priority: 'agent', tradeOrigin: 'agent-price', maxAgeMinutes: 60 } as const;

const RATES = archivedRates(NOW_MS);

const ninjaOf = () => ninjaWith(RATES);

/** A rare ring on the ladder path: the ask's input as game data hands it (its hash is the ask's own). */
const inputOf = (): PricingInput => ladderInput({ game: 'poe2', league: LEAGUE, stats: [] });

const ringRun = (): PriceRun => {
  const parsed = parseJson(RING, PriceRunSchema, 'PriceRun');
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

type Grant = {
  readonly kind: 'search' | 'fetch';
  readonly priority: string;
  readonly origin: string;
};

/** The trade client's facade as the bank sees it: each call's priority and origin, every call refused (nothing leaves). */
const spyTrade2 = (): { readonly client: Trade2Client; readonly grants: Grant[] } => {
  const grants: Grant[] = [];
  const refused = { kind: 'refused', reason: 'budget', retryAfterMs: null, detail: 'spy' } as const;
  const client: Trade2Client = {
    ...countingTrade2().client,
    search: async (input) => {
      grants.push({ kind: 'search', priority: input.priority, origin: input.origin });
      return Promise.resolve({ ok: false, error: refused, archived: null });
    },
    fetch: async (input) => {
      grants.push({ kind: 'fetch', priority: input.priority, origin: input.origin });
      return Promise.resolve({ ok: false, error: refused, archived: null });
    },
  };
  return { client, grants };
};

/** The pricing run faked: one search and one fetch through the run's trade deps, then the ring run held until `release`. */
const fakeS4 = (ratesFrom?: PriceRun['ratesFrom']) => {
  const { promise: opened, resolve } = Promise.withResolvers<undefined>();
  const runs = { n: 0 };
  const run: typeof runPricing = async (_input, ctx, deps) => {
    runs.n += 1;
    await deps.search('{}', deps.signal);
    await deps.fetch(QueryIdSchema.parse('q1'), [ListingIdSchema.parse('a')], deps.signal);
    await opened;
    return {
      ok: true,
      value: {
        ...ringRun(),
        ...(ratesFrom === undefined ? {} : { ratesFrom }),
        runId: ctx.rng(),
        league: LEAGUE,
        spend: { searches: 2, fetches: 1 },
      },
    };
  };
  return {
    run,
    runs,
    release: () => {
      resolve(undefined);
    },
  };
};

const setup = (o: { readonly storeNowMs: number; readonly ratesFrom?: PriceRun['ratesFrom'] }) => {
  const store = memoryStore({ readFails: false, nowMs: o.storeNowMs });
  const trade = spyTrade2();
  const s4 = fakeS4(o.ratesFrom);
  const now = { ms: NOW_MS };
  const deps: PaidAskDeps = {
    recordAsk: store.pricing.recordAsk,
    cachedAnswer: store.pricing.cachedAnswer,
    nowMs: () => now.ms,
    health: health({ writable: true, nowMs: NOW_MS }),
    tierTable: () => null,
    pseudoTables: () => null,
    ninja: ninjaOf(),
    trade2: trade.client,
    bankStatus: () => null,
    ownAccounts: () => [],
    clock: { sleep: async () => Promise.resolve(), runId: () => 'c'.repeat(32) },
    signal: new AbortController().signal,
    runPricing: s4.run,
    info: () => undefined,
  };
  return { ask: createPaidAsk(deps), store, trade, s4, now };
};

const overlayAskOf = (): PaidAsk => ({
  itemText: 'a rare ring',
  league: LEAGUE,
  unit: 'exalted',
  refresh: false,
  input: inputOf(),
  rung0Hash: 'r'.repeat(64),
  gone: new AbortController().signal,
});

const agentAsk = (maxAgeMinutes: number): PaidAsk => ({
  ...overlayAskOf(),
  origin: 'agent',
  agent: { ...AGENT, maxAgeMinutes },
});

describe('agent asks', () => {
  it('the same PoE2 item from the door and the overlay sends one run and both answer, a second ask inside maxAgeMinutes is cached at spend 0, the price_checks row has origin agent, and every grant is priority agent origin agent-price', async () => {
    // Given the store's clock 7 minutes after the run.
    const t = setup({ storeNowMs: NOW_MS + 7 * MINUTE_MS });
    // When the door asks and the overlay asks the same item while the door's run is in flight.
    const door = t.ask(agentAsk(60));
    const overlay = t.ask(overlayAskOf());
    t.s4.release();
    const [fromDoor, fromOverlay] = await Promise.all([door, overlay]);
    // Then one run answered both.
    expect(t.s4.runs.n).toBe(1);
    expect(fromDoor.ok && fromOverlay.ok).toBe(true);
    expect(t.trade.grants).toEqual([
      { kind: 'search', priority: 'agent', origin: 'agent-price' },
      { kind: 'fetch', priority: 'agent', origin: 'agent-price' },
    ]);
    expect(t.store.rows.map((row) => [row.kind, row.origin])).toEqual([['run', 'agent']]);
    // When the door asks again 7 minutes later inside its 60-minute window.
    t.now.ms = NOW_MS + 7 * MINUTE_MS;
    const again = await t.ask(agentAsk(60));
    // Then the stored run answers, cached at spend 0, its replay row origin agent, no run and no grant more.
    expect(
      again.ok ? [again.value.cached, again.value.spend, again.value.ageMinutes] : again,
    ).toEqual([true, { searches: 0, fetches: 0 }, 7]);
    expect(t.s4.runs.n).toBe(1);
    expect(t.trade.grants).toHaveLength(2);
    expect(t.store.rows.map((row) => [row.kind, row.origin])).toEqual([
      ['run', 'agent'],
      ['replay', 'agent'],
    ]);
  });

  it('both cache rules hold for the door: a digest-priced run inside the agent window hits before its source goes stale and misses after, though still inside maxAgeMinutes', async () => {
    // Given the door's run priced on GGG's hourly digest, downloaded at the run's instant, and a 10-hour window.
    const ratesFrom = {
      source: 'cx-digest',
      downloadedMs: NOW_MS,
      bodySha256: 'a'.repeat(64),
    } as const;
    const fresh = setup({ storeNowMs: NOW_MS + 7 * MINUTE_MS, ratesFrom });
    fresh.s4.release();
    await fresh.ask(agentAsk(600));
    fresh.now.ms = NOW_MS + 7 * MINUTE_MS;
    const hit = await fresh.ask(agentAsk(600));
    const late = NOW_MS + DIGEST_SERVABLE_MS;
    const stale = setup({ storeNowMs: late, ratesFrom });
    stale.s4.release();
    await stale.ask(agentAsk(600));
    stale.now.ms = late;
    const miss = await stale.ask(agentAsk(600));
    // Then the fresh one is a replay at spend 0; the stale one pays a second run, the window notwithstanding.
    expect(hit.ok && hit.value.cached).toBe(true);
    expect(fresh.s4.runs.n).toBe(1);
    expect(miss.ok && miss.value.cached).toBe(false);
    expect(stale.s4.runs.n).toBe(2);
  });

  it('a stored run older than maxAgeMinutes is a miss, maxAgeMinutes 0 never reads the cache, and the overlay alone keeps priority click origin overlay', async () => {
    // Given a run stored 7 minutes before the store's clock.
    const t = setup({ storeNowMs: NOW_MS + 7 * MINUTE_MS });
    t.s4.release();
    await t.ask(overlayAskOf());
    expect(t.trade.grants).toEqual([
      { kind: 'search', priority: 'click', origin: 'overlay' },
      { kind: 'fetch', priority: 'click', origin: 'overlay' },
    ]);
    expect(t.store.rows.map((row) => row.origin)).toEqual(['overlay']);
    // When the door asks with a 5-minute window, then with 0.
    const older = await t.ask(agentAsk(5));
    const never = await t.ask(agentAsk(0));
    // Then each pays its own run; the overlay's 48 h window still hits.
    expect([older.ok && older.value.cached, never.ok && never.value.cached]).toEqual([
      false,
      false,
    ]);
    expect(t.s4.runs.n).toBe(3);
    const overlayAgain = await t.ask(overlayAskOf());
    expect(overlayAgain.ok && overlayAgain.value.cached).toBe(true);
    expect(t.store.rows.map((row) => [row.kind, row.origin])).toEqual([
      ['run', 'overlay'],
      ['run', 'agent'],
      ['run', 'agent'],
      ['replay', 'overlay'],
    ]);
  });
});
