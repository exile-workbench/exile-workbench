// The bank module: one bank over the transports' identities and the store's meta, its three routes, its status as a peer, stopped before the store closes.
import type { FastifyBaseLogger } from 'fastify';
import {
  createBank,
  createBankPersistence,
  OWN_ID,
  withInvalidAnswers,
  type BankLog,
  type MonotonicClock,
  type TradeTransport,
  type TransportIdentity,
  type WallClock,
} from '@exile-workbench/trade';
import type { Clock } from '../../adapters/clock.ts';
import { defineModule } from '../../define-module.ts';
import { firstOwnAccount } from '../../start/trade.ts';
import { identitiesAnswer } from './route-logic.ts';
import { registerBankIdentitiesRoute, registerBankRoutes } from './routes.ts';
import { BankSettingsSchema } from './settings.ts';
import { refusedKeepOf } from './refused-keep.ts';
import { createBankStoreAdapter } from './store-adapter.ts';

/** With no own transport, the bank serves this one identity, its account the start-time own account. */
const defaultIdentityOf = (ownAccounts: readonly string[]): TransportIdentity => ({
  id: OWN_ID,
  account: firstOwnAccount(ownAccounts),
  exit: 'direct',
});

// The first identity is the default one the routes act on.
const identitiesOf = (
  transports: readonly TradeTransport[],
  ownAccounts: readonly string[],
): readonly [TransportIdentity, ...TransportIdentity[]] => {
  const [first, ...rest] = transports.map((t) => t.identity);
  return first === undefined ? [defaultIdentityOf(ownAccounts)] : [first, ...rest];
};

const clocksOf = (clock: Clock): { readonly mono: MonotonicClock; readonly wall: WallClock } => ({
  mono: { now: clock.monoMs, setTimer: clock.setTimer },
  wall: { now: clock.nowMs },
});

// One structured line per decision through the module's logger.
const bankLogOf = (logger: FastifyBaseLogger): BankLog => ({
  info: (fields) => {
    logger.info(fields, 'bank');
  },
  warn: (fields) => {
    logger.warn(fields, 'bank');
  },
});

/** The Run screen Budget, both games. */
const BUDGET_SCREEN = {
  id: 'budget',
  section: 'run',
  title: 'Budget',
  games: ['poe1', 'poe2'],
  noData: {},
} as const;

export const bankModule = defineModule({
  name: 'bank',
  dependsOn: ['status'],
  settings: BankSettingsSchema,
  optional: false,
  register: async (ctx) => {
    const identities = identitiesOf(ctx.trade.transports, ctx.ownAccounts());
    const { mono, wall } = clocksOf(ctx.clock);
    const log = bankLogOf(ctx.logger);
    const store = createBankStoreAdapter(ctx.store.meta, identities);
    const persistence = createBankPersistence({ store, mono, wall, log, identities });
    const core = await createBank({
      identities,
      mono,
      wall,
      log,
      persistence,
      backgroundEnabled: () => ctx.settings.background.enabled,
      ...(ctx.trade.families === undefined ? {} : { families: ctx.trade.families }),
    });
    // Every request of the daemon passes this one bank.
    const own = { session: ctx.trade.session, dataDir: ctx.dataDir };
    const refused = await refusedKeepOf(ctx.store.meta, own, identities);
    if (refused.keyError !== null) {
      // Without the key no refusal survives a restart; say so once.
      log.warn({ event: 'bank.refused-key.unavailable', detail: refused.keyError });
    }
    const bank = withInvalidAnswers(core, { mono, log, keep: refused.keep });
    await registerBankRoutes(ctx.routes, {
      bank,
      identity: identities[0],
      ...(ctx.trade.families === undefined ? {} : { families: ctx.trade.families }),
    });
    registerBankIdentitiesRoute(ctx.routes, {
      identities: () => identitiesAnswer({ identities, trade: ctx.trade, statusOf: bank.statusOf }),
    });
    ctx.hub.screen(BUDGET_SCREEN);
    // The daemon runs module stops before the store closes, so stop's save reaches the store.
    return {
      stop: bank.stop,
      provides: {
        bankStatus: () => bank.status(),
        // The admission hooks reach the bank (a dropped third argument still type-checks).
        bankAcquire: async (req, signal, hooks) => bank.acquire(req, signal, hooks),
        bankObserve: (o) => bank.observe(o),
        bankEstimate: bank.estimate,
        bankStatusOf: bank.statusOf,
        bankKeepSearch: (origins) => {
          bank.keepBackgroundSearch(identities[0].id, origins);
        },
        bankAccessRestored: bank.accessRestored,
        // Reopen now, then note the new session's hash for the next refusal.
        bankCredentialChanged: (identity) => {
          bank.credentialChanged(identity);
          refused.rehash().catch((error: unknown) => {
            log.warn({ event: 'bank.session-hash.failed', error: String(error) });
          });
        },
      },
    };
  },
});
