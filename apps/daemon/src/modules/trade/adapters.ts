// The trade module's adapters: the bank peers, the session source and the store's archive mapped onto the client's function types.
import { randomUUID } from 'node:crypto';
import {
  userAgentOf,
  type SessionStore,
  type Trade2ClientDeps,
  type TradeTransport,
} from '@exile-workbench/trade';
import type { FastifyBaseLogger } from 'fastify';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext, Peers } from '../../define-module.ts';

/** A missing bank (not registered) answers `stopped`, so nothing is sent. */
const acquireOf =
  (peers: Peers): Trade2ClientDeps['acquire'] =>
  async (req, signal, hooks) =>
    peers.bankAcquire === undefined
      ? Promise.resolve({ kind: 'stopped' })
      : peers.bankAcquire(req, signal, hooks);

/** Every answer reaches the bank when one runs. */
const observeOf =
  (peers: Peers): Trade2ClientDeps['observe'] =>
  (o) => {
    peers.bankObserve?.(o);
  };

const clocksOf = (clock: Clock): Trade2ClientDeps['clock'] => ({
  mono: { now: clock.monoMs, setTimer: clock.setTimer },
  wall: { now: clock.nowMs },
});

const warnLogOf = (logger: FastifyBaseLogger): Trade2ClientDeps['log'] => ({
  warn: (fields) => {
    logger.warn(fields, 'trade');
  },
});

export type ClientParts = {
  readonly transport: TradeTransport;
  readonly session: SessionStore;
  readonly contact: string;
};

/**
 * The client's deps from the module context: the own transport the root built. `archive` is the
 * game's: PoE2's `ctx.store.archive` unless the caller names PoE1's.
 */
export const clientDepsOf = (
  ctx: BaseContext,
  parts: ClientParts,
  archive: BaseContext['store']['archive'] = ctx.store.archive,
): Trade2ClientDeps => ({
  acquire: acquireOf(ctx.peers),
  observe: observeOf(ctx.peers),
  transport: parts.transport,
  session: parts.session.source,
  appendRecord: async (record, signal) => archive.append(record, signal),
  archiveWritable: async (signal) => archive.writable(signal),
  clock: clocksOf(ctx.clock),
  rng: () => randomUUID(),
  userAgent: userAgentOf({ version: ctx.daemon.view().version, contact: parts.contact }),
  log: warnLogOf(ctx.logger),
});
