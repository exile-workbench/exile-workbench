// The own trade2 transport: the one file that names the GGG host and attaches the session cookie.
import { isPlainEmail, type Result } from '@exile-workbench/contracts';
import type { TradeTransport, TransportIdentity, TransportRequest } from '../bank/types.ts';
import {
  answer,
  describe,
  failure,
  userAgentOf,
  withSent,
  type HttpFn,
  type HttpInit,
} from './shared.ts';

// eslint-disable-next-line no-restricted-syntax -- the one file that knows GGG's host
export const TRADE_HOST = 'https://www.pathofexile.com';

/** The most body bytes a transport reads. */
export const MAX_BODY_BYTES = 33_554_432;

export type OwnTransportOptions = {
  readonly identity: TransportIdentity;
  /** `SessionSource`, declared by shape: the POESESSID or a refusal. */
  readonly session: () => Promise<Result<string, unknown>>;
  /** A plain e-mail, sent in the User-Agent. */
  readonly contact: string;
  readonly version: string;
  readonly http: HttpFn;
};

/** Read through a call: the signal may abort while the request is in flight, after the entry check. */
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

const initOf = (
  req: TransportRequest,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
): HttpInit =>
  req.method === 'POST'
    ? {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: req.body ?? '',
        signal,
        redirect: 'manual',
      }
    : { method: 'GET', headers, signal, redirect: 'manual' };

/**
 * The bare transport to the GGG host. Only the composition root builds it. Throws a plain `Error` when `contact` is not a plain e-mail.
 */
export const createOwnTransport = (options: OwnTransportOptions): TradeTransport => {
  if (!isPlainEmail(options.contact)) {
    throw new Error('trade contact is not a plain e-mail');
  }
  const userAgent = userAgentOf(options);
  return {
    identity: options.identity,
    userAgent,
    send: async (req, signal) => {
      if (signal.aborted) {
        return failure('aborted', null, 'aborted before send');
      }
      if (!req.path.startsWith('/') || new URL(req.path, TRADE_HOST).origin !== TRADE_HOST) {
        return failure('shape', null, 'path leaves the trade host');
      }
      const session = await options.session();
      if (!session.ok) {
        return failure('network', null, 'session missing, nothing sent');
      }
      const headers = {
        Accept: 'application/json',
        'User-Agent': userAgent,
        Cookie: `POESESSID=${session.value}`,
      };
      try {
        const response = await options.http(
          `${TRADE_HOST}${req.path}`,
          initOf(req, headers, signal),
        );
        const sent = withSent(await answer(response, MAX_BODY_BYTES), [session.value]);
        // A body the abort broke off is `aborted` with no status.
        return !sent.ok && sent.error.cause === 'network' && isAborted(signal)
          ? failure('aborted', null, sent.error.detail)
          : sent;
      } catch (error) {
        return failure(isAborted(signal) ? 'aborted' : 'network', null, describe(error));
      }
    },
  };
};
