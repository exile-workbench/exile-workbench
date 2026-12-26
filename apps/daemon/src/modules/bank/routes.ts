// POST /bank/observe and POST /bank/grant (S2 R21): body cap, the 413 mapped to 400. GET /bank/identities (S27 R12).
import {
  BANK_ROUTE_BODY_CAP_BYTES,
  createFamilyTable,
  type FamilyTable,
} from '@exile-workbench/trade';
import type { CoreBank, TransportIdentity } from '@exile-workbench/trade';
import {
  BankGrantAnswerSchema,
  BankIdentitiesAnswerSchema,
  BankObserveAnswerSchema,
  ApiErrorSchema,
  BankRouteRefusalSchema,
  type BankIdentitiesAnswer,
  type BankRouteRefusal,
  type Result,
} from '@exile-workbench/contracts';
import {
  hasZodFastifySchemaValidationErrors,
  type ZodTypeProvider,
} from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback, FastifyReply } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';
import {
  grantAnswer,
  bodyTooLarge,
  observeAnswer,
  parseGrantBody,
  parseObserveBody,
} from './route-logic.ts';

export type BankRouteDeps = {
  readonly bank: Pick<CoreBank, 'observe' | 'acquire' | 'keepsBackgroundSearch'>;
  /** S48 R23: the bank's families, plugin ones included; absent = the built-in ones only. */
  readonly families?: Pick<FamilyTable, 'has'>;
  /** The default identity both routes act on (R21). */
  readonly identity: TransportIdentity;
};

// The job of a caller that hung up before its answer ends with it (R29).
const signalOf = (reply: FastifyReply): AbortSignal => {
  const controller = new AbortController();
  reply.raw.on('close', () => {
    if (!reply.raw.writableFinished) {
      controller.abort();
    }
  });
  return controller.signal;
};

const RESERVED_ORIGIN: BankRouteRefusal = { ok: false, error: 'reserved origin' } as const;
// S48 R23: a plugin family is a family only once a plugin declared it at start.
const UNKNOWN_FAMILY: BankRouteRefusal = { ok: false, error: 'unknown family' } as const;

// A body schema that runs the S1 body check: its refusal word rides the issue message to the error handler.
const bodyOf = <T>(parse: (raw: unknown) => Result<T, BankRouteRefusal>): z.ZodType<T> =>
  z.unknown().transform((raw, ctx) => {
    const parsed = parse(raw);
    if (parsed.ok) {
      return parsed.value;
    }
    ctx.addIssue({ code: 'custom', message: parsed.error.error });
    return z.NEVER;
  });

const bodySchemas = () => ({
  observe: bodyOf(parseObserveBody),
  grant: bodyOf(parseGrantBody),
});

// The 400 is the pinned refusal word or, for a body Fastify itself refuses (bad JSON), the ApiError.
const bodyResponses = {
  ...GUARD_REPLIES,
  400: z.union([BankRouteRefusalSchema, ApiErrorSchema]),
  500: ApiErrorSchema,
} as const;

// A body the schema refused answers the refusal word its check raised, a too-large one answers AC37's word.
const refusalOf = (error: unknown): BankRouteRefusal | null => {
  const tooLarge = bodyTooLarge(error);
  if (tooLarge !== null) {
    return tooLarge;
  }
  if (!hasZodFastifySchemaValidationErrors(error)) {
    return null;
  }
  const parsed = BankRouteRefusalSchema.safeParse({
    ok: false,
    error: error.validation[0]?.message,
  });
  return parsed.success ? parsed.data : null;
};

const routes =
  (deps: BankRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    const bodies = bodySchemas();
    const families = deps.families ?? createFamilyTable();
    // Scoped to this plugin: every other route keeps Fastify's 413.
    scope.setErrorHandler((error, request, reply) => {
      const refusal = refusalOf(error);
      return refusal === null
        ? apiErrorHandler(error, request, reply)
        : reply.code(400).send(refusal);
    });
    scope.post(
      '/bank/observe',
      {
        bodyLimit: BANK_ROUTE_BODY_CAP_BYTES,
        schema: {
          body: bodies.observe,
          response: { 200: BankObserveAnswerSchema, ...bodyResponses },
        },
      },
      (request, reply) => {
        const { origin, ...answer } = request.body;
        if (!families.has(answer.family)) {
          void reply.code(400);
          return UNKNOWN_FAMILY;
        }
        const result = deps.bank.observe(
          { identity: deps.identity.id, spender: 'outside', ...answer },
          { origin },
        );
        return observeAnswer(result);
      },
    );
    scope.post(
      '/bank/grant',
      {
        bodyLimit: BANK_ROUTE_BODY_CAP_BYTES,
        schema: {
          body: bodies.grant,
          response: { 200: BankGrantAnswerSchema, ...bodyResponses },
        },
      },
      async (request, reply) => {
        const req = { identity: deps.identity.id, ...request.body };
        if (!families.has(req.family)) {
          return reply.code(400).send(UNKNOWN_FAMILY);
        }
        // Review S2: the reserved background search is its owner's; an outside caller naming its origin is refused.
        if (deps.bank.keepsBackgroundSearch(req.identity, req.origin)) {
          return reply.code(400).send(RESERVED_ORIGIN);
        }
        return grantAnswer(await deps.bank.acquire(req, signalOf(reply)));
      },
    );
    done();
  };

/** Registers both bank routes in their own scope. Await it before the server listens. */
export const registerBankRoutes = async (
  app: FastifyInstance,
  deps: BankRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};

/** Registers GET /bank/identities (S27 R12): the token guard covers it as every route but /status. */
export const registerBankIdentitiesRoute = (
  app: FastifyInstance,
  deps: { readonly identities: () => BankIdentitiesAnswer },
): void => {
  app.withTypeProvider<ZodTypeProvider>().get(
    '/bank/identities',
    {
      schema: {
        response: { ...GUARD_REPLIES, 200: BankIdentitiesAnswerSchema, 500: ApiErrorSchema },
      },
    },
    deps.identities,
  );
};
