// The agent doors' own Fastify scope under /v1: a raw-text JSON parser, the 400 texts for
// Fastify's body errors, the door shape for a thrown handler and an unknown /v1 route. The token, Host and Origin
// checks are the root's onRequest guards (`http/guards.ts`), inherited here and run before any body is read.
import {
  ApiErrorSchema,
  AgentRefusalSchema,
  type AgentPriceRefusal,
  type Game,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import {
  AGENT_BODY_CAPS,
  AGENT_PREFIX,
  readAgentBody,
  readAgentQuery,
  toAgentAnswer,
  type AgentArchiveLine,
  type AgentBodyDoor,
  type AgentDoor,
  type AgentDoorOutcome,
  type AgentFailure,
  type HourCounter,
  type StrictRead,
} from '@exile-workbench/trade';
import { hasZodFastifySchemaValidationErrors } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { BaseContext, DaemonView, Peers } from '../../define-module.ts';
import { GUARD_REPLIES, GuardRefusalSchema } from '../../http/guards.ts';

export const AGENT_SCOPE = '/v1';

/** The module's parts every door route reads. */
export type AgentRouteParts = {
  /** The searches and fetches the doors sent this hour; the search and price doors call `add()`. */
  readonly searches: HourCounter;
  readonly fetches: HourCounter;
  readonly peers: Peers;
  /** The game's configured league (`ctx.leagueOf`), never the caller's; null when none is set. */
  readonly leagueOf: (game: Game) => LeagueId | null;
  /** The game's store (`ctx.storeFor`): agent_searches and the archive's writable check. */
  readonly storeFor: NonNullable<BaseContext['storeFor']>;
  /** The daemon clock (`ctx.clock`), the deadline's monotonic timer and the rows' wall time. */
  readonly clock: BaseContext['clock'];
  /** The session values GGG may echo, scrubbed from every text a door quotes. */
  readonly sessionSecrets: () => Promise<readonly string[]>;
  /** The door's one archive line per call, to its game's `agent/<door>` stream; a failure is counted only. */
  readonly archive: (line: AgentArchiveLine) => void;
  /** The game's GameData (`ctx.gameDataOf`), or why it did not load. */
  readonly gameDataOf: (game: Game) => Result<GameData, string>;
  readonly view: () => DaemonView;
  readonly logger: { readonly error: (fields: object, msg: string) => void };
  /** Aborted by the module's stop: a door's run ends with the daemon. */
  readonly signal: AbortSignal;
};

/** One registered door: the scope-relative url, its door name (the 400 prefix) and its body cap when it reads one. */
type DoorEntry = { readonly door: AgentDoor; readonly cap: number | null };

const FastifyErrorSchema = z.looseObject({ code: z.string() });

/** A peer module whose /status row is not `ready` (failed, off or never registered) is off. */
export const peerOff = (view: () => DaemonView, peer: string): boolean =>
  view().modules.find((row) => row.name === peer)?.state !== 'ready';

/** The door's refusal or error for every status a door may answer, and the guards' replies (TS-MOD-24). */
export const doorResponses = (
  answer: z.ZodType,
  refusal: z.ZodType = AgentRefusalSchema,
): Readonly<Record<200 | 400 | 401 | 403 | 404 | 421 | 429 | 500 | 502 | 503, z.ZodType>> => {
  const refusalOrError = z.union([refusal, ApiErrorSchema]);
  return {
    ...GUARD_REPLIES,
    200: answer,
    400: refusalOrError,
    // A door's own 403 (GGG refused the session) or the Origin guard's.
    403: z.union([refusal, ApiErrorSchema, GuardRefusalSchema]),
    404: refusalOrError,
    429: refusalOrError,
    500: refusalOrError,
    502: refusalOrError,
    503: refusalOrError,
  };
};

/** The route body of a door that reads one: the raw text, at most its cap (the parser's limit is the route's). */
const doorBody = (door: AgentBodyDoor): z.ZodString => z.string().max(AGENT_BODY_CAPS[door]);

/** Sends a door failure through the one mapper, Retry-After included. */
export const sendFailure = (
  reply: FastifyReply,
  failure: AgentFailure,
  spend?: Parameters<typeof toAgentAnswer>[1],
): FastifyReply => {
  const answer = toAgentAnswer(failure, spend);
  void reply.headers(answer.headers);
  return reply.code(answer.status).send(answer.body satisfies AgentPriceRefusal);
};

const isBodyError = (error: unknown): { readonly tooLarge: boolean } | null => {
  if (hasZodFastifySchemaValidationErrors(error)) {
    return { tooLarge: false };
  }
  const parsed = FastifyErrorSchema.safeParse(error);
  if (!parsed.success || !parsed.data.code.startsWith('FST_ERR_CTP_')) {
    return null;
  }
  return { tooLarge: parsed.data.code === 'FST_ERR_CTP_BODY_TOO_LARGE' };
};

/** The door entry's shape every entry has: deps, the strictly read request, the module's stop signal. */
type DoorRun<R, A> = (request: R, signal: AbortSignal) => Promise<AgentDoorOutcome<A>>;

type DoorSpec<R, A> = {
  /** The url under the scope (`/agent/trade/search`). */
  readonly url: string;
  readonly answer: z.ZodType;
  readonly refusal?: z.ZodType;
  /** The module whose row must be ready, null when the door has none. */
  readonly peer: string | null;
  readonly run: DoorRun<R, A>;
};

export type Scoped = {
  readonly scope: FastifyInstance;
  readonly doorOf: DoorOf;
  readonly parts: AgentRouteParts;
};

type DoorOf = (url: string, entry: DoorEntry) => string;

const answerOf = <A>(reply: FastifyReply, outcome: AgentDoorOutcome<A>): A | FastifyReply =>
  outcome.ok ? outcome.answer : sendFailure(reply, outcome.failure, outcome.spend);

/**
 * The call's one signal, the caller's hang-up (its socket closed before the answer was written) combined with
 * the module's stop. A door withdraws its queued grant on it; a send already granted runs on the stop alone.
 */
export const callSignal = (
  request: FastifyRequest,
  reply: FastifyReply,
  stop: AbortSignal,
): AbortSignal => {
  const gone = new AbortController();
  const hangUp = (): void => {
    if (!reply.raw.writableFinished) {
      gone.abort(new Error('the caller hung up'));
    }
  };
  if (request.socket.destroyed) {
    hangUp();
  } else {
    reply.raw.on('close', hangUp);
  }
  return AbortSignal.any([gone.signal, stop]);
};

/** What both kinds of door do with a call: the peer check, the strict read, the door's entry. */
const serveDoor = async <R, A>(
  { parts, spec }: { readonly parts: AgentRouteParts; readonly spec: DoorSpec<R, A> },
  { request, reply }: { readonly request: FastifyRequest; readonly reply: FastifyReply },
  readRequest: () => StrictRead<R>,
): Promise<A | FastifyReply> => {
  if (spec.peer !== null && peerOff(parts.view, spec.peer)) {
    return sendFailure(reply, {
      kind: 'not-served',
      path: `${AGENT_SCOPE}${spec.url}`,
      peer: spec.peer,
    });
  }
  const read = readRequest();
  return read.ok
    ? answerOf(reply, await spec.run(read.value, callSignal(request, reply, parts.signal)))
    : sendFailure(reply, read.failure);
};

/** A POST door: the peer check, the strict body (`readAgentBody`), then the door's entry. */
export const serveBodyDoor = <R, A>(
  { scope, doorOf, parts }: Scoped,
  spec: DoorSpec<R, A> & { readonly door: AgentBodyDoor; readonly schema: z.ZodType<R> },
): void => {
  const cap = AGENT_BODY_CAPS[spec.door];
  scope.post(
    doorOf(spec.url, { door: spec.door, cap }),
    {
      bodyLimit: cap,
      schema: { body: doorBody(spec.door), response: doorResponses(spec.answer, spec.refusal) },
    },
    async (request, reply) =>
      serveDoor({ parts, spec }, { request, reply }, () =>
        readAgentBody(z.string().parse(request.body), spec.schema, spec.door),
      ),
  );
};

/** A GET door: the peer check, the strict query from the raw url (`readAgentQuery`), then the door's entry. */
export const serveQueryDoor = <R, A>(
  { scope, doorOf, parts }: Scoped,
  spec: DoorSpec<R, A> & { readonly door: AgentDoor; readonly schema: z.ZodType<R> },
): void => {
  scope.get(
    doorOf(spec.url, { door: spec.door, cap: null }),
    { schema: { response: doorResponses(spec.answer, spec.refusal) } },
    async (request, reply) =>
      serveDoor({ parts, spec }, { request, reply }, () => {
        const query = request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : '';
        return readAgentQuery(query, spec.schema, spec.door);
      }),
  );
};

const NOT_FOUND = 'no such agent route';
const INTERNAL = 'internal error';

/**
 * The scope: every parser of the parent removed, one JSON parser that hands the raw text on (the door reads it
 * strictly), the texts for a body Fastify refused, the door shape for any other thrown error and for an unknown url.
 * Encapsulated: the daemon's other routes keep their parsers and their ApiError handler.
 */
export const registerAgentScope = async (
  app: FastifyInstance,
  parts: AgentRouteParts,
  routes: (scoped: Scoped) => void,
): Promise<void> => {
  const doors = new Map<string, DoorEntry>();
  const doorOf: DoorOf = (url, entry) => {
    doors.set(`${AGENT_SCOPE}${url}`, entry);
    return url;
  };
  await app.register(
    async (scope) => {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
        done(null, body);
      });
      scope.setErrorHandler((error, request: FastifyRequest, reply) => {
        const entry = doors.get(request.routeOptions.url ?? '');
        const body = isBodyError(error);
        if (entry !== undefined && body !== null) {
          const text =
            body.tooLarge && entry.cap !== null
              ? `request body larger than ${String(entry.cap)} bytes`
              : `${AGENT_PREFIX[entry.door]}the body must be a JSON object`;
          return sendFailure(reply, { kind: 'bad-request', text });
        }
        // Fields only: the error goes to the log, never its message or stack to the caller.
        parts.logger.error({ err: error, route: request.routeOptions.url }, 'agent door failed');
        return reply.code(500).send({ ok: false, error: INTERNAL });
      });
      scope.setNotFoundHandler(async (_request, reply) =>
        sendFailure(reply, { kind: 'not-found', text: NOT_FOUND }),
      );
      routes({ scope, doorOf, parts });
      return Promise.resolve();
    },
    { prefix: AGENT_SCOPE },
  );
};
