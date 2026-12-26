// The bank core's pure reads: a known identity's state, who owns one (R9), a restored history row (R23), the status input (R30) and the wait estimate (S27 R11).
import type { Family, Priority } from '@exile-workbench/contracts';
import { estimateWait } from './estimate.ts';
import { seedWindowsFor } from './families.ts';
import type { FamilyLimiter } from './family-limiter.ts';
import { mergeFamily } from './limiter-state.ts';
import type { LimiterOwner } from './registry.ts';
import type { FamilyState } from './snapshot.ts';
import type { FamilyStatusInput } from './status.ts';
import type { TransportIdentity, TransportIdentityId } from './types.ts';

/** The state kept for an identity; throws for an id createBank was not given. */
export const known = <T>(state: T | undefined, id: TransportIdentityId): T => {
  if (state === undefined) {
    throw new Error(`bank: unknown identity "${id}". Fix: use an identity createBank was given.`);
  }
  return state;
};

/** The owner of the family's limiter on an identity: the account for `history`, null with none (R9). */
export const ownerOf = (identity: TransportIdentity, family: Family): LimiterOwner | null => {
  if (family !== 'history') {
    return { kind: 'identity', id: identity.id, family };
  }
  return identity.account === null ? null : { kind: 'account', account: identity.account };
};

/** Identities of one account restore one row: merged, so a live merge on any of them counts. */
export const mergedHistory = (rows: readonly (FamilyState | null)[]): FamilyState | undefined =>
  rows.reduce<FamilyState | undefined>(
    (acc, row) => (row === null ? acc : mergeFamily(acc, row, seedWindowsFor('history'))),
    undefined,
  );

export const familyInputOf = (
  limiter: FamilyLimiter,
  queued: number,
  nowMs: number,
): FamilyStatusInput => ({
  windows: limiter.windows,
  foreignBurns: limiter.foreignBurns,
  gateUntilMs: limiter.gateUntil,
  queued,
  tooManyRequests: limiter.tooManyRequests,
  foreignSpend: limiter.foreignSpend,
  spend: limiter.spend(nowMs),
});

/** S27 R11: the projected wait of one request of `priority` on the limiter now (R18). */
export const waitOn = (limiter: FamilyLimiter, priority: Priority, nowMs: number): number =>
  estimateWait(limiter.windows, {
    priority,
    foreignBurns: limiter.foreignBurns,
    count: 1,
    gateLeftMs: limiter.gateLeftMs(nowMs),
    nowMs,
  });
