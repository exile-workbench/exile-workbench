// The trade module (S3 R3, R25, R26, R27; S22 R9; S27 R15, R20): the session route, one client per game over the own transport, its status part and the leagues read at start.
import type { Game } from '@exile-workbench/contracts';
import {
  createTrade2Client,
  createTradeClient,
  OWN_ID,
  SEND_ABORT,
  type ClientError,
  type Poe1TradeClient,
  type SessionStore,
  type Trade2Client,
  type Trade2ClientDeps,
  type TradeClientOf,
} from '@exile-workbench/trade';
import type { FastifyBaseLogger } from 'fastify';
import type { BaseContext, TradeContext, TradeStatusPart } from '../../define-module.ts';
import { defineModule } from '../../define-module.ts';
import { TradeSettingsSchema } from '../../start/trade.ts';
import { registerAccountRoute } from './account-route.ts';
import { clientDepsOf, type ClientParts } from './adapters.ts';
import { createRateHeaderTap } from './rate-headers.ts';
import { registerSessionRoute } from './session-route.ts';

/** W3: how long stop waits for the start read to settle before it lets the store close. */
const STOP_READ_BOUND_MS = 2_000;

/** S1 R19's stored: set by one read at start, a successful route save and (S27 R20) a client's own session read, never by a file read per status request. */
type Stored = {
  readonly value: () => boolean;
  /** S27 R20: a client read a cookie, saved by the route or imported beside the daemon. */
  readonly seen: () => void;
  /** Sets the flag, then tells the client (once it exists) that a new cookie replaced the refused one. */
  readonly note: () => void;
  readonly onSaved: (listener: () => void) => void;
};

const storedFlag = (start: { readonly stored: boolean }): Stored => {
  const state: { value: boolean; listener: (() => void) | null } = {
    value: start.stored,
    listener: null,
  };
  return {
    value: () => state.value,
    seen: () => {
      state.value = true;
    },
    note: () => {
      state.value = true;
      state.listener?.();
    },
    onSaved: (listener) => {
      state.listener = listener;
    },
  };
};

/** The route's store, noting each successful save in stored and telling the bank the own credential changed (S2 R35). */
const notingSaves = (
  store: SessionStore,
  stored: Stored,
  credentialChanged: (identity: string) => void,
): SessionStore => ({
  source: store.source,
  save: async (value) => {
    const saved = await store.save(value);
    if (saved.ok) {
      credentialChanged(OWN_ID);
      stored.note();
    }
    return saved;
  },
});

/** S27 R20: the clients' store; their read of a cookie imported beside the daemon shows in stored. */
const seeingReads = (store: SessionStore, stored: Stored): SessionStore => ({
  save: store.save,
  source: async () => {
    const read = await store.source();
    if (read.ok) {
      stored.seen();
    }
    return read;
  },
});

type Found =
  | { readonly ok: true; readonly parts: ClientParts }
  | { readonly ok: false; readonly reason: string };

// R3: no contact, a bad one or no session store builds no own transport; the root names why in ownError.
const partsOf = (trade: TradeContext, contact: string | undefined): Found => {
  const transport = trade.transports.find((t) => t.identity.id === OWN_ID);
  if (trade.ownError !== null) {
    return { ok: false, reason: trade.ownError };
  }
  if (transport === undefined || trade.session === null || contact === undefined) {
    return { ok: false, reason: 'no own transport' };
  }
  return { ok: true, parts: { transport, session: trade.session, contact } };
};

const offStatus =
  (stored: Stored): (() => TradeStatusPart) =>
  () => ({ session: stored.value(), archiveDegraded: false });

// R25 from memory only. S1 R19: a cookie is stored and neither game's client saw it refused on its last use.
const statusOf =
  (
    client: Trade2Client,
    poe1: Poe1TradeClient | undefined,
    stored: Stored,
  ): (() => TradeStatusPart) =>
  () => {
    const status = client.status();
    const refused = stored.value() && [client, poe1].some((c) => c?.status().session === 'refused');
    return {
      session: stored.value() && !refused,
      archiveDegraded: status.archiveDegraded,
      ...(refused ? { sessionRefused: true } : {}),
    };
  };

// A log names the error's class, reason or cause, never a body.
const whyOf = (error: ClientError): string => {
  switch (error.kind) {
    case 'trade-error':
      return `trade-error ${error.class}`;
    case 'refused':
      return `refused ${error.reason}`;
    case 'transport':
      return `transport ${error.cause}`;
  }
};

// R26: one read at start in the background, so a slow GGG never holds the daemon's start; the client keeps the answer.
const readLeaguesAtStart = async (
  client: Trade2Client,
  signal: AbortSignal,
  logger: FastifyBaseLogger,
): Promise<void> => {
  await client.leagues({ priority: 'agent', origin: 'daemon-start', signal }).then(
    (result) => {
      if (!result.ok) {
        logger.warn({ error: whyOf(result.error) }, 'trade leagues read at start failed');
      }
    },
    // The client answers every expected outcome as a Result: a rejection is a bug, logged, the start goes on.
    (error: unknown) => {
      logger.error({ err: error }, 'trade leagues read at start threw');
    },
  );
};

/** S27 R15: the local modules' chooser and the transports it may name; none = the own transport alone. */
const chooserDeps = (trade: TradeContext): Pick<Trade2ClientDeps, 'choose' | 'others'> => {
  const choose = trade.local?.chooser ?? null;
  return choose === null
    ? {}
    : { choose, others: trade.transports.filter((t) => t.identity.id !== OWN_ID) };
};

/** R12: every answer of either game on the own identity feeds the one rate tap before the bank. */
const tappedDeps = (
  deps: Trade2ClientDeps,
  rate: ReturnType<typeof createRateHeaderTap>,
  trade: TradeContext,
): Trade2ClientDeps => ({
  ...deps,
  ...chooserDeps(trade),
  observe: (o) => {
    // S27: EE2 paces the own identity; another's headers say nothing about it.
    if (o.identity === OWN_ID) {
      rate.observe(o);
    }
    deps.observe(o);
  },
});

// S22 R9: the PoE1 client over the same transport, session and bank peers, its records in PoE1's archive; none while that store is down.
const poe1ClientOf = (
  ctx: BaseContext,
  parts: ClientParts,
  rate: ReturnType<typeof createRateHeaderTap>,
): Poe1TradeClient | undefined => {
  const store = ctx.storeFor?.('poe1');
  return store?.ok === true
    ? createTradeClient(
        tappedDeps(clientDepsOf(ctx, parts, store.value.archive), rate, ctx.trade),
        { game: 'poe1' },
      )
    : undefined;
};

export const tradeModule = defineModule({
  name: 'trade',
  dependsOn: ['bank'],
  settings: TradeSettingsSchema,
  optional: true,
  register: async (ctx) => {
    // R27: the session route works whenever the session store loaded, even with the module off.
    const stored = storedFlag({
      stored: ctx.trade.session === null ? false : (await ctx.trade.session.source()).ok,
    });
    if (ctx.trade.session !== null) {
      await registerSessionRoute(ctx.routes, {
        store: notingSaves(ctx.trade.session, stored, (id) =>
          ctx.peers.bankCredentialChanged?.(id),
        ),
      });
    }
    // S16 R24: the route answers `account: null` while no client is built (the module off).
    const built: { client: Trade2Client | undefined } = { client: undefined };
    await registerAccountRoute(ctx.routes, { client: () => built.client, logger: ctx.logger });
    const found = partsOf(ctx.trade, ctx.settings.contact);
    if (!found.ok) {
      ctx.status.off(found.reason);
      return { provides: { tradeStatus: offStatus(stored) } };
    }
    const rate = createRateHeaderTap();
    const parts = { ...found.parts, session: seeingReads(found.parts.session, stored) };
    const client = createTrade2Client(tappedDeps(clientDepsOf(ctx, parts), rate, ctx.trade));
    built.client = client;
    const poe1 = poe1ClientOf(ctx, parts, rate);
    // R25: a saved cookie resets each client's refused verdict, so /status.session reads true at once.
    stored.onSaved(() => {
      client.sessionSaved();
      poe1?.sessionSaved();
    });
    const clients: { readonly [G in Game]: TradeClientOf<G> | undefined } = { poe1, poe2: client };
    const start = new AbortController();
    const read = readLeaguesAtStart(client, start.signal, ctx.logger);
    return {
      // X18: a late start read would append to a closed archive. The bound keeps a read that never settles from holding the stop.
      stop: async () => {
        start.abort(SEND_ABORT.stopped);
        await Promise.race([read, ctx.clock.sleep(STOP_READ_BOUND_MS)]);
      },
      provides: {
        tradeStatus: statusOf(client, poe1, stored),
        trade2: client,
        tradeFor: (game) => clients[game],
        tradeRateHeaders: rate.headersOf,
      },
    };
  },
});

// S27 R11b: the local-module host reads the same page.
export { accountOf } from '@exile-workbench/contracts/account-page';
