// The daemon's one error handler (TS-MOD-24): every error reply is the contracts ApiError, built from the status and,
// for a RouteRefusal only, its details (S10 R21).
// The Error's own message and stack never reach the caller: they go to the log. A failure while building the body
// answers the fixed minimal 500.
import { ApiErrorSchema, type ApiError, type ApiErrorCode } from '@exile-workbench/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';

const MIN_CLIENT_ERROR = 400;
const MAX_CLIENT_ERROR = 499;
const INTERNAL = 500;

type Known = { readonly code: ApiErrorCode; readonly message: string };

const BAD_REQUEST = {
  code: 'bad_request',
  message: 'the request does not match the route schema',
} as const satisfies Known;

// Built per call: a module-level table would be shared mutable state.
const knownFor = (status: number): Known => {
  switch (status) {
    case 404:
      return { code: 'not_found', message: 'no such route' };
    case 409:
      return { code: 'conflict', message: 'the job cannot do that now' };
    case 413:
      return { code: 'payload_too_large', message: 'the request body is too large' };
    case 415:
      return { code: 'unsupported_media_type', message: 'the content type is not supported' };
    default:
      return BAD_REQUEST;
  }
};

// What a route refuses with: the status and the short facts the ApiError's `details` carries.
type RouteRefusalOptions = {
  readonly statusCode: 404 | 409;
  readonly details: Readonly<Record<string, string>>;
};

/**
 * A route's refusal (S10 R21): the one thrown value whose `details` reach the caller, still through ApiErrorSchema.
 * Its message is fixed per status, never a caller's text.
 */
export class RouteRefusal extends Error {
  readonly statusCode: 404 | 409;
  readonly details: Readonly<Record<string, string>>;

  constructor(options: RouteRefusalOptions) {
    super(`route refusal ${String(options.statusCode)}`);
    this.name = 'RouteRefusal';
    this.statusCode = options.statusCode;
    this.details = options.details;
  }
}

/** The fixed answer when no ApiError can be built. */
const MINIMAL_INTERNAL = {
  code: 'internal_error',
  message: 'the daemon failed to answer',
} as const satisfies ApiError;

const statusOf = (error: unknown): number => {
  const status: unknown =
    typeof error === 'object' && error !== null && 'statusCode' in error
      ? error.statusCode
      : undefined;
  return typeof status === 'number' && status >= MIN_CLIENT_ERROR && status <= MAX_CLIENT_ERROR
    ? status
    : INTERNAL;
};

/** The ApiError and the status to send for any thrown value. */
export const apiErrorFor = (
  error: unknown,
): { readonly status: number; readonly body: ApiError } => {
  const status = statusOf(error);
  if (status === INTERNAL) {
    return { status, body: MINIMAL_INTERNAL };
  }
  const known = knownFor(status);
  const body = ApiErrorSchema.safeParse(
    error instanceof RouteRefusal ? { ...known, details: error.details } : known,
  );
  return body.success ? { status, body: body.data } : { status: INTERNAL, body: MINIMAL_INTERNAL };
};

/** Fastify's error handler and the scoped handlers' fall-through: always an ApiError, never the raw Error. */
export const apiErrorHandler = (
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply => {
  const { status, body } = apiErrorFor(error);
  if (status === INTERNAL) {
    request.log.error({ err: error }, 'request failed');
  }
  // A string payload skips the response serializer: this handler is the last stop and cannot fail on a schema.
  return reply.code(status).type('application/json; charset=utf-8').send(JSON.stringify(body));
};

/** Fastify's not-found handler: the 404 ApiError. */
export const apiNotFoundHandler = (request: FastifyRequest, reply: FastifyReply): FastifyReply =>
  apiErrorHandler({ statusCode: 404 }, request, reply);
