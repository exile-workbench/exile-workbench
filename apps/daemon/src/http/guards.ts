// The request guards of S7 R5 and R6: Host 421, Origin 403, X-APT-Token 401, each run as an onRequest hook before the body is read.
import { createHash, timingSafeEqual } from 'node:crypto';
import { DaemonTokenSchema } from '@exile-workbench/contracts';
import { EXTENSION_ID } from '@exile-workbench/contracts/browser-ext';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

export type Guard = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<FastifyReply | undefined>;

export type GuardOptions = {
  readonly token: string;
  // The port clients must name in Host. null = not known yet (port 0 before the bind): every request is refused.
  readonly port: () => number | null;
  // S14 R6: the exact method and route url the Hub opens without a token (its documents, assets, /hub and /bus).
  readonly open: (method: string, routeUrl: string | undefined) => boolean;
};

const TOKEN_HEADER = 'x-apt-token';
// The route open without a token from M1 on (S1 R18).
const OPEN_ROUTE = { method: 'GET', url: '/status' } as const;

/**
 * S14 R6: the Hub's own origin on the bound port, in its two loopback spellings. Empty while the port is
 * unknown (port 0 before the bind). The overlay calls from main with no Origin, which passes as in M1.
 */
export const allowedOrigins = (port: number | null): readonly string[] =>
  port === null || port === 0
    ? []
    : [`http://127.0.0.1:${String(port)}`, `http://localhost:${String(port)}`];

/**
 * S32 R10: the Exile Workbench extension's own origin, exact (no slash, lower-case id), accepted with the Hub's origins once the
 * port is known. It stays out of allowedOrigins, whose answer is the Hub's two origins (S14 R6, guards.test.ts).
 */
const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}`;

const originAllowed = (sent: string, port: number | null): boolean =>
  allowedOrigins(port).includes(sent) || (port !== null && port !== 0 && sent === EXTENSION_ORIGIN);

export const UNAUTHORIZED = { ok: false, error: 'missing or wrong X-APT-Token' } as const;
export const MISDIRECTED = { ok: false, error: 'wrong Host header' } as const;
export const FORBIDDEN_ORIGIN = { ok: false, error: 'Origin not allowed' } as const;

/**
 * The guards' reply body, exactly the three above (S7 R5, S1:215, S34:42). It stays `{ok:false,error}`, not the ApiError:
 * the old PoB client reads `error` of a 401 and the agent contract fixtures carry this body.
 */
export const GuardRefusalSchema = z.strictObject({
  ok: z.literal(false),
  error: z.enum([UNAUTHORIZED.error, MISDIRECTED.error, FORBIDDEN_ORIGIN.error]),
});

/** The onRequest hook of a scope only local programs call: they send no Origin, a page always does, and even the Hub's is refused here. */
export const refuseEveryOrigin: Guard = async (request, reply) =>
  request.headers.origin === undefined ? undefined : reply.code(403).send(FORBIDDEN_ORIGIN);

/**
 * TS-MOD-24: the statuses the guards answer on any route, spread first into every route's `response`. A route that
 * answers one of them itself declares that status after the spread, as a union with GuardRefusalSchema: without its
 * own key a `4xx` range would take the guard's body and fail it into a 500.
 */
export const GUARD_REPLIES = {
  401: GuardRefusalSchema,
  403: GuardRefusalSchema,
  421: GuardRefusalSchema,
} as const;

export const assertToken = (token: string): void => {
  if (!DaemonTokenSchema.safeParse(token).success) {
    throw new Error('the daemon token must be 64 lower-case hex');
  }
};

// Host names are case-insensitive (RFC 9110). Anything but exactly `<loopback name>:<port>` is refused.
const hostAllowed = (host: unknown, port: number | null): boolean => {
  if (typeof host !== 'string' || port === null || port === 0) {
    return false;
  }
  const value = host.toLowerCase();
  return value === `127.0.0.1:${String(port)}` || value === `localhost:${String(port)}`;
};

const sha256 = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

// Both sides are hashed first, so the compare is constant-time and the length of the held token never leaks.
const tokenMatches = (sent: unknown, expected: Buffer): boolean =>
  typeof sent === 'string' && timingSafeEqual(sha256(sent), expected);

/** The guard's token compare, for the bus auth frame (S14 R12): sha256 of both sides, then timingSafeEqual. */
export const tokenEquals = (sent: unknown, token: string): boolean =>
  tokenMatches(sent, sha256(token));

const isOpenRoute = (request: FastifyRequest, open: GuardOptions['open']): boolean =>
  (request.method === OPEN_ROUTE.method && request.routeOptions.url === OPEN_ROUTE.url) ||
  open(request.method, request.routeOptions.url);

export const createGuards = (options: GuardOptions): readonly Guard[] => {
  assertToken(options.token);
  const expected = sha256(options.token);
  const host: Guard = async (request, reply) =>
    hostAllowed(request.headers.host, options.port())
      ? undefined
      : reply.code(421).send(MISDIRECTED);
  const origin: Guard = async (request, reply) => {
    const sent = request.headers.origin;
    return sent === undefined || originAllowed(sent, options.port())
      ? undefined
      : reply.code(403).send(FORBIDDEN_ORIGIN);
  };
  const token: Guard = async (request, reply) =>
    isOpenRoute(request, options.open) || tokenMatches(request.headers[TOKEN_HEADER], expected)
      ? undefined
      : reply.code(401).send(UNAUTHORIZED);
  return [host, origin, token];
};
