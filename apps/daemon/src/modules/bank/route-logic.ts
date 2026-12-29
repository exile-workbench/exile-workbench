// The bank routes' logic: priority words, body checks with the contract's refusal words, the 413 mapping and the answers.
import {
  FamilySchema,
  parseBankGrantRequest,
  parseBankObserveRequest,
  type BankGrantAnswer,
  type BankIdentitiesAnswer,
  type BankObserveAnswer,
  type BankRouteRefusal,
  type Family,
  type Priority,
  type Result,
} from '@exile-workbench/contracts';
import type { Bank, Grant, ObserveResult, TransportIdentity } from '@exile-workbench/trade';
import { z } from 'zod';
import type { TradeContext } from '../../define-module.ts';

export type ObserveBody = {
  readonly family: Family;
  readonly origin: string;
  /** Null when the body has no status member: no HTTP answer learns nothing. */
  readonly status: number | null;
  readonly headers: Readonly<Record<string, string>>;
};

export type GrantBody = {
  readonly family: Family;
  readonly origin: string;
  readonly priority: Priority;
};

const BODY_TOO_LARGE = 'FST_ERR_CTP_BODY_TOO_LARGE';

const MembersSchema = z.record(z.string(), z.unknown());
const CodedSchema = z.object({ code: z.string(), message: z.string() });

const refusal = (error: BankRouteRefusal['error']): { ok: false; error: BankRouteRefusal } => ({
  ok: false,
  error: { ok: false, error },
});

// A body that is no object has no family.
const membersOf = (raw: unknown): Readonly<Record<string, unknown>> => {
  const parsed = MembersSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
};

/** `click` and its old name `interactive`, and `background`, in any case. Absent reads `click`. Agent never comes over HTTP. */
export const parsePriority = (raw: unknown): Priority | null => {
  if (raw === undefined) {
    return 'click';
  }
  if (typeof raw !== 'string') {
    return null;
  }
  switch (raw.toLowerCase()) {
    case 'click':
    case 'interactive':
      return 'click';
    case 'background':
      return 'background';
    default:
      return null;
  }
};

/** A POST /bank/observe body: family first, then headers. Another bad member reads as a bad observation. */
export const parseObserveBody = (raw: unknown): Result<ObserveBody, BankRouteRefusal> => {
  const members = membersOf(raw);
  if (!FamilySchema.safeParse(members['family']).success) {
    return refusal('unknown family');
  }
  const parsed = parseBankObserveRequest(members);
  if (!parsed.ok) {
    return refusal('headers must be an object');
  }
  const { family, origin, status, headers } = parsed.value;
  // The contract's default of 0 would reset strikes: an absent status is decided on the raw body.
  const answered = Object.hasOwn(members, 'status') ? status : null;
  return { ok: true, value: { family, origin, status: answered, headers } };
};

/** A POST /bank/grant body: family first, then priority. Another bad member reads as a bad priority. */
export const parseGrantBody = (raw: unknown): Result<GrantBody, BankRouteRefusal> => {
  const members = membersOf(raw);
  if (!FamilySchema.safeParse(members['family']).success) {
    return refusal('unknown family');
  }
  const priority = parsePriority(members['priority']);
  const parsed = parseBankGrantRequest(members);
  if (priority === null || !parsed.ok) {
    return refusal('unknown priority');
  }
  return {
    ok: true,
    value: { family: parsed.value.family, origin: parsed.value.origin, priority },
  };
};

export const observeAnswer = (result: ObserveResult): BankObserveAnswer => ({
  ok: true,
  observed: result.observed,
  burned: result.burned,
});

/** `waitMs` is omitted on a grant and 0 on a stop. */
export const grantAnswer = (grant: Grant): BankGrantAnswer => {
  switch (grant.kind) {
    case 'granted':
      return { granted: true };
    case 'refused':
      return { granted: false, waitMs: grant.retryAfterMs };
    case 'stopped':
      return { granted: false, waitMs: 0 };
  }
};

type Identity = BankIdentitiesAnswer['identities'][number];
type IdentityReads = {
  /** The bank's identities, the default one first. */
  readonly identities: readonly TransportIdentity[];
  readonly trade: Pick<TradeContext, 'local' | 'transports'>;
  readonly statusOf: Bank['statusOf'];
};

/** GET /bank/identities, from memory: no send, no store read. */
export const identitiesAnswer = ({
  identities,
  trade,
  statusOf,
}: IdentityReads): BankIdentitiesAnswer => ({
  modules: trade.local?.rows() ?? [],
  identities: identities.flatMap(({ id, exit }): readonly Identity[] => {
    const bank = statusOf(id);
    const module = trade.local?.moduleOf(id) ?? null;
    const ready = trade.transports.find((t) => t.identity.id === id)?.ready?.() ?? true;
    return bank === null
      ? []
      : [{ id, exit, module, verdict: null, bank, ...(ready ? {} : { ready }) }];
  }),
});

/** The contract refusal sent with 400 for Fastify's error on a body over `bodyLimit`, null for every other error. */
export const bodyTooLarge = (error: unknown): BankRouteRefusal | null => {
  const parsed = CodedSchema.safeParse(error);
  return parsed.success && parsed.data.code === BODY_TOO_LARGE
    ? { ok: false, error: 'body too large' }
    : null;
};
