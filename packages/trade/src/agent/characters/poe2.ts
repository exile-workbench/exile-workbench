// S35 R3-R8 (D-S35-5), S46 R2: the PoE2 character doors over GGG's OAuth API with PoB2's own login, read per call (an expired
// pass renewed first) and held only for this call; every GGG text is scrubbed of the token (and the cookie) before it is cut.
// Live acceptance by GGG: L20, not verified.
import {
  AgentCharacterPoe2AnswerSchema,
  parseJsonText,
  type AgentCharacterPoe2Answer,
  type AgentCharactersAnswer,
  type Result,
} from '@exile-workbench/contracts';
import { OWN_ID } from '../../bank/constants.ts';
import type { BankRequest, Grant, ObserveInput, TradeTransport } from '../../bank/types.ts';
import {
  isPoe2CharacterPath,
  POE2_CHARACTER_FAMILY,
  poe2CharacterRequest,
  type OAuthCall,
} from '../../http/oauth-requests.ts';
import {
  POB2_LOGIN_TEXT,
  readPob2Login,
  readPob2Version,
  type Pob2Files,
} from '../../session/pob2-login.ts';
import { POB2_RENEW_TEXT, type Pob2Renewer } from '../../session/pob2-renew.ts';
import { scrub } from '../../session/scrub.ts';
import { scrubCut, type AgentFailure } from '../refusal.ts';
import type { CharacterAllowance } from './allowance.ts';
import { isObject, listRunOf, summaryOf } from './list-answer.ts';
import {
  ageOf,
  freshHalf,
  type CharacterArchive,
  type CharacterCall,
  type CharacterRun,
  type HalfText,
} from './replay-plan.ts';

export type Poe2CharacterDeps = {
  readonly files: Pob2Files;
  /** The setting `agent.pob2Settings`, read per call. */
  readonly settingsPath: () => string | null;
  readonly acquire: (req: BankRequest, signal: AbortSignal) => Promise<Grant>;
  readonly observe: (o: ObserveInput) => void;
  /** R3: the OAuth transport for one call's token. */
  readonly transportFor: (call: OAuthCall) => TradeTransport;
  /** S46 R2: the daemon's one renewer of PoB2's expired pass (`createPob2Renewer`, its PoB2-running port included). */
  readonly renew: Pob2Renewer['renew'];
};

export type Poe2Context = {
  readonly deps: Poe2CharacterDeps;
  readonly archive: CharacterArchive;
  readonly allowance: CharacterAllowance;
  /** Other secrets GGG may echo (the PoE1 cookie), scrubbed beside the token. */
  readonly secrets: readonly string[];
  readonly signal: AbortSignal;
};

const ORIGIN = 'agent-character-poe2';
const NOT_A_NAME = 'bad agent character: name is not a character name';
const API = "GGG's PoE2 character API";

type Fetched = { readonly text: string; readonly json: Readonly<Record<string, unknown>> };

const statusFailure = (status: number, text: string, asked: 'list' | 'character'): AgentFailure => {
  if (status === 401) {
    return { kind: 'unavailable', text: POB2_LOGIN_TEXT.expired };
  }
  if (status === 403) {
    return { kind: 'unavailable', text: POB2_LOGIN_TEXT.refused };
  }
  if (status === 404) {
    return {
      kind: 'not-found',
      text: asked === 'list' ? 'account not found' : 'character not found',
    };
  }
  return status >= 400 && status < 500
    ? { kind: 'upstream-refused', what: `${API} answered ${String(status)}: ${text}` }
    : { kind: 'egress', what: `${API} answered ${String(status)}: ${text}` };
};

/** One OAuth GET: the bank's grant (family character-poe2, priority agent, the default identity), one send, never retried. */
const fetchPoe2 = async (
  ctx: Poe2Context,
  login: OAuthCall,
  name: string | null,
): Promise<Result<Fetched, AgentFailure>> => {
  const family = POE2_CHARACTER_FAMILY;
  const grant = await ctx.deps.acquire(
    { identity: OWN_ID, family, priority: 'agent', origin: ORIGIN },
    ctx.signal,
  );
  if (grant.kind === 'refused') {
    const { retryAfterMs, reason } = grant;
    return { ok: false, error: { kind: 'bank-refused', retryAfterMs, detail: reason } };
  }
  // A grant that arrives after the caller left (its deadline or hang-up) sends nothing and counts no call.
  if (grant.kind === 'stopped' || ctx.signal.aborted) {
    return { ok: false, error: { kind: 'stopping' } };
  }
  ctx.allowance.count();
  const secrets = [login.token, ...ctx.secrets];
  const sent = await ctx.deps.transportFor(login).send(poe2CharacterRequest(name), ctx.signal);
  const status = sent.ok ? sent.value.status : sent.error.status;
  ctx.deps.observe({
    identity: OWN_ID,
    family,
    spender: 'own',
    origin: ORIGIN,
    priority: 'agent',
    status,
    headers: sent.ok ? sent.value.headers : (sent.error.headers ?? {}),
  });
  if (!sent.ok) {
    return {
      ok: false,
      error:
        sent.error.cause === 'one-sender'
          ? { kind: 'one-sender' }
          : { kind: 'egress', what: scrubCut(`${API}: ${sent.error.detail}`, secrets) },
    };
  }
  // R5: GGG's bytes go to the row and the answer, so an echo of the token or the cookie is replaced here.
  const text = scrub(new TextDecoder().decode(sent.value.body), secrets);
  if (sent.value.status !== 200) {
    return {
      ok: false,
      error: statusFailure(
        sent.value.status,
        scrubCut(text, secrets),
        name === null ? 'list' : 'character',
      ),
    };
  }
  const json = parseJsonText(text);
  return json.ok && isObject(json.value)
    ? { ok: true, value: { text, json: json.value } }
    : { ok: false, error: { kind: 'egress', what: `${API} answered a body that is not JSON` } };
};

const unavailable = (text: string): Result<never, AgentFailure> => ({
  ok: false,
  error: { kind: 'unavailable', text },
});

/** R4, S46 R2: the login, an expired one renewed first (no refresh token = the login ended), else its 503 before any grant. */
const loginOf = async (
  deps: Poe2CharacterDeps,
  nowSec: number,
): Promise<Result<OAuthCall, AgentFailure>> => {
  const path = deps.settingsPath();
  const read = await readPob2Login(deps.files, path, nowSec);
  if (read.ok) {
    return {
      ok: true,
      value: { token: read.token, version: await readPob2Version(deps.files, path) },
    };
  }
  if (read.failure !== 'expired' || path === null) {
    return unavailable(POB2_LOGIN_TEXT[read.failure]);
  }
  if (read.refreshToken === null) {
    return unavailable(POB2_RENEW_TEXT.ended);
  }
  const version = await readPob2Version(deps.files, path);
  const renewed = await deps.renew({
    settingsPath: path,
    refreshToken: read.refreshToken,
    version,
    nowSec,
  });
  return renewed.ok
    ? { ok: true, value: { token: renewed.value.token, version } }
    : unavailable(renewed.error);
};

const SHAPE = {
  kind: 'egress',
  what: `${API} answered a body that is not the documented shape`,
} as const satisfies AgentFailure;

/** The body of the half: fresh in the archive, else fetched (allowance, login, grant, send). */
const bodyOf = async (
  ctx: Poe2Context,
  call: CharacterCall,
  half: 'list' | 'body',
): Promise<Result<HalfText, AgentFailure>> => {
  // Review W7: a name whose path the transport would refuse costs no login read, grant or allowance turn.
  if (!isPoe2CharacterPath(poe2CharacterRequest(call.name).path)) {
    return { ok: false, error: { kind: 'bad-request', text: NOT_A_NAME } };
  }
  const fresh = freshHalf(ctx.archive, call, half);
  if (!fresh.ok) {
    return fresh;
  }
  if (fresh.value !== null) {
    return { ok: true, value: fresh.value };
  }
  const login = await loginOf(ctx.deps, Math.floor(call.now / 1000));
  if (!login.ok) {
    return login;
  }
  const admitted = ctx.allowance.admit(1);
  if (!admitted.ok) {
    return { ok: false, error: { kind: 'agent-cap', retryAfterSec: admitted.retryAfterSec } };
  }
  const fetched = await fetchPoe2(ctx, login.value, call.name);
  return fetched.ok
    ? { ok: true, value: { text: fetched.value.text, fetchedAt: call.now, replayOf: null } }
    : fetched;
};

const jsonOf = (text: string): Readonly<Record<string, unknown>> | null => {
  const json = parseJsonText(text);
  return json.ok && isObject(json.value) ? json.value : null;
};

/** R6: the list from GGG's `{characters: [...]}`. */
export const poe2List = async (
  ctx: Poe2Context,
  call: CharacterCall,
): Promise<CharacterRun<AgentCharactersAnswer>> => {
  const list = await bodyOf(ctx, call, 'list');
  if (!list.ok) {
    return { outcome: { ok: false, failure: list.error }, halves: {} };
  }
  const characters = jsonOf(list.value.text)?.['characters'];
  return listRunOf(call, { list: list.value, characters, shape: SHAPE });
};

/** R6: one character, `items` its `equipment`, `passives` its `passives` (null when absent), `body` GGG's answer verbatim. */
export const poe2Character = async (
  ctx: Poe2Context,
  call: CharacterCall,
): Promise<CharacterRun<AgentCharacterPoe2Answer>> => {
  const body = await bodyOf(ctx, call, 'body');
  if (!body.ok) {
    return { outcome: { ok: false, failure: body.error }, halves: {} };
  }
  const halves = { body: body.value };
  const json = jsonOf(body.value.text);
  const character = json?.['character'];
  const answer = AgentCharacterPoe2AnswerSchema.safeParse({
    ok: true,
    game: 'poe2',
    account: call.account,
    ...ageOf([body.value], call.now),
    character: summaryOf(character),
    items: isObject(character) ? (character['equipment'] ?? null) : null,
    passives: isObject(character) ? (character['passives'] ?? null) : null,
    body: json,
  });
  return answer.success
    ? { outcome: { ok: true, answer: answer.data }, halves }
    : { outcome: { ok: false, failure: SHAPE }, halves };
};
