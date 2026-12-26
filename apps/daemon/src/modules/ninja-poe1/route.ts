// GET /ninja/poe1/dense?league= (S23 R30): the stored PoE1 pass's body byte for byte, behind the daemon's token; 404 with
// no stored pass, 400 for a league that is not the configured PoE1 one; it never sends a request (a read is an ask: the
// job's next due tick downloads, R25): registerDenseRoute.
import { ApiErrorSchema, LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler, RouteRefusal } from '../../http/api-error.ts';
import type { StoredDense } from '../../define-module.ts';

const OK = 200;
const BAD_REQUEST = 400;
const NOT_FOUND = 404;
const JSON_TYPE = 'application/json';

export type DenseRouteDeps = {
  /** `ctx.leagueOf('poe1')`. */
  readonly league: () => LeagueId | null;
  /** R25: the newest stored pass of a league, read as an ask: none or an old one marks it wanted for the job. */
  readonly asked: (league: LeagueId) => StoredDense | null;
};

// Built per registration: a module-level schema would be a module-level call.
const responses = () => ({
  ...GUARD_REPLIES,
  200: z.string(),
  400: ApiErrorSchema,
  404: ApiErrorSchema,
  500: ApiErrorSchema,
});

const routes =
  (deps: DenseRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.setErrorHandler(apiErrorHandler);
    scope.get(
      '/ninja/poe1/dense',
      {
        schema: { querystring: z.strictObject({ league: LeagueIdSchema }), response: responses() },
      },
      (request, reply) => {
        const { league } = request.query;
        const stored = league === deps.league() ? deps.asked(league) : undefined;
        if (stored === undefined) {
          apiErrorHandler({ statusCode: BAD_REQUEST }, request, reply);
        } else if (stored === null) {
          apiErrorHandler(
            new RouteRefusal({ statusCode: NOT_FOUND, details: { league } }),
            request,
            reply,
          );
        } else {
          // A string payload skips the response serializer: the body goes out as stored.
          reply.code(OK).type(JSON_TYPE).send(stored.body);
        }
      },
    );
    done();
  };

/** Registers the dense read in its own scope; createServer's token guard runs before it. */
export const registerDenseRoute = async (
  app: FastifyInstance,
  deps: DenseRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
