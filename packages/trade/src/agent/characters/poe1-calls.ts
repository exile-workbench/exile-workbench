// S35 R2, R5, R8 (Adapter): the PoE1 client's character-window call as the door's three calls, priority agent, origin
// agent-character, and each client error as the door's failure (`old: Workers/AgentCharacter.cs:443-505`).
import type { Result } from '@exile-workbench/contracts';
import type { CharacterWindowKind, ClientError } from '../../client/types.ts';
import type { Poe1CallFailure, Poe1CallResult, Poe1CharacterDeps } from './poe1.ts';

/** `Poe1TradeClient.characterWindow`, declared by shape. */
export type CharacterWindowCall = (input: {
  readonly kind: CharacterWindowKind;
  readonly account: string;
  readonly character: string | null;
  readonly priority: 'agent';
  readonly origin: string;
  readonly signal: AbortSignal;
}) => Promise<Result<string, ClientError>>;

const ORIGIN = 'agent-character';
/** The bank's refusal names a wait; a client refusal with none waits a second (`toAgentAnswer` rounds up to 1 s). */
const NO_WAIT_MS = 1000;

const refusedOf = (error: Extract<ClientError, { kind: 'refused' }>): Poe1CallFailure => {
  switch (error.reason) {
    case 'budget':
      return {
        kind: 'refused',
        failure: {
          kind: 'bank-refused',
          retryAfterMs: error.retryAfterMs ?? NO_WAIT_MS,
          detail: 'gated',
        },
      };
    case 'stopped':
      return { kind: 'refused', failure: { kind: 'stopping' } };
    case 'no-session':
      return { kind: 'refused', failure: { kind: 'no-session' } };
    case 'invalid-input':
      return {
        kind: 'refused',
        failure: { kind: 'bad-request', text: `bad agent character: ${error.detail}` },
      };
    case 'not-securable':
    case 'archive-down':
      return { kind: 'refused', failure: { kind: 'egress', what: error.detail } };
  }
};

const transportOf = (error: Extract<ClientError, { kind: 'transport' }>): Poe1CallFailure => {
  if (error.cause === 'one-sender') {
    return { kind: 'refused', failure: { kind: 'one-sender' } };
  }
  if (error.cause === 'aborted') {
    return { kind: 'refused', failure: { kind: 'stopping' } };
  }
  if (error.cause === 'http' && error.status === 401) {
    return { kind: 'session', status: 401 };
  }
  // The login page under a 200 is the cookie itself (fixture `sessionRefusedHtml`), never a fabricated 401.
  if (error.cause === 'shape' && error.status === 200 && error.detail.includes('text/html')) {
    return { kind: 'session', status: 200 };
  }
  return error.cause === 'http' && error.status !== null
    ? { kind: 'http', status: error.status, text: error.detail }
    : { kind: 'egress', what: error.detail };
};

/** R5, R8: GGG's text in a trade error body keeps its status; a session-class error is the cookie. */
export const callResultOf = (result: Result<string, ClientError>): Poe1CallResult => {
  if (result.ok) {
    return { ok: true, text: result.value };
  }
  const error = result.error;
  if (error.kind === 'refused') {
    return { ok: false, failure: refusedOf(error) };
  }
  if (error.kind === 'transport') {
    return { ok: false, failure: transportOf(error) };
  }
  return {
    ok: false,
    failure:
      error.status === 401 || error.class === 'session'
        ? { kind: 'session', status: error.status }
        : { kind: 'http', status: error.status, text: error.message },
  };
};

/** The door's three calls over the PoE1 client. */
export const poe1CharacterDepsOf = (window: CharacterWindowCall): Poe1CharacterDeps => {
  const call = async (
    kind: CharacterWindowKind,
    target: { readonly account: string; readonly character: string | null },
    signal: AbortSignal,
  ): Promise<Poe1CallResult> =>
    callResultOf(await window({ kind, ...target, priority: 'agent', origin: ORIGIN, signal }));
  return {
    list: async (account, signal) => call('character-list', { account, character: null }, signal),
    items: async (account, name, signal) =>
      call('character-items', { account, character: name }, signal),
    passives: async (account, name, signal) =>
      call('character-passives', { account, character: name }, signal),
  };
};
