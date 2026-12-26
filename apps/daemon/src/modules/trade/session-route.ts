// POST /trade/session (S3 R27, AC31): stores the POESESSID through the session store. The value is never
// logged or answered: a log line holds the route and the rule, a parse error is answered, never logged.
import { ApiErrorSchema } from '@exile-workbench/contracts';
import { isSessionIdForm, sessionIdOf } from '@exile-workbench/contracts/session-id';
import type { SessionStore } from '@exile-workbench/trade';
import {
  hasZodFastifySchemaValidationErrors,
  type ZodTypeProvider,
} from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';

const ROUTE = '/trade/session';
// A session value is far shorter: the cap bounds what a caller can make the daemon parse.
const BODY_LIMIT_BYTES = 1024;
// The store's own failures (the disk or DPAPI, not the caller) answer 500.
const isServerRule = (rule: string): boolean => rule === 'write' || rule === 'verify';

const BodySchema = z.strictObject({ poesessid: z.string() });
const SavedSchema = z.strictObject({ ok: z.literal(true) });
const RefusalSchema = z.strictObject({ ok: z.literal(false), rule: z.string() });
const FastifyErrorSchema = z.looseObject({ code: z.string() });

type SessionRouteLog = {
  readonly info: (fields: Readonly<Record<string, unknown>>) => void;
};

export type SessionRouteDeps = {
  readonly store: Pick<SessionStore, 'save'>;
  /** Absent = the server logger. */
  readonly log?: SessionRouteLog;
};

type Refusal = z.infer<typeof RefusalSchema>;

const refusal = (rule: string): Refusal => ({ ok: false, rule });

// Fastify's content-type parser errors (bad JSON, over bodyLimit, no body): the caller's body is wrong.
const isBodyError = (error: unknown): boolean => {
  if (hasZodFastifySchemaValidationErrors(error)) {
    return true;
  }
  const parsed = FastifyErrorSchema.safeParse(error);
  return parsed.success && parsed.data.code.startsWith('FST_ERR_CTP_');
};

const routes =
  (deps: SessionRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    const log: SessionRouteLog = deps.log ?? {
      info: (fields) => {
        scope.log.info(fields);
      },
    };
    // The parse error's message can quote the body: it is answered as rule body and dropped.
    scope.setErrorHandler((error, request, reply) => {
      if (!isBodyError(error)) {
        return apiErrorHandler(error, request, reply);
      }
      log.info({ route: ROUTE, rule: 'body' });
      return reply.code(400).send(refusal('body'));
    });
    // The pinned refusal rides a store failure, any other 500 is the ApiError.
    const answers = {
      ...GUARD_REPLIES,
      200: SavedSchema,
      400: z.union([RefusalSchema, ApiErrorSchema]),
      500: z.union([RefusalSchema, ApiErrorSchema]),
    } as const;
    scope.post(
      ROUTE,
      { bodyLimit: BODY_LIMIT_BYTES, schema: { body: BodySchema, response: answers } },
      async (request, reply) => {
        // Review W2: a pasted `POESESSID=` is taken off; a value not of the cookie's form is refused before the store.
        const value = sessionIdOf(request.body.poesessid);
        if (value !== '' && !value.includes(';') && !isSessionIdForm(value)) {
          log.info({ route: ROUTE, rule: 'format' });
          return reply.code(400).send(refusal('format'));
        }
        const saved = await deps.store.save(value);
        if (saved.ok) {
          log.info({ route: ROUTE, rule: null });
          return { ok: true } as const;
        }
        const { rule } = saved.error;
        log.info({ route: ROUTE, rule });
        return reply.code(isServerRule(rule) ? 500 : 400).send(refusal(rule));
      },
    );
    done();
  };

/** Registers POST /trade/session in its own scope. Await it before the server listens. */
export const registerSessionRoute = async (
  app: FastifyInstance,
  deps: SessionRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
