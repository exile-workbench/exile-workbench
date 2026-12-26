// @layer unit. S37 R3, R7, AC6, AC12: the fallback idles while poe.ninja has a table, spaces its digest cycles by
// 600000 ms, asks the live exchange only while the digest serves nothing and a price check missed within 15 min, and
// keeps the exchange spacing across a restart through the persisted last refresh.
import { CurrencyIdSchema, LeagueIdSchema, type CxDigest } from '@exile-workbench/contracts';
import type { HeldDigest, HeldExchange } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import type { DigestOutcome } from './digest-cycle.ts';
import { CYCLE_SPACING_MS, createRatesFallback, type FallbackDeps } from './fallback-state.ts';

const HOUR = 3_600_000;
const HOUR_START = 1_796_824_800_000;
const WALL = HOUR_START + 2 * HOUR + 600_000;
const SHA = 'd'.repeat(64);
const NEW_LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const DIVINE = 'Metadata/Items/Currency/CurrencyModValues';
const EXALTED = 'Metadata/Items/Currency/CurrencyAddModToRare';
const CHAOS = 'Metadata/Items/Currency/CurrencyRerollRare';

/** A digest hour whose only league is Standard: the new league has no market in it. */
const standardOnly = (): CxDigest => ({
  markets: [
    {
      league: 'Standard',
      market_pair: [DIVINE, EXALTED],
      volume_traded: { [DIVINE]: 10, [EXALTED]: 3000 },
    },
    {
      league: 'Standard',
      market_pair: [CHAOS, DIVINE],
      volume_traded: { [CHAOS]: 60, [DIVINE]: 10 },
    },
  ],
});

const goodExchange = (league: string, downloadedMs: number): HeldExchange => ({
  kind: 'read',
  league,
  downloadedMs,
  bodySha256: SHA,
  exaltedPerDivine: { rate: 40, kept: 6 },
  chaosPerExalted: { rate: 0.25, kept: 7 },
});

/** The store's meta row of the last exchange refresh, shared by the instances of one test as a restart would. */
type Store = Map<'at', number>;

type Rig = {
  readonly deps: FallbackDeps;
  readonly calls: { digest: number; exchange: number };
  readonly clock: { mono: number; wall: number };
  readonly store: Store;
  ninjaReady: boolean;
  writeFails: boolean;
};

const storeOf = (at: number | null): Store => new Map(at === null ? [] : [['at', at]]);

const rigOf = (digest: DigestOutcome, store: Store = storeOf(null), wall = WALL): Rig => {
  const calls = { digest: 0, exchange: 0 };
  const clock = { mono: 0, wall };
  const rig: Rig = {
    calls,
    clock,
    store,
    ninjaReady: false,
    writeFails: false,
    deps: {
      notBeforeMs: () => null,
      league: () => NEW_LEAGUE,
      ninjaHasTable: () => rig.ninjaReady,
      digestCycle: async () => {
        calls.digest += 1;
        return Promise.resolve(digest);
      },
      exchange: async (league) => {
        calls.exchange += 1;
        return Promise.resolve(goodExchange(league, clock.wall));
      },
      wallMs: () => clock.wall,
      monoMs: () => clock.mono,
      exchangeAt: {
        read: () => store.get('at') ?? null,
        write: async (ms) => {
          if (rig.writeFails) {
            return Promise.resolve('failed' as const);
          }
          store.set('at', ms);
          return Promise.resolve('written' as const);
        },
      },
      signal: new AbortController().signal,
    },
  };
  return rig;
};

const held = (): HeldDigest => ({
  hourStartMs: HOUR_START + HOUR,
  bodySha256: SHA,
  digest: standardOnly(),
});

const live = (): AbortSignal => new AbortController().signal;

/** The last refresh well past the spacing: the exchange is due at once. */
const longAgo = (): Store => storeOf(WALL - 10 * CYCLE_SPACING_MS);

describe('the fallback tick (S37 R3, R7)', () => {
  it('asks nothing while poe.ninja has a table for the league', async () => {
    const rig = rigOf('none', longAgo());
    rig.ninjaReady = true;
    const fallback = createRatesFallback(rig.deps);
    fallback.ratesOf(NEW_LEAGUE);
    expect(await fallback.tick(live())).toBe('unchanged');
    expect(rig.calls).toEqual({ digest: 0, exchange: 0 });
  });

  it("prices a new league's first hour off the exchange once a check missed (AC6, R7)", async () => {
    const rig = rigOf(held(), longAgo());
    const fallback = createRatesFallback(rig.deps);
    expect(fallback.ratesOf(NEW_LEAGUE).ok).toBe(false);
    expect(await fallback.tick(live())).toBe('changed');
    expect(rig.calls).toEqual({ digest: 1, exchange: 1 });
    const rates = fallback.ratesOf(NEW_LEAGUE);
    expect(rates.ok && rates.table.from.source).toBe('trade-exchange');
    expect(rates.ok && rates.table.rateOf(CurrencyIdSchema.parse('divine'))).toBe(10);
    expect(rig.store.get('at')).toBe(WALL);
  });

  it('spends nothing on the exchange when no price check missed within 15 min (W2)', async () => {
    const rig = rigOf('none', longAgo());
    const fallback = createRatesFallback(rig.deps);
    await fallback.tick(live());
    expect(rig.calls).toEqual({ digest: 1, exchange: 0 });
    fallback.ratesOf(NEW_LEAGUE);
    rig.clock.wall += 900_000;
    rig.clock.mono += 900_000;
    await fallback.tick(live());
    expect(rig.calls.exchange).toBe(0);
  });

  it('never asks the exchange while the digest serves the league', async () => {
    const rig = rigOf(held(), longAgo());
    const fallback = createRatesFallback({
      ...rig.deps,
      league: () => LeagueIdSchema.parse('Standard'),
    });
    fallback.ratesOf(LeagueIdSchema.parse('Standard'));
    await fallback.tick(live());
    expect(rig.calls).toEqual({ digest: 1, exchange: 0 });
  });

  it('spaces digest cycles by 600000 ms and asks none once the newest ended hour is held', async () => {
    const none = rigOf('none');
    const fallback = createRatesFallback(none.deps);
    await fallback.tick(live());
    none.clock.mono = CYCLE_SPACING_MS - 1;
    await fallback.tick(live());
    expect(none.calls.digest).toBe(1);
    none.clock.mono = CYCLE_SPACING_MS;
    await fallback.tick(live());
    expect(none.calls.digest).toBe(2);
    const full = rigOf(held());
    const holding = createRatesFallback(full.deps);
    await holding.tick(live());
    full.clock.mono = CYCLE_SPACING_MS;
    await holding.tick(live());
    expect(full.calls.digest).toBe(1);
  });

  it('keeps the exchange spacing across a restart through the persisted last refresh (C2, AC12)', async () => {
    const store = longAgo();
    const first = rigOf('none', store);
    const before = createRatesFallback(first.deps);
    before.ratesOf(NEW_LEAGUE);
    await before.tick(live());
    expect(first.calls.exchange).toBe(1);
    const second = rigOf('none', store, WALL + 60_000);
    const after = createRatesFallback(second.deps);
    after.ratesOf(NEW_LEAGUE);
    await after.tick(live());
    expect(second.calls.exchange).toBe(0);
    second.clock.wall = WALL + CYCLE_SPACING_MS;
    second.clock.mono = CYCLE_SPACING_MS - 60_000;
    after.ratesOf(NEW_LEAGUE);
    await after.tick(live());
    expect(second.calls.exchange).toBe(1);
  });

  it('waits the full spacing after a start with no persisted refresh or one in the future (C2)', async () => {
    for (const value of [null, WALL + HOUR]) {
      const rig = rigOf('none', storeOf(value));
      const fallback = createRatesFallback(rig.deps);
      fallback.ratesOf(NEW_LEAGUE);
      await fallback.tick(live());
      expect(rig.calls.exchange, String(value)).toBe(0);
      rig.clock.wall = WALL + CYCLE_SPACING_MS;
      rig.clock.mono = CYCLE_SPACING_MS;
      fallback.ratesOf(NEW_LEAGUE);
      await fallback.tick(live());
      expect(rig.calls.exchange, String(value)).toBe(1);
    }
  });

  it('yields when the bank refuses the digest grant, and fails on a failed cycle', async () => {
    expect(await createRatesFallback(rigOf('refused').deps).tick(live())).toBe('yielded');
    expect(await createRatesFallback(rigOf('failed').deps).tick(live())).toBe('failed');
  });

  it('sends nothing and yields when the durable write of the refresh time rejects (N1)', async () => {
    const rig = rigOf('none', longAgo());
    rig.writeFails = true;
    const fallback = createRatesFallback(rig.deps);
    fallback.ratesOf(NEW_LEAGUE);
    expect(await fallback.tick(live())).toBe('yielded');
    expect(rig.calls.exchange).toBe(0);
  });

  it('counts a miss only for its own league (N2)', async () => {
    const rig = rigOf('none', longAgo());
    const fallback = createRatesFallback(rig.deps);
    fallback.ratesOf(LeagueIdSchema.parse('Standard'));
    await fallback.tick(live());
    expect(rig.calls.exchange).toBe(0);
  });

  it('spaces refreshes on the monotonic clock: a wall clock set forward sends nothing early, set back blocks nothing (N3)', async () => {
    const rig = rigOf('none', longAgo());
    const fallback = createRatesFallback(rig.deps);
    fallback.ratesOf(NEW_LEAGUE);
    await fallback.tick(live());
    expect(rig.calls.exchange).toBe(1);
    rig.clock.wall += CYCLE_SPACING_MS;
    rig.clock.mono += 60_000;
    fallback.ratesOf(NEW_LEAGUE);
    await fallback.tick(live());
    expect(rig.calls.exchange).toBe(1);
    rig.clock.wall -= 2 * HOUR;
    rig.clock.mono = CYCLE_SPACING_MS;
    fallback.ratesOf(NEW_LEAGUE);
    await fallback.tick(live());
    expect(rig.calls.exchange).toBe(2);
  });
});
