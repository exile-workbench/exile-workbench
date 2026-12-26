// S35 R3, R5 (D-S35-5), S46 D-S46-1: the bare transport to GGG's OAuth API for PoE2 characters with PoB2's borrowed login, and
// PoB2's pass renewal. The only file that builds those requests; the token lives in one call's closure and is never logged.
import type { TradeTransport, TransportIdentity, TransportRequest } from '../bank/types.ts';
import {
  isOAuthTokenRequest,
  isPoe2CharacterPath,
  OAUTH_TOKEN_PATH,
  type OAuthCall,
} from './oauth-requests.ts';
import { MAX_BODY_BYTES, TRADE_HOST } from './own.ts';
import { answer, describe, failure, withSent, type HttpFn, type HttpInit } from './shared.ts';

/** GGG's OAuth resource host (`old: TradeEgressOAuth.cs:21`): the trade host's own domain, so the one literal stays in own.ts. */
export const OAUTH_HOST: string = `https://api.${new URL(TRADE_HOST).hostname.replace(/^www\./u, '')}`;

/** R3: GGG's OAuth rule, the client's own name (PoB's, whose login this is) and the own identity's contact. */
const oauthUserAgentOf = (o: { readonly version: string; readonly contact: string }): string =>
  `OAuth pob/${o.version} (contact: ${o.contact})`;

export type OAuthTransportOptions = {
  readonly identity: TransportIdentity;
  /** The own identity's contact (S3 R3), already checked by the own transport's builder. */
  readonly contact: string;
  readonly http: HttpFn;
};

/** Read through a call: the signal may abort while the request is in flight. */
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

// Review C1: a GET on the character routes only (`isPoe2CharacterPath`), on the OAuth host.
const onCharacterRoutes = (req: TransportRequest): boolean =>
  req.method === 'GET' &&
  isPoe2CharacterPath(req.path) &&
  new URL(req.path, OAUTH_HOST).origin === OAUTH_HOST;

type Built = { readonly url: string; readonly init: Omit<HttpInit, 'signal' | 'redirect'> };

/**
 * The one call's request: a character GET carries the bearer; the renewal carries the call's token as PoB2's refresh token
 * in its form and no bearer. The transport builds the form itself, so no caller can send another one.
 */
const builtOf = (req: TransportRequest, call: OAuthCall, userAgent: string): Built | null => {
  if (onCharacterRoutes(req)) {
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${call.token}`,
      'User-Agent': userAgent,
    };
    return { url: `${OAUTH_HOST}${req.path}`, init: { method: 'GET', headers } };
  }
  if (!isOAuthTokenRequest(req)) {
    return null;
  }
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
    'User-Agent': userAgent,
  };
  const form = new URLSearchParams({
    client_id: 'pob',
    grant_type: 'refresh_token',
    refresh_token: call.token,
  });
  return {
    url: `${TRADE_HOST}${OAUTH_TOKEN_PATH}`,
    init: { method: 'POST', headers, body: form.toString() },
  };
};

/**
 * The bare transport factory: each call gets a transport whose closure holds that call's token. Only the
 * composition root builds it.
 */
export const createOAuthTransport =
  (options: OAuthTransportOptions): ((call: OAuthCall) => TradeTransport) =>
  (call) => {
    const userAgent = oauthUserAgentOf({ version: call.version, contact: options.contact });
    return {
      identity: options.identity,
      userAgent,
      send: async (req, signal) => {
        if (signal.aborted) {
          return failure('aborted', null, 'aborted before send');
        }
        const built = builtOf(req, call, userAgent);
        if (built === null) {
          return failure('shape', null, 'path leaves the OAuth character routes');
        }
        try {
          const response = await options.http(built.url, {
            ...built.init,
            signal,
            redirect: 'manual',
          });
          const sent = withSent(await answer(response, MAX_BODY_BYTES), [call.token]);
          return !sent.ok && sent.error.cause === 'network' && isAborted(signal)
            ? failure('aborted', null, sent.error.detail)
            : sent;
        } catch (error) {
          // `describe` keeps the error's name and code only: a header error may echo the bearer.
          return failure(isAborted(signal) ? 'aborted' : 'network', null, describe(error));
        }
      },
    };
  };
