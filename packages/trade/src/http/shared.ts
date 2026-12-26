// HTTP pieces the trade transports share (S3 R2, R19): the fetch-shaped function they take, its global binding, a bounded body read and the answer classification.
import type { Result } from '@exile-workbench/contracts';
import type { TransportFailure, TransportResponse } from '../bank/types.ts';
import { scrubBytes } from '../session/scrub.ts';

/** What a transport hands to `fetch`. Every field but `signal` and `redirect` is optional. */
export type HttpInit = {
  readonly method?: 'GET' | 'POST';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal: AbortSignal;
  readonly redirect: 'manual';
};

export type HttpFn = (url: string, init: HttpInit) => Promise<Response>;

export type BoundedRead =
  | { readonly kind: 'ok'; readonly bytes: Uint8Array }
  | { readonly kind: 'too-large'; readonly bytesRead: number };

/** R2: the User-Agent of every trade request (an empty one answers 403). The transport and the client record share it. */
export const userAgentOf = (o: { readonly version: string; readonly contact: string }): string =>
  `ExileWorkbench/${o.version} (contact: ${o.contact})`;

/** The global `fetch`, allowed only in this folder (S3 R24). */
export const createGlobalHttp = (): HttpFn => async (url, init) => await fetch(url, init);

const concat = (chunks: readonly Uint8Array[], total: number): Uint8Array => {
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

/**
 * Reads `stream` to its end, at most `limit` bytes. Past the limit it cancels the stream and answers
 * `too-large` with the bytes read before the stop. A stream error (an abort included) rejects.
 */
export const readBounded = async (
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<BoundedRead> => {
  if (stream === null) {
    return { kind: 'ok', bytes: new Uint8Array(0) };
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        return { kind: 'ok', bytes: concat(chunks, total) };
      }
      total += next.value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return { kind: 'too-large', bytesRead: total };
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
};

const transportError = (
  cause: TransportFailure['cause'],
  status: number | null,
  detail: string,
): TransportFailure => ({ kind: 'transport', cause, status, detail, retryAfterMs: null });

export const failure = (
  cause: TransportFailure['cause'],
  status: number | null,
  detail: string,
): Result<never, TransportFailure> => ({ ok: false, error: transportError(cause, status, detail) });

/**
 * ADR-0009: an answer of a request that carried `secrets`: its body with every echo of them replaced (nothing
 * downstream sees one: classify, record, door line) and the list, non-enumerable, for the record's path and body.
 */
export const withSent = (
  sent: Result<TransportResponse, TransportFailure>,
  secrets: readonly string[],
): Result<TransportResponse, TransportFailure> => {
  if (!sent.ok) {
    return sent;
  }
  const value = { ...sent.value, body: scrubBytes(sent.value.body, secrets) };
  Object.defineProperty(value, 'sentSecrets', { value: secrets, enumerable: false });
  return { ok: true, value };
};

/** The error's name and code only: a header error may echo the cookie value. */
export const describe = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) {
    return 'unknown';
  }
  const name: unknown = Reflect.get(error, 'name');
  const code: unknown = Reflect.get(error, 'code');
  const label = typeof name === 'string' ? name : 'unknown';
  return typeof code === 'string' ? `${label} ${code}` : label;
};

const headersOf = (headers: Headers): Readonly<Record<string, string>> => {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    out[name] = value;
  });
  return out;
};

const isRedirect = (response: Response): boolean =>
  response.type === 'opaqueredirect' ||
  response.status < 200 ||
  (response.status >= 300 && response.status < 400);

/**
 * R2: a 3xx (or an opaque redirect) is an `http` failure. R19: a body past `maxBytes` is `too-large`
 * with the bytes read. A body that breaks off is `network` with the status and headers it got. Any other status is the caller's to classify.
 */
export const answer = async (
  response: Response,
  maxBytes: number,
): Promise<Result<TransportResponse, TransportFailure>> => {
  const status = response.status === 0 ? null : response.status;
  const headers = headersOf(response.headers);
  if (isRedirect(response)) {
    await response.body?.cancel();
    const redirect = transportError('http', status, `redirect status=${String(status)}`);
    return { ok: false, error: { ...redirect, headers } };
  }
  const read = await readBounded(response.body, maxBytes).catch(
    (error: unknown) => ({ kind: 'lost', detail: describe(error) }) as const,
  );
  if (read.kind === 'lost') {
    return { ok: false, error: { ...transportError('network', status, read.detail), headers } };
  }
  if (read.kind === 'too-large') {
    const tooLarge = transportError(
      'too-large',
      status,
      `bytes=${String(read.bytesRead)} limit=${String(maxBytes)}`,
    );
    return { ok: false, error: { ...tooLarge, headers, bytesRead: read.bytesRead } };
  }
  return { ok: true, value: { status: response.status, headers, body: read.bytes } };
};
