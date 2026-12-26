// The transport to a build site (S43 R18, R22): one GET to a host of the site table, one redirect at most, no cookie, no token, no contact address, 5 MB and 30 s over the whole of it.
import type { Result } from '@exile-workbench/contracts';
import type {
  MonotonicClock,
  TradeTransport,
  TransportFailure,
  TransportIdentity,
  TransportResponse,
} from '../bank/types.ts';
import type { RedirectTarget } from '../build-sites/read-link.ts';
import { isRawHost } from '../build-sites/sites.ts';
import { sendTimed } from '../client/send-timed.ts';
import { answer, describe, failure, type HttpFn } from './shared.ts';

/** R18: the most bytes of an answer, counted after it is unpacked. */
export const BUILD_SITE_MAX_BODY_BYTES = 5_242_880;

/** R18: the answer, its body and a redirect together. */
export const BUILD_SITE_TIMEOUT_MS = 30_000;

export type BuildSiteTransportOptions = {
  readonly http: HttpFn;
  /** `ExileWorkbench/<version>` and nothing behind it: the contact of `userAgentOf` is the user's, for GGG alone. */
  readonly userAgent: string;
  readonly identity: TransportIdentity;
  readonly clock: Pick<MonotonicClock, 'setTimer'>;
  /** The raw host of the link's site: a host outside the table is never asked. */
  readonly host: string;
  /** Where a `Location` leads from the link that is read (`sameTarget`). */
  readonly follow: (location: string) => RedirectTarget;
};

type Outcome = Result<TransportResponse, TransportFailure>;

const PLAIN_USER_AGENT = /^ExileWorkbench\/[\w.+-]+$/u;
const REDIRECTS: readonly number[] = [301, 302, 303, 307, 308] as const;

// The address as it will be asked, or null: a text that a URL parser would repair into another one is not sent.
const addressOf = (host: string, path: string): string | null => {
  const address = `https://${host}${path}`;
  const isPlain = path.startsWith('/') && URL.parse(address)?.href === address;
  return isPlain && isRawHost(host) ? address : null;
};

const locationOf = ({ status, headers }: TransportFailure): string | null =>
  status !== null && REDIRECTS.includes(status) ? (headers?.['location'] ?? null) : null;

// A redirect that is not followed, with the headers its answer had.
const notFollowed = (error: TransportFailure, detail: string): Outcome => ({
  ok: false,
  error: { ...error, detail },
});

/**
 * The bare transport to one build site, for one link. Only the composition root builds it. Throws a plain `Error` when the User-Agent holds more than the name and the version.
 */
export const createBuildSiteTransport = (options: BuildSiteTransportOptions): TradeTransport => {
  if (!PLAIN_USER_AGENT.test(options.userAgent)) {
    throw new Error('a build site gets the name and the version alone as User-Agent (S43 R18)');
  }
  const { http, userAgent, clock, host, follow } = options;

  const get = async (path: string, signal: AbortSignal): Promise<Outcome> => {
    const address = addressOf(host, path);
    if (address === null) {
      return failure('shape', null, 'not an address of a build site, nothing sent');
    }
    try {
      const response = await http(address, {
        method: 'GET',
        headers: { Accept: 'text/plain, */*;q=0.5', 'User-Agent': userAgent },
        signal,
        redirect: 'manual',
      });
      return await answer(response, BUILD_SITE_MAX_BODY_BYTES);
    } catch (error) {
      return failure('network', null, describe(error));
    }
  };

  const send: TradeTransport['send'] = async (req, signal) => {
    if (req.method !== 'GET') {
      return failure('shape', null, 'a build site is only read, nothing sent');
    }
    const first = await get(req.path, signal);
    const location = first.ok ? null : locationOf(first.error);
    if (first.ok || location === null) {
      return first;
    }
    const target = follow(location);
    if (target.path === null) {
      return notFollowed(first.error, `it redirects to ${target.host}, which is not followed`);
    }
    const second = await get(target.path, signal);
    return second.ok || locationOf(second.error) === null
      ? second
      : notFollowed(second.error, 'it redirects a second time, which is not followed');
  };

  return {
    identity: options.identity,
    userAgent,
    send: async (req, signal) =>
      signal.aborted
        ? failure('aborted', null, 'aborted before send')
        : await sendTimed(
            { transport: { send }, clock, timeoutMs: BUILD_SITE_TIMEOUT_MS },
            req,
            signal,
          ),
  };
};
