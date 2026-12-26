// Panel state (S6 R30): the price door's reply in, the panel's view out. A view follows the answer's status and the
// refusal's reason, never the words of `error` (S1 R17).
import {
  DaemonUnavailableSchema,
  parseJson,
  PriceAnswerSchema,
  PriceRefusalSchema,
  type DaemonDown,
  type DaemonUnavailable,
  type PriceAnswer,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import { refusalLineOf, type RefusalLine } from './refusal-lines.ts';

export type PanelView =
  | 'idle'
  | 'running'
  | 'ok'
  | 'insufficient'
  | 'no-market'
  | 'candidates'
  | 'refused'
  | 'starting'
  | 'fault';

/** What the door got: main's answer as text with its HTTP status, or no answer at all (main unreachable). */
export type PriceReply =
  | { readonly kind: 'answer'; readonly httpStatus: number; readonly text: string }
  | { readonly kind: 'no-answer'; readonly cause: string };

type Reading =
  | { readonly kind: 'answer'; readonly answer: PriceAnswer }
  | { readonly kind: 'refusal' }
  /** S16 R34: main's daemon is starting or restarting, a state to wait out, not a fault. */
  | { readonly kind: 'starting'; readonly daemon: DaemonDown }
  | { readonly kind: 'fault'; readonly fault: Fault };

/** A fault's sentence and its raw cause, drawn small under it. */
type Fault = { readonly text: string; readonly detail: string | null };

/** S16 R35: the wait ended and the daemon is still not ready; the user's key is the next step. */
export const STILL_NOT_READY =
  'The price service is still not ready: press the price key again in a moment.';
/** No answer at all, or one that names no cause a player can act on. */
const NO_ANSWER =
  'The price service does not answer: try again, or restart Exile Workbench if it stays so.';

/** A refusal S4's schema does not take: the old door's without a reason, or a newer daemon's with one unknown here. */
const OtherRefusalSchema = z.looseObject({
  ok: z.literal(false),
  error: z.string(),
  retryAfterSec: z.number().positive().optional(),
});

const HTTP_OK = 200;
const HTTP_BAD_GATEWAY = 502;
const UNREADABLE = {
  kind: 'fault',
  fault: { text: NO_ANSWER, detail: 'the answer could not be read' },
} as const satisfies Reading;

const noAnswer = (cause: string): Reading => ({
  kind: 'fault',
  fault:
    cause === STILL_NOT_READY ? { text: cause, detail: null } : { text: NO_ANSWER, detail: cause },
});

const daemonBodyOf = (reply: PriceReply): DaemonUnavailable | null => {
  if (reply.kind !== 'answer' || reply.httpStatus !== HTTP_BAD_GATEWAY) {
    return null;
  }
  const body = parseJson(reply.text, DaemonUnavailableSchema, 'DaemonUnavailable');
  return body.ok ? body.value : null;
};

/** S16 R34: the daemon's typed state in main's 502, null for every other reply. */
export const daemonDownOf = (reply: PriceReply): DaemonDown | null =>
  daemonBodyOf(reply)?.daemon ?? null;

/** S16 R34: whether main's 502 names a daemon being restarted (the chip says restarting). */
export const restartingOf = (reply: PriceReply | null): boolean =>
  reply !== null && daemonDownOf(reply)?.state === 'restarting';

/** The line the starting view shows, from the typed state, never from `error`'s words. */
const startingLineOf = (daemon: DaemonDown): string =>
  daemon.state === 'restarting' && daemon.attempt !== null && daemon.of !== null
    ? `The price service is restarting, try ${String(daemon.attempt)} of ${String(daemon.of)}`
    : `The price service is starting, ${String(daemon.elapsedSec)} s so far`;

const read = (reply: PriceReply): Reading => {
  if (reply.kind === 'no-answer') {
    return noAnswer(reply.cause);
  }
  if (reply.httpStatus === HTTP_OK) {
    const answer = parseJson(reply.text, PriceAnswerSchema, 'PriceAnswer');
    return answer.ok ? { kind: 'answer', answer: answer.value } : UNREADABLE;
  }
  const refusal = parseJson(reply.text, PriceRefusalSchema, 'PriceRefusal');
  if (refusal.ok) {
    return { kind: 'refusal' };
  }
  const body = daemonBodyOf(reply);
  if (body !== null) {
    return body.daemon.state === 'failed'
      ? { kind: 'fault', fault: { text: body.error, detail: body.detail } }
      : { kind: 'starting', daemon: body.daemon };
  }
  const other = parseJson(reply.text, OtherRefusalSchema, 'refusal');
  const error = other.ok ? other.value.error : undefined;
  // main's own 502 (daemon down, `{ok:false,error:"daemon unavailable: ..."}`) is a failure to reach the daemon: fault,
  // shown with the daemon's start reason (AC25).
  if (reply.httpStatus === HTTP_BAD_GATEWAY) {
    return error === undefined ? UNREADABLE : noAnswer(error);
  }
  // The old door's refusals carry no reason (S1 page-price-item-poe2.json `errors`): refused.
  return error === undefined ? UNREADABLE : { kind: 'refusal' };
};

const answerView = (answer: PriceAnswer): PanelView => {
  switch (answer.status) {
    case 'ok':
      return 'ok';
    case 'insufficient_data':
      return 'insufficient';
    case 'no-market':
      return answer.uniqueCandidates === undefined ? 'no-market' : 'candidates';
  }
};

/** The refresh button shows only on a cached answer (R29). */
export const canRefresh = (reply: PriceReply): boolean => {
  const reading = read(reply);
  return reading.kind === 'answer' && reading.answer.cached;
};

/** A refusal's drawn members: the reason's sentence (refusal-lines.ts) and the daemon's own text as its detail. */
export type Refusal = {
  readonly line: RefusalLine;
  readonly detail: string;
  readonly retryAfterSec?: number;
};

/** S21 (D-S21X-21, moved from the block): both refusal shapes (S4's with a reason, the old door's or a newer daemon's without one known) carry `error` and `retryAfterSec`; null for anything else. */
export const refusalOf = (text: string): Refusal | null => {
  const current = parseJson(text, PriceRefusalSchema, 'PriceRefusal');
  const body = current.ok ? current : parseJson(text, OtherRefusalSchema, 'refusal');
  if (!body.ok) {
    return null;
  }
  const { error, retryAfterSec } = body.value;
  return {
    line: refusalLineOf(current.ok ? current.value.reason : null),
    detail: error,
    ...(retryAfterSec === undefined ? {} : { retryAfterSec }),
  };
};

/** The view of a reply. */
export const reduceAnswer = (answer: PriceReply): PanelView => {
  const reading = read(answer);
  switch (reading.kind) {
    case 'answer':
      return answerView(reading.answer);
    case 'refusal':
      return 'refused';
    case 'starting':
      return 'starting';
    case 'fault':
      return 'fault';
  }
};

/** The details' daemon line (S16 R34): main's sentence for a fault with its cause apart (W5), the typed state's words for a start to wait out. */
export const downLineOf = (
  view: PanelView,
  reply: PriceReply | null,
): {
  readonly kind: 'fault' | 'starting';
  readonly text: string;
  readonly detail: string | null;
} | null => {
  if (view === 'fault') {
    const reading = reply === null ? null : read(reply);
    const fault = reading?.kind === 'fault' ? reading.fault : { text: NO_ANSWER, detail: null };
    return { kind: 'fault', ...fault };
  }
  const down = view === 'starting' && reply !== null ? daemonDownOf(reply) : null;
  return down === null ? null : { kind: 'starting', text: startingLineOf(down), detail: null };
};
