// The poe.ninja transport (S8 R7, X28): one GET with the daemon's User-Agent, the body cap and the 30000 ms timeout.
import type { Result } from '@exile-workbench/contracts';
import type {
  MonotonicClock,
  TradeTransport,
  TransportFailure,
  TransportIdentity,
  TransportResponse,
} from '../bank/types.ts';
import { answer, describe, failure, type HttpFn } from './shared.ts';

const NINJA_HOST = 'https://poe.ninja';

/** S37 R2: GGG's CDN, the hourly currency-exchange digest's host (the transport's host option). */
export const CDN_HOST = 'https://web.poecdn.com';

/** R7: the most body bytes a poe.ninja answer may hold. */
export const NINJA_MAX_BODY_BYTES = 8_388_608;

/** R7: the whole download (answer and body) within this many ms, else a timeout. */
export const NINJA_TIMEOUT_MS = 30_000;

export type NinjaTransportOptions = {
  readonly http: HttpFn;
  /** The daemon's User-Agent (`userAgentOf`), the one the own transport sends. */
  readonly userAgent: string;
  readonly identity: TransportIdentity;
  readonly clock: MonotonicClock;
  /** S37 R2: the one host it sends to; absent = poe.ninja. The exchange digest's transport names GGG's CDN. */
  readonly host?: string;
};

type Outcome = Result<TransportResponse, TransportFailure>;

/**
 * The bare transport to poe.ninja. Only the composition root builds it. The timeout is one deadline over the answer and the whole body, never reset by a chunk.
 */
export const createNinjaTransport = (options: NinjaTransportOptions): TradeTransport => {
  const host = options.host ?? NINJA_HOST;
  return {
    identity: options.identity,
    send: async (req, signal) => {
      if (signal.aborted) {
        return failure('aborted', null, 'aborted before send');
      }
      if (
        req.method !== 'GET' ||
        !req.path.startsWith('/') ||
        new URL(req.path, host).origin !== host
      ) {
        return failure('shape', null, `not a GET on the ${host} host`);
      }
      const controller = new AbortController();
      const { promise: stopped, resolve: stop } = Promise.withResolvers<Outcome>();
      const onAbort = (): void => {
        stop(failure('aborted', null, 'aborted in flight'));
        controller.abort();
      };
      signal.addEventListener('abort', onAbort);
      const cancelTimer = options.clock.setTimer(NINJA_TIMEOUT_MS, () => {
        stop(failure('timeout', null, `no whole answer within ${String(NINJA_TIMEOUT_MS)} ms`));
        controller.abort();
      });
      const download = async (): Promise<Outcome> => {
        try {
          const response = await options.http(`${host}${req.path}`, {
            method: 'GET',
            headers: { Accept: 'application/json', 'User-Agent': options.userAgent },
            signal: controller.signal,
            redirect: 'manual',
          });
          return await answer(response, NINJA_MAX_BODY_BYTES);
        } catch (error) {
          return failure(controller.signal.aborted ? 'aborted' : 'network', null, describe(error));
        }
      };
      try {
        return await Promise.race([stopped, download()]);
      } finally {
        cancelTimer();
        signal.removeEventListener('abort', onAbort);
      }
    },
  };
};

/** Response headers a poe.ninja archive line keeps (S8, S23 R25): never `set-cookie`. */
const KEPT_HEADERS: readonly string[] = [
  'content-type',
  'date',
  'retry-after',
  'cf-mitigated',
] as const;

/** The kept headers of a poe.ninja answer, names lower-cased, for its archive line. */
export const keptNinjaHeaders = (
  headers: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(headers)
      .map(([name, value]) => [name.toLowerCase(), value] as const)
      .filter(([name]) => KEPT_HEADERS.includes(name)),
  );
