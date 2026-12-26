// Answer classification (S3 R10, R11, R12): a transport answer becomes the parsed S1 answer, a TradeError or a failure, with its archive outcome.
import {
  parseJson,
  parseTradeErrorBody,
  parseWith,
  StashItemsAnswerSchema,
  Trade2DataAnswerSchema,
  Trade2ExchangeAnswerSchema,
  Trade2FetchAnswerSchema,
  Trade2HistoryAnswerSchema,
  Trade2LeaguesAnswerSchema,
  Trade2SearchAnswerSchema,
  PoeLeaguesAnswerSchema,
  type ContractViolation,
  type PoeLeaguesAnswer,
  type Result,
  type TradeError,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import type { TransportFailure, TransportResponse } from '../bank/types.ts';
import { exactUtf8 } from './record.ts';
import type { CharacterWindowKind, Parsed, RecordOutcome, SendKind } from './types.ts';

// R10 step 2: a bare 429 carries the first 200 bytes of its body as the message.
const BARE_429_MESSAGE_BYTES = 200;

/** The classified answer and the `outcome` label of its archive record (R20), for any parsed answer type. */
export type ClassifiedAs<A> = {
  readonly result: Result<A, TradeError | TransportFailure>;
  readonly outcome: RecordOutcome;
};

/** The classified answer of a request kind. */
export type Classified<K extends SendKind = SendKind> = ClassifiedAs<Parsed<K>>;

const header = (headers: Readonly<Record<string, string>>, name: string): string | undefined =>
  Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];

const failure = (
  cause: 'challenge' | 'http' | 'shape',
  status: number,
  detail: string,
): Classified<never> => ({
  result: { ok: false, error: { kind: 'transport', cause, status, detail, retryAfterMs: null } },
  outcome: cause,
});

const isHtml = (response: TransportResponse): boolean =>
  header(response.headers, 'content-type')?.trim().toLowerCase().startsWith('text/html') ?? false;

// R10 step 1: Cloudflare's challenge, never a session refusal.
const challengeDetail = (response: TransportResponse): string | null => {
  if (header(response.headers, 'cf-mitigated') !== undefined) {
    return 'a cf-mitigated header';
  }
  return response.status === 403 && isHtml(response) ? 'an HTML 403' : null;
};

/**
 * S27 R17: an answer on another identity that is not GGG's (`old: TradeEgressPolicy.cs:55-86`): R10's challenge, or an
 * HTML 503, which on home stays GGG's outage page.
 */
export const isForeignAnswer = (response: TransportResponse): boolean =>
  challengeDetail(response) !== null || (response.status === 503 && isHtml(response));

// R11: first match wins.
const errorClass = (status: number, code: number | null): TradeError['class'] => {
  if (status === 401 || status === 403) {
    return 'session';
  }
  if (status === 429 || code === 3) {
    return 'rate-limited';
  }
  return code === 2 ? 'query' : 'other';
};

const tradeError = (
  status: number,
  body: { readonly code: number | null; readonly message: string },
): Classified<never> => ({
  result: {
    ok: false,
    error: {
      kind: 'trade-error',
      status,
      code: body.code,
      message: body.message,
      class: errorClass(status, body.code),
    },
  },
  outcome: 'trade-error',
});

/** The UTF-8 text without a leading BOM (JSON never starts with one), or `null` when not valid UTF-8. */
const utf8 = (bytes: Uint8Array): string | null =>
  exactUtf8(bytes)?.replace(/^\uFEFF/u, '') ?? null;

const bodyJson = (body: Uint8Array): Result<unknown, string> => {
  const text = utf8(body);
  if (text === null) {
    return { ok: false, error: 'the body is not valid UTF-8' };
  }
  const parsed = parseJson(text, z.unknown(), 'trade2 answer');
  return parsed.ok ? parsed : { ok: false, error: violationText(parsed.error) };
};

const violationText = (violation: ContractViolation): string =>
  `${violation.schema}: ${violation.issues
    .map((issue) => `${issue.path.length === 0 ? '(root)' : issue.path.join('.')} ${issue.message}`)
    .join('; ')}`;

/** The kinds whose answer is GGG's JSON (every one but the account page). */
type JsonKind = Exclude<SendKind, 'account' | CharacterWindowKind>;

const schemaFor = <K extends JsonKind>(kind: K): z.ZodType<Parsed<K>> => {
  const schemas: { readonly [Key in JsonKind]: z.ZodType<Parsed<Key>> } = {
    search: Trade2SearchAnswerSchema,
    fetch: Trade2FetchAnswerSchema,
    exchange: Trade2ExchangeAnswerSchema,
    leagues: Trade2LeaguesAnswerSchema,
    'trade-data': Trade2DataAnswerSchema,
    history: Trade2HistoryAnswerSchema,
    stash: StashItemsAnswerSchema,
  };
  return schemas[kind];
};

// R10 steps 3 to 5, after the error body: a status but 200 is http, a 200 that does not match is shape.
const parseSuccess = <A>(
  schema: { readonly schema: z.ZodType<A>; readonly name: string },
  response: TransportResponse,
  json: Result<unknown, string>,
): ClassifiedAs<A> => {
  if (response.status !== 200) {
    return failure('http', response.status, `HTTP ${String(response.status)}`);
  }
  if (!json.ok) {
    // Spec edges: an HTML login page on 200 is a shape failure that names its content type.
    const contentType = header(response.headers, 'content-type') ?? 'none';
    return failure('shape', response.status, `content-type ${contentType}: ${json.error}`);
  }
  const parsed = parseWith(schema.schema, schema.name, json.value);
  return parsed.ok
    ? { result: parsed, outcome: 'ok' }
    : failure('shape', response.status, violationText(parsed.error));
};

/** R10 steps 2 to 5 for an answer that is GGG's JSON, parsed by `schema` on a 200. */
const classifyJson = <A>(
  schema: { readonly schema: z.ZodType<A>; readonly name: string },
  response: TransportResponse,
): ClassifiedAs<A> => {
  const json = bodyJson(response.body);
  const errorBody = json.ok ? parseTradeErrorBody(json.value) : null;
  if (errorBody?.ok === true) {
    return tradeError(response.status, errorBody.value);
  }
  if (response.status === 429) {
    const head = new TextDecoder('utf-8').decode(response.body.subarray(0, BARE_429_MESSAGE_BYTES));
    return tradeError(response.status, { code: null, message: head });
  }
  return parseSuccess(schema, response, json);
};

const jsonOf =
  <K extends JsonKind>(kind: K) =>
  (response: TransportResponse): Classified<K> =>
    classifyJson({ schema: schemaFor(kind), name: `Trade2 ${kind} answer` }, response);

/** S35 R2, R6: a character-window answer is checked (the list an array, a half an object) and relayed as GGG's text. */
const verbatimOf =
  (kind: CharacterWindowKind) =>
  (response: TransportResponse): Classified<CharacterWindowKind> => {
    const shape: z.ZodType =
      kind === 'character-list' ? z.array(z.unknown()) : z.record(z.string(), z.unknown());
    const checked = classifyJson({ schema: shape, name: `PoE1 ${kind} answer` }, response);
    return checked.result.ok
      ? { result: { ok: true, value: utf8(response.body) ?? '' }, outcome: checked.outcome }
      : { result: checked.result, outcome: checked.outcome };
  };

/** S16 R24: the account page passes through as text on a 200; any other status (a 302 to login included) is http. */
const classifyPage = (response: TransportResponse): Classified<'account'> => {
  if (response.status !== 200) {
    return failure('http', response.status, `HTTP ${String(response.status)}`);
  }
  const text = utf8(response.body);
  return text === null
    ? failure('shape', response.status, 'the body is not valid UTF-8')
    : { result: { ok: true, value: text }, outcome: 'ok' };
};

/**
 * Classifies one answer in R10's order: challenge, TradeError (an `error` object at any status, or a
 * bare 429), http, shape, the parsed answer. A TradeError is never an `Ok`.
 */
export const classify = <K extends SendKind>(
  kind: K,
  response: TransportResponse,
): Classified<K> => {
  const challenge = challengeDetail(response);
  if (challenge !== null) {
    return failure('challenge', response.status, challenge);
  }
  // Built per call: a module-level table would be shared mutable state.
  const classifiers: {
    readonly [Key in SendKind]: (r: TransportResponse) => Classified<Key>;
  } = {
    search: jsonOf('search'),
    fetch: jsonOf('fetch'),
    exchange: jsonOf('exchange'),
    leagues: jsonOf('leagues'),
    'trade-data': jsonOf('trade-data'),
    history: jsonOf('history'),
    account: classifyPage,
    stash: jsonOf('stash'),
    'character-list': verbatimOf('character-list'),
    'character-items': verbatimOf('character-items'),
    'character-passives': verbatimOf('character-passives'),
  };
  return classifiers[kind](response);
};

/**
 * S22 R6: PoE1's leagues list (`GET /api/leagues`) in R10's order, parsed by `PoeLeaguesAnswer`; every
 * other PoE1 answer is the trade2 shape and goes through `classify`.
 */
export const classifyPoe1Leagues = (
  response: TransportResponse,
): ClassifiedAs<PoeLeaguesAnswer> => {
  const challenge = challengeDetail(response);
  return challenge === null
    ? classifyJson({ schema: PoeLeaguesAnswerSchema, name: 'PoE1 leagues answer' }, response)
    : failure('challenge', response.status, challenge);
};
