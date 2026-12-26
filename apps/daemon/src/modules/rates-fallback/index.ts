// The rates-fallback module (S37): PoE2 rates when poe.ninja has none, GGG's hourly exchange digest over the `cdn` family,
// then live bulk-exchange offers through the trade2 client, as one in-process job (ADR-0003); its one peer is read by the
// price module only (S37 R12).
import { z } from 'zod';
import { defineModule, type BaseContext } from '../../define-module.ts';
import {
  createMissingHours,
  missingHoursJson,
  runDigestCycle,
  type CycleDeps,
} from './digest-cycle.ts';
import { refreshExchange } from './exchange-refresh.ts';
import { createRatesFallback, type FallbackDeps } from './fallback-state.ts';

/** ADR-0003's values for the one fallback job: the tick paces its own digest and exchange spacing. */
const JOB_SPEC = {
  name: 'rates-fallback',
  game: 'poe2',
  intervalMs: 60_000,
  ceilingMs: 300_000,
  jitter: 0.3,
  standDownMs: 3_600_000,
  degradedAfterMs: 3_600_000,
  presence: { policy: 'ignore', unknown: 'run' },
} as const;

/** C2: the meta row of the last exchange refresh, wall ms as decimal text. */
const EXCHANGE_AT_KEY = 'rates-fallback.exchange-at';

const wallOf = (text: string | null): number | null => {
  const value = text === null ? Number.NaN : Number(text);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
};

/** C2, N1: the stored last exchange refresh; the write is durable and a failed one is logged and answers `failed`. */
const exchangeAtOf = (
  meta: BaseContext['store']['meta'],
  logger: BaseContext['logger'],
): FallbackDeps['exchangeAt'] => ({
  read: () => {
    const read = meta.get(EXCHANGE_AT_KEY);
    return read.ok ? wallOf(read.value) : null;
  },
  write: async (ms) =>
    meta.putDurable(EXCHANGE_AT_KEY, String(ms)).then(
      () => 'written' as const,
      (error: unknown) => {
        logger.warn({ event: 'rates-fallback.exchange-at', cause: String(error) });
        return 'failed' as const;
      },
    ),
});

/** S37 R3a: the meta key of the hours that answered 404, kept across starts. */
const MISSING_HOURS_KEY = 'rates_fallback_missing_hours';

/** S37 R3a: the hours earlier cycles and starts found missing, read at start and saved after each cycle. */
const savedCycleOf = (meta: BaseContext['store']['meta']) => {
  const saved = meta.get(MISSING_HOURS_KEY);
  const missing = createMissingHours(saved.ok ? saved.value : null);
  const cycle = async (held: number | null, signal: AbortSignal, deps: CycleDeps) => {
    try {
      return await runDigestCycle(deps, held, signal);
    } finally {
      meta.put(MISSING_HOURS_KEY, missingHoursJson(missing));
    }
  };
  return { missing, cycle };
};

export const ratesFallbackModule = defineModule({
  name: 'rates-fallback',
  optional: true,
  dependsOn: ['bank', 'jobs', 'trade', 'ninja'],
  settings: z.strictObject({ enabled: z.boolean().default(true) }),
  register: async (ctx) => {
    const { peers } = ctx;
    const { ninja, trade2, bankAcquire, bankObserve } = peers;
    const { meta } = ctx.store;
    const cdn = ctx.trade.cdn ?? null;
    const log = (fields: Readonly<Record<string, unknown>>): void => {
      ctx.logger.info(fields);
    };
    // R7a: the shared ask-triggered read ends only with the module, never with one ask's cancel.
    const stopped = new AbortController();
    const { missing, cycle } = savedCycleOf(meta);
    const fallback = createRatesFallback({
      league: ctx.poe2League,
      ninjaHasTable: (league) =>
        ninja !== undefined && ninja.rateTableOf(ninja.view(league)) !== null,
      digestCycle:
        cdn === null || bankAcquire === undefined || bankObserve === undefined
          ? null
          : async (held, signal) =>
              cycle(held, signal, {
                missing,
                acquire: bankAcquire,
                observe: bankObserve,
                transport: cdn,
                wallMs: ctx.clock.nowMs,
                monoMs: ctx.clock.monoMs,
                log,
              }),
      exchange:
        trade2 === undefined
          ? null
          : async (league, call) =>
              refreshExchange(trade2, { league, wallMs: ctx.clock.nowMs, ...call }),
      wallMs: ctx.clock.nowMs,
      monoMs: ctx.clock.monoMs,
      exchangeAt: exchangeAtOf(meta, ctx.logger),
      signal: stopped.signal,
      // S16 A16: the PoE2 league epoch, the price cache's and poe.ninja's one source.
      notBeforeMs: () => ctx.peers.leagueEpochMs?.('poe2') ?? null,
    });
    const { enabled } = ctx.settings;
    const job = ctx.jobs.define({
      ...JOB_SPEC,
      kind: 'in-process',
      enabled: () => enabled && ctx.poe2League() !== null,
      tick: fallback.tick,
    });
    job.start();
    return Promise.resolve({
      stop: async () => {
        stopped.abort();
        return job.stop();
      },
      provides: { ratesFallback: { ratesOf: fallback.ratesOf, ratesNow: fallback.ratesNow } },
    });
  },
});
