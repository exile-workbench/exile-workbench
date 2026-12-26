// The archive record of one request handed to the transport (S3 R19, R20): pure, ids and clock values come in.
import type { Game, LeagueId, Priority, QueryId } from '@exile-workbench/contracts';
import type { TransportIdentityId, TransportRequest } from '../bank/types.ts';
import { scrub } from '../session/scrub.ts';
import type { RecordOutcome, SendKind } from './types.ts';

/** Request header names as sent (R2), lower-cased: never the cookie. */
export type TradeRecordRequestHeaders = Readonly<Record<'accept' | 'user-agent', string>> &
  Readonly<Partial<Record<'content-type', string>>>;

/**
 * S3 `data`: the record S5's `AppendTradeRecord` takes. Declared here because `packages/trade` may not
 * import `@exile-workbench/store`; the daemon adapter hands it to S5's `TradeArchiveRecord` and the
 * compiler checks the fit there.
 */
export type TradeArchiveRecord = {
  readonly v: 1;
  readonly id: string;
  readonly ts: number;
  readonly durationMs: number;
  readonly game: Game;
  readonly kind: SendKind;
  readonly identity: TransportIdentityId;
  readonly priority: Priority;
  readonly origin: string;
  readonly league: LeagueId | null;
  readonly queryId: QueryId | null;
  readonly parentId: string | null;
  readonly chunk: { readonly index: number; readonly of: number } | null;
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly requestHeaders: TradeRecordRequestHeaders;
  readonly requestBody: string | null;
  readonly status: number | null;
  readonly responseHeaders: Readonly<Record<string, string>>;
  readonly body: string | null;
  readonly bodyBase64: string | null;
  readonly bodyBytes: number;
  readonly outcome: RecordOutcome;
};

/** What came back: the whole body, or no body (none read, or the read stopped on `too-large`). */
export type RecordAnswer =
  | {
      readonly read: 'body';
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: Uint8Array;
    }
  | {
      readonly read: 'none';
      readonly status: number | null;
      readonly headers: Readonly<Record<string, string>>;
      readonly bytesRead: number;
    };

export type RecordInput = {
  /** S25 R12: the call's game; absent = `poe2`, as every M2 caller builds it (S22 sets it per client). */
  readonly game?: Game;
  readonly id: string;
  readonly ts: number;
  readonly durationMs: number;
  readonly kind: SendKind;
  readonly identity: TransportIdentityId;
  readonly priority: Priority;
  readonly origin: string;
  readonly league: LeagueId | null;
  readonly queryId: QueryId | null;
  readonly parentId: string | null;
  readonly chunk: { readonly index: number; readonly of: number } | null;
  readonly request: TransportRequest;
  readonly requestHeaders: TradeRecordRequestHeaders;
  readonly answer: RecordAnswer;
  readonly outcome: RecordOutcome;
};

const ALLOWED_RESPONSE_HEADERS: readonly string[] = [
  'content-type',
  'date',
  'retry-after',
  'cf-mitigated',
] as const;
const RATE_LIMIT_PREFIX = 'x-rate-limit-';

const isAllowedResponseHeader = (name: string): boolean =>
  ALLOWED_RESPONSE_HEADERS.includes(name) || name.startsWith(RATE_LIMIT_PREFIX);

/** Allow-listed response headers only, names lower-cased. */
const pickResponseHeaders = (
  headers: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> => {
  const picked: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (isAllowedResponseHeader(lower)) {
      picked[lower] = value;
    }
  }
  return picked;
};

/** Copies the named request headers only, so an extra field (a cookie) never rides along. */
const pickRequestHeaders = (headers: TradeRecordRequestHeaders): TradeRecordRequestHeaders => {
  const contentType = headers['content-type'];
  return contentType === undefined
    ? { accept: headers.accept, 'user-agent': headers['user-agent'] }
    : { accept: headers.accept, 'user-agent': headers['user-agent'], 'content-type': contentType };
};

/** The exact UTF-8 text (a BOM kept), or `null` when the bytes are not valid UTF-8. */
export const exactUtf8 = (bytes: Uint8Array): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) {
      return null;
    }
    throw error;
  }
};

type RecordBody = Pick<TradeArchiveRecord, 'body' | 'bodyBase64' | 'bodyBytes'>;

const recordBody = (answer: RecordAnswer): RecordBody => {
  if (answer.read === 'none') {
    return { body: null, bodyBase64: null, bodyBytes: answer.bytesRead };
  }
  const text = exactUtf8(answer.body);
  return text === null
    ? {
        body: null,
        bodyBase64: Buffer.from(answer.body).toString('base64'),
        bodyBytes: answer.body.byteLength,
      }
    : { body: text, bodyBase64: null, bodyBytes: answer.body.byteLength };
};

/**
 * ADR-0009: the record with every echo of the secrets its transport sent replaced in the URL and the request body
 * (the answer's bytes came scrubbed: `withSent`). A record holding none is unchanged byte for byte.
 */
export const withoutSecrets = (
  record: TradeArchiveRecord,
  secrets: readonly string[],
): TradeArchiveRecord => ({
  ...record,
  url: scrub(record.url, secrets),
  requestBody: record.requestBody === null ? null : scrub(record.requestBody, secrets),
});

/** One record per request handed to the transport (R20): no cookie, no `set-cookie`, no session value. */
export const buildRecord = (input: RecordInput): TradeArchiveRecord => ({
  v: 1,
  id: input.id,
  ts: input.ts,
  durationMs: input.durationMs,
  game: input.game ?? 'poe2',
  kind: input.kind,
  identity: input.identity,
  priority: input.priority,
  origin: input.origin,
  league: input.league,
  queryId: input.queryId,
  parentId: input.parentId,
  chunk: input.chunk === null ? null : { index: input.chunk.index, of: input.chunk.of },
  method: input.request.method,
  url: input.request.path,
  requestHeaders: pickRequestHeaders(input.requestHeaders),
  requestBody: input.request.body,
  status: input.answer.status,
  responseHeaders: pickResponseHeaders(input.answer.headers),
  ...recordBody(input.answer),
  outcome: input.outcome,
});
