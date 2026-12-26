// @layer module. S37 R1, R12, AC9: the registered module reads a digest hour over the `cdn` transport and the bank, offers
// only its own peer, and leaves S8's `rateTableOf` (what market-watch and sales-watch read) null while it serves rates.
import { readFixture } from '@exile-workbench/config/testing';
import { CurrencyIdSchema, LeagueIdSchema } from '@exile-workbench/contracts';
import { buildNinjaView, priceExchange, rateTableOf, toAgentRates } from '@exile-workbench/pricing';
import type { TradeTransport } from '@exile-workbench/trade';
import { createJob, type InProcessSpec } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import type { BaseContext, Peers } from '../../define-module.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { ratesFallbackModule } from './index.ts';

const HOUR = 3_600_000;
const HOUR_START = 1_796_824_800_000;
const WALL = HOUR_START + 2 * HOUR + 600_000;
const STANDARD = LeagueIdSchema.parse('Standard');

const unused = (): never => {
  throw new Error('not used');
};

/** The base test store with an empty meta: the module reads its last exchange refresh at start. */
const storeWithMeta = (): BaseContext['store'] => ({
  ...testModuleContext('rates-fallback').store,
  meta: {
    get: () => ({ ok: true, value: null }),
    put: () => undefined,
    putDurable: async () => Promise.resolve(),
  },
});

const cdnOf = (paths: string[]): TradeTransport => ({
  identity: { id: 'own', account: null, exit: 'direct' },
  send: async (req) => {
    paths.push(req.path);
    const held = req.path.endsWith(String(HOUR_START / 1000));
    const body = held
      ? readFixture('packages/pricing/src/rates-fallback/fixtures/cx-digest-poe2.json')
      : '{"markets":[]}';
    return Promise.resolve({
      ok: true,
      value: { status: held ? 200 : 404, headers: {}, body: new TextEncoder().encode(body) },
    });
  },
});

/** S8's peer over a view with no pass: its rate table is null. */
const ninjaPeer = (): NonNullable<Peers['ninja']> => ({
  view: (league) =>
    buildNinjaView({
      league,
      newestRow: null,
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs: WALL,
    }),
  rateTableOf,
  priceExchange,
  toAgentRates,
  passAgeMs: () => null,
  uniquesAgeMs: () => null,
});

describe('the rates-fallback module (S37)', () => {
  it('is one in-process poe2 job that serves the digest hour through its own peer (C1, AC9)', async () => {
    const specs: InProcessSpec[] = [];
    const paths: string[] = [];
    const meta = new Map<string, string>();
    const ninja = ninjaPeer();
    const epoch: { ms: number | null } = { ms: null };
    const base = testModuleContext('rates-fallback');
    const ctx = testModuleContext('rates-fallback', {
      clock: { ...base.clock, nowMs: () => WALL, monoMs: () => 0 },
      poe2League: () => STANDARD,
      trade: { ...base.trade, cdn: cdnOf(paths) },
      store: {
        ...base.store,
        meta: {
          get: (key) => ({ ok: true, value: meta.get(key) ?? null }),
          put: (key, value) => {
            meta.set(key, value);
          },
          putDurable: async () => Promise.resolve(),
        },
      },
      jobs: {
        define: (spec) => {
          if (spec.kind === 'child') {
            throw new Error('rates-fallback defines no child job');
          }
          specs.push(spec);
          return {
            ...createJob(spec, {
              clock: { now: () => 0, setTimer: () => () => undefined },
              wallMs: () => WALL,
              rng: () => 0.5,
            }),
            stop: async () => Promise.resolve(),
          };
        },
        state: { get: unused, put: unused },
      },
      peers: {
        ...basePeers(),
        ninja,
        bankAcquire: async () => Promise.resolve({ kind: 'granted' }),
        bankObserve: () => ({ observed: true, burned: 0 }),
        leagueEpochMs: (game) => (game === 'poe2' ? epoch.ms : null),
      },
    });
    const started = await ratesFallbackModule.start(ctx, {});
    expect(Object.keys(started.provides ?? {})).toEqual(['ratesFallback']);
    expect(ratesFallbackModule.dependsOn).toContain('jobs');
    const [spec] = specs;
    expect(spec).toMatchObject({
      kind: 'in-process',
      name: 'rates-fallback',
      game: 'poe2',
      intervalMs: 60_000,
      presence: { policy: 'ignore', unknown: 'run' },
    });
    expect(spec?.enabled()).toBe(true);
    expect(await spec?.tick(new AbortController().signal)).toBe('changed');
    expect(paths).toEqual([
      `/api/currency-exchange/poe2/${String((HOUR_START + HOUR) / 1000)}`,
      `/api/currency-exchange/poe2/${String(HOUR_START / 1000)}`,
    ]);
    const rates = started.provides?.ratesFallback?.ratesOf(STANDARD);
    expect(rates?.ok === true && rates.table.from.source).toBe('cx-digest');
    expect(rates?.ok === true && rates.table.rateOf(CurrencyIdSchema.parse('divine'))).toBe(
      33031 / 5587,
    );
    expect(ninja.rateTableOf(ninja.view(STANDARD))).toBeNull();
    // S16 A16, review W3: the settings module's leagueEpochMs peer, read per call: an hour started before it serves nothing.
    epoch.ms = HOUR_START + 1;
    const after = started.provides?.ratesFallback?.ratesOf(STANDARD);
    expect(after?.ok === false && after.digestWhy).toContain(
      'is from before the league list changed',
    );
    await started.stop?.();
  });

  it('is off when its setting turns it off or no PoE2 league is set (C1)', async () => {
    const specs: InProcessSpec[] = [];
    const jobs = (): BaseContext['jobs'] => ({
      define: (spec) => {
        if (spec.kind === 'child') {
          throw new Error('rates-fallback defines no child job');
        }
        specs.push(spec);
        return {
          ...createJob(spec, {
            clock: { now: () => 0, setTimer: () => () => undefined },
            wallMs: () => WALL,
            rng: () => 0.5,
          }),
          stop: async () => Promise.resolve(),
        };
      },
      state: { get: unused, put: unused },
    });
    await ratesFallbackModule.start(
      testModuleContext('rates-fallback', {
        poe2League: () => STANDARD,
        jobs: jobs(),
        store: storeWithMeta(),
      }),
      { enabled: false },
    );
    await ratesFallbackModule.start(
      testModuleContext('rates-fallback', { jobs: jobs(), store: storeWithMeta() }),
      {},
    );
    expect(specs.map((s) => s.enabled())).toEqual([false, false]);
  });
});
