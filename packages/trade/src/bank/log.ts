// The seven R32 decision lines: each carries exactly R32's fields plus one `event` key naming the decision.
import type { Family, Priority } from '@exile-workbench/contracts';
import type { RefusalReason, TransportIdentityId } from './types.ts';

type Subject = { readonly identity: TransportIdentityId; readonly family: Family };

export type GrantLine = Subject & {
  readonly event: 'grant';
  readonly priority: Priority;
  readonly origin: string;
};

export type RefusalLine = Subject & {
  readonly event: 'refusal';
  readonly priority: Priority;
  readonly origin: string;
  readonly reason: RefusalReason;
  readonly retryAfterMs: number;
};

export type ResyncLine = Subject & {
  readonly event: 'resync';
  readonly destroyed: number;
  readonly created: number;
  readonly burned: number;
};

export type ForeignSpendLine = Subject & {
  readonly event: 'foreign-spend';
  readonly requests: number;
  readonly perHour: number;
  readonly reserve: number;
  readonly burst: number;
};

export type TooManyRequestsLine = Subject & {
  readonly event: '429';
  readonly spender: 'own' | 'outside';
  readonly gateMs: number;
  readonly retryAfterMs: number;
  readonly strikes: number;
};

export type RestrictionLine = Subject & {
  readonly event: 'restriction';
  readonly gateMs: number;
  readonly restrictionMs: number;
};

export type GateClampLine = Subject & {
  readonly event: 'gate-clamp';
  readonly appliedMs: number;
  readonly askedMs: number;
};

// Each builder copies the named fields one by one, so an extra property on the input never reaches the line.
export const grantLine = (f: Omit<GrantLine, 'event'>): GrantLine => ({
  event: 'grant',
  identity: f.identity,
  family: f.family,
  priority: f.priority,
  origin: f.origin,
});

export const refusalLine = (f: Omit<RefusalLine, 'event'>): RefusalLine => ({
  event: 'refusal',
  identity: f.identity,
  family: f.family,
  priority: f.priority,
  origin: f.origin,
  reason: f.reason,
  retryAfterMs: f.retryAfterMs,
});

export const resyncLine = (f: Omit<ResyncLine, 'event'>): ResyncLine => ({
  event: 'resync',
  identity: f.identity,
  family: f.family,
  destroyed: f.destroyed,
  created: f.created,
  burned: f.burned,
});

export const foreignSpendLine = (f: Omit<ForeignSpendLine, 'event'>): ForeignSpendLine => ({
  event: 'foreign-spend',
  identity: f.identity,
  family: f.family,
  requests: f.requests,
  perHour: f.perHour,
  reserve: f.reserve,
  burst: f.burst,
});

export const tooManyRequestsLine = (
  f: Omit<TooManyRequestsLine, 'event'>,
): TooManyRequestsLine => ({
  event: '429',
  identity: f.identity,
  family: f.family,
  spender: f.spender,
  gateMs: f.gateMs,
  retryAfterMs: f.retryAfterMs,
  strikes: f.strikes,
});

export const restrictionLine = (f: Omit<RestrictionLine, 'event'>): RestrictionLine => ({
  event: 'restriction',
  identity: f.identity,
  family: f.family,
  gateMs: f.gateMs,
  restrictionMs: f.restrictionMs,
});

export const gateClampLine = (f: Omit<GateClampLine, 'event'>): GateClampLine => ({
  event: 'gate-clamp',
  identity: f.identity,
  family: f.family,
  appliedMs: f.appliedMs,
  askedMs: f.askedMs,
});
