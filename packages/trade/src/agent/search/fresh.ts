// S34 R5, R6, R15: the search door's sends through the game's trade client (priority `agent`, origin `agent-search`, so
// each answer is recorded as every request is), and the one reading of a client error as the door's failure.
import type { Game, Trade2Listing } from '@exile-workbench/contracts';
import type { RefusalReason } from '../../bank/types.ts';
import type { Trade2Client } from '../../client/create.ts';
import type { ClientError } from '../../client/types.ts';
import { scrubCut, toAgentAnswer, type AgentFailure } from '../refusal.ts';

/** The calls the door makes: PoE1's client and trade2's share them. */
export type SearchSender = Pick<Trade2Client, 'search' | 'fetch'>;

const AGENT_SEARCH_CALL = { priority: 'agent', origin: 'agent-search' } as const;

/** R6: a 429's retry is never under a second, whatever the gate answers. */
const RATE_LIMIT_FLOOR_MS = 1000;

export type FailureContext = {
  readonly game: Game;
  /** S2's gate for the family after a GGG 429 (ms). */
  readonly gateMs: (family: 'search' | 'fetch') => number;
  /** The session values GGG may echo: scrubbed before any cut (S35 R5). */
  readonly secrets: readonly string[];
};

const REFUSAL_REASONS = [
  'gated',
  'background-ceiling',
  'background-wait',
  'wait-bound',
  'evicted',
  'snapshot-unread',
  'background-off',
  'no-account',
  'identity-refused',
  'invalid-answers',
] as const satisfies readonly RefusalReason[];

/** The bank's reason the client put in detail; gated when it names none. */
const reasonOf = (detail: string): RefusalReason =>
  REFUSAL_REASONS.find((reason) => reason === detail) ?? 'gated';

const refusedFailure = (
  error: Extract<ClientError, { kind: 'refused' }>,
  ctx: FailureContext,
): AgentFailure => {
  switch (error.reason) {
    case 'budget':
      return {
        kind: 'bank-refused',
        retryAfterMs: error.retryAfterMs ?? 0,
        detail: reasonOf(error.detail),
      };
    case 'stopped':
      return { kind: 'stopping' };
    case 'no-session':
      return { kind: 'no-session' };
    case 'archive-down':
      return { kind: 'store-closed', game: ctx.game, reason: error.detail };
    case 'not-securable':
      return { kind: 'bad-request', text: NOT_SECURABLE };
    case 'invalid-input':
      return { kind: 'bad-request', text: `bad agent search: ${error.detail}` };
  }
};

/** R6's rows for one client error of a `family` send. */
export const failureOf = (
  error: ClientError,
  family: 'search' | 'fetch',
  ctx: FailureContext,
): AgentFailure => {
  if (error.kind === 'refused') {
    return refusedFailure(error, ctx);
  }
  if (error.kind === 'transport') {
    if (error.cause === 'one-sender') {
      return { kind: 'one-sender' };
    }
    return error.cause === 'aborted'
      ? { kind: 'stopping' }
      : { kind: 'egress', what: scrubCut(`${error.cause}: ${error.detail}`, ctx.secrets) };
  }
  if (error.status === 429 || error.class === 'rate-limited') {
    return {
      kind: 'ggg-429',
      retryAfterSec: Math.max(RATE_LIMIT_FLOOR_MS, ctx.gateMs(family)) / 1000,
    };
  }
  if (error.class === 'session') {
    return { kind: 'session-refused', status: error.status };
  }
  const message = scrubCut(error.message, ctx.secrets);
  return error.status >= 500
    ? { kind: 'egress', what: `${String(error.status)} ${message}` }
    : { kind: 'trade-error', message };
};

/** R11 (D-S34-4): the text of a body that is not `securable`, both games. */
export const NOT_SECURABLE = 'bad agent search: query.status.option must be "securable"';

/** R15: a bank-refused fetch reads `Retry after <n> seconds` (the old PoB client waits it out by this text); any other its refusal's text. */
export const fetchErrorOf = (failure: AgentFailure): string => {
  const answer = toAgentAnswer(failure);
  return failure.kind === 'bank-refused' && answer.body.retryAfterSec !== undefined
    ? `Retry after ${String(answer.body.retryAfterSec)} seconds`
    : answer.body.error;
};

export type Sent<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ClientError };

type SendOptions = {
  readonly league: string;
  /** The daemon's stop: a granted request completes and is archived (R7). */
  readonly stop: AbortSignal;
  /** The caller's and the deadline's: aborts only a grant still queued, so it is withdrawn unsent. */
  readonly withdraw: AbortSignal;
  readonly onGranted: () => void;
};

export type Searched = {
  readonly queryId: string | null;
  readonly total: number | null;
  readonly ids: readonly string[];
  readonly recordId: string | null;
};

export const sendSearch = async (
  trade: SearchSender,
  body: string,
  o: SendOptions,
): Promise<Sent<Searched>> => {
  const sent = await trade.search({
    ...AGENT_SEARCH_CALL,
    league: o.league,
    body,
    signal: o.stop,
    acquireSignal: o.withdraw,
    onGranted: o.onGranted,
  });
  return sent.ok
    ? {
        ok: true,
        value: {
          queryId: sent.value.answer.id ?? null,
          total: sent.value.answer.total,
          ids: sent.value.answer.result.slice(0, 100),
          recordId: sent.value.recordId,
        },
      }
    : { ok: false, error: sent.error };
};

/** One fetch of at most 10 ids (one chunk): the entries in the ids' order, or the first error. */
export const sendFetch = async (
  trade: SearchSender,
  page: {
    readonly queryId: string;
    readonly ids: readonly string[];
    readonly parentId: string | null;
  },
  o: SendOptions,
): Promise<Sent<readonly Trade2Listing[]>> => {
  const sent = await trade.fetch({
    ...AGENT_SEARCH_CALL,
    league: o.league,
    queryId: page.queryId,
    ids: page.ids,
    parentId: page.parentId,
    signal: o.stop,
    acquireSignal: o.withdraw,
    onGranted: o.onGranted,
  });
  if (!sent.ok) {
    return { ok: false, error: sent.error };
  }
  return sent.value.error === null
    ? { ok: true, value: sent.value.listings }
    : { ok: false, error: sent.value.error };
};
