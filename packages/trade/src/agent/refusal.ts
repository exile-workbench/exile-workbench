// S34 R6 (X135), S35 R5, R7, R8: every door failure and the one mapper to its status, headers and body; GGG text is scrubbed before it is cut.
import type { AgentPriceRefusal, Game, Spend } from '@exile-workbench/contracts';
import { NOT_SENT_RETRY_MS } from '../bank/constants.ts';
import type { RefusalReason } from '../bank/types.ts';
import { scrub } from '../session/scrub.ts';

/** A message or what holds GGG's or a transport's text: it is scrubCut before it is put here (S35 R5). */
export type AgentFailure =
  | { readonly kind: 'bank-refused'; readonly retryAfterMs: number; readonly detail: RefusalReason }
  | { readonly kind: 'ggg-429'; readonly retryAfterSec: number }
  | { readonly kind: 'one-sender' }
  | { readonly kind: 'no-session' }
  | { readonly kind: 'session-refused'; readonly status: number }
  | { readonly kind: 'trade-error'; readonly message: string }
  | { readonly kind: 'egress'; readonly what: string }
  | { readonly kind: 'upstream-refused'; readonly what: string }
  | { readonly kind: 'store-closed'; readonly game: Game; readonly reason: string }
  | { readonly kind: 'no-league'; readonly game: Game }
  | { readonly kind: 'stopping' }
  | { readonly kind: 'deadline'; readonly path: string; readonly seconds: number }
  | { readonly kind: 'agent-cap'; readonly retryAfterSec: number }
  | { readonly kind: 'not-served'; readonly path: string; readonly peer: string }
  | { readonly kind: 'bad-request'; readonly text: string }
  | { readonly kind: 'not-found'; readonly text: string }
  | { readonly kind: 'private'; readonly text: string }
  | { readonly kind: 'unavailable'; readonly text: string };

/** What every door's entry answers: its answer, or a failure for `toAgentAnswer` with the spend already sent. */
export type AgentDoorOutcome<A> =
  | { readonly ok: true; readonly answer: A }
  | { readonly ok: false; readonly failure: AgentFailure; readonly spend?: Spend };

export type AgentAnswer = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: AgentPriceRefusal;
};

type Row = { readonly status: number; readonly error: string; readonly retryAfterSec?: number };

/** Whole seconds, at least 1: the old PoB client waits this long, and 0 would be a busy retry. */
const wholeSeconds = (seconds: number): number => Math.max(1, Math.ceil(seconds));

/** A transport that was not ready: nothing was sent. */
const ONE_SENDER = {
  status: 503,
  error: 'the connection to the trade site is not ready: nothing was sent',
  retryAfterSec: NOT_SENT_RETRY_MS / 1000,
} as const satisfies Row;

const storeText = (game: Game, reason: string): string =>
  game === 'poe1' ? 'archive unreachable' : `the poe2 archive is unavailable: ${reason}`;

// One row per kind, S34 R6's table plus R1, R4 and S35 R7, R8's; a new kind fails the compile here.
const rowOf = (f: AgentFailure): Row => {
  switch (f.kind) {
    case 'bank-refused':
      return { status: 429, error: 'budget', retryAfterSec: wholeSeconds(f.retryAfterMs / 1000) };
    case 'ggg-429':
      return { status: 429, error: 'rate limited', retryAfterSec: wholeSeconds(f.retryAfterSec) };
    case 'one-sender':
      return ONE_SENDER;
    case 'no-session':
      return { status: 503, error: 'trade session refused (none)' };
    case 'session-refused':
      return { status: 503, error: `trade session refused (${String(f.status)})` };
    case 'trade-error':
      return { status: 400, error: `egress: search refused by the trade API: ${f.message}` };
    case 'egress':
      return { status: 502, error: `egress: ${f.what}` };
    case 'upstream-refused':
      return { status: 400, error: `egress: ${f.what}` };
    case 'store-closed':
      return { status: 503, error: storeText(f.game, f.reason) };
    case 'no-league':
      return {
        status: 503,
        error: f.game === 'poe1' ? 'no league configured' : 'no poe2 league configured',
      };
    case 'stopping':
      return { status: 503, error: 'service stopping' };
    case 'deadline':
      return { status: 503, error: `deadline: ${f.path} held past ${String(f.seconds)} s` };
    case 'agent-cap':
      return { status: 429, error: 'agent cap', retryAfterSec: wholeSeconds(f.retryAfterSec) };
    case 'not-served':
      return { status: 503, error: `${f.path} is not served: ${f.peer} is off` };
    case 'bad-request':
      return { status: 400, error: f.text };
    case 'not-found':
      return { status: 404, error: f.text };
    case 'private':
      return { status: 403, error: f.text };
    case 'unavailable':
      return { status: 503, error: f.text };
  }
};

/** The one mapper (X135): a door's failure to its answer; `spend` rides along only when the run paid (S1:220). */
export const toAgentAnswer = (failure: AgentFailure, spend?: Spend): AgentAnswer => {
  const row = rowOf(failure);
  const retry = row.retryAfterSec;
  const paid = spend !== undefined && spend.searches + spend.fetches > 0;
  return {
    status: row.status,
    headers: retry === undefined ? {} : { 'Retry-After': String(retry) },
    body: {
      ok: false,
      error: row.error,
      ...(retry === undefined ? {} : { retryAfterSec: retry }),
      ...(paid ? { spend } : {}),
    },
  };
};

/** The longest prefix of `text` that is at most `max` UTF-8 bytes and splits no character. */
const cutBytes = (text: string, max: number): string => {
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength <= max) {
    return text;
  }
  let end = max;
  // A byte 10xxxxxx continues a character: back off to the start of the one the cut would split.
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }
  return new TextDecoder().decode(bytes.subarray(0, end));
};

/**
 * Replaces every secret, then cuts to `max` bytes (the old egress's order, `TradeEgressOAuth.cs:151-158`): cut first,
 * and a secret split by the cut would leak its first half.
 */
export const scrubCut = (text: string, secrets: readonly string[], max = 200): string =>
  cutBytes(scrub(text, secrets), max);
