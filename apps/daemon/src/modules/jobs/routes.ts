// The job routes (S10 R20, R21, R22): GET /jobs, GET /jobs/:name/runs, POST /jobs/:name/run and POST /jobs/:name/stop in one scope over the zod type provider.
import {
  ApiErrorSchema,
  JobRunAnswerSchema,
  JobRunBodySchema,
  JobRunsAnswerSchema,
  JobRunsQuerySchema,
  JobsAnswerSchema,
  JobStopAnswerSchema,
  type JobRunRow,
  type Result,
} from '@exile-workbench/contracts';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';
import {
  conflictFor,
  foundOrRefuse,
  jobViews,
  runRefusalReason,
  stopRefusalReason,
  type JobsRegistryView,
} from './route-logic.ts';

const ACCEPTED = 202;

export type JobRouteDeps = {
  readonly registry: JobsRegistryView;
  /** One page of a job's stored runs, newest first by id (R21): the routes' only store read. */
  readonly runsPage: (
    job: string,
    page: { readonly limit: number; readonly before?: number },
  ) => Result<readonly JobRunRow[], { readonly detail: string }>;
};

// Built per registration: a module-level schema would be a module-level call.
const schemas = () => {
  const refusal = ApiErrorSchema;
  return {
    noQuery: z.strictObject({}),
    params: z.strictObject({ name: z.string() }),
    // R22: the strict `{ force?: boolean }`, an absent body read as `{}`.
    runBody: JobRunBodySchema.optional(),
    // R22: stop takes no body, an absent one or `{}` only.
    stopBody: z.strictObject({}).optional(),
    refusals: { ...GUARD_REPLIES, 400: refusal, 404: refusal, 409: refusal, 500: refusal },
  };
};

const zodScope = (instance: FastifyInstance) => instance.withTypeProvider<ZodTypeProvider>();
type Scope = ReturnType<typeof zodScope>;
type Schemas = ReturnType<typeof schemas>;

/** R20, R21: the two reads, `/jobs` from memory and one job's stored runs page. */
const readRoutes = (scope: Scope, deps: JobRouteDeps, s: Schemas): void => {
  scope.get(
    '/jobs',
    { schema: { querystring: s.noQuery, response: { 200: JobsAnswerSchema, ...s.refusals } } },
    () => ({ ok: true, jobs: jobViews(deps.registry) }) as const,
  );
  scope.get(
    '/jobs/:name/runs',
    {
      schema: {
        params: s.params,
        querystring: JobRunsQuerySchema,
        response: { 200: JobRunsAnswerSchema, ...s.refusals },
      },
    },
    (request) => {
      const { name } = request.params;
      foundOrRefuse(deps.registry, name);
      const page = deps.runsPage(name, request.query);
      if (!page.ok) {
        // A store read failure is a 500: the error handler logs the cause as an Error (its detail names the row), the caller gets none of it.
        throw new Error('job runs read failed', { cause: new Error(page.error.detail) });
      }
      return { ok: true, runs: page.value } as const;
    },
  );
};

/** R22: run and stop, each answering 202 or the 409 with its reason. */
const writeRoutes = (scope: Scope, deps: JobRouteDeps, s: Schemas): void => {
  scope.post(
    '/jobs/:name/run',
    {
      schema: {
        params: s.params,
        querystring: s.noQuery,
        body: s.runBody,
        response: { [ACCEPTED]: JobRunAnswerSchema, ...s.refusals },
      },
    },
    (request, reply) => {
      const { name } = request.params;
      const found = foundOrRefuse(deps.registry, name);
      const reason = runRefusalReason(found.job.request({ force: request.body?.force ?? false }));
      if (reason !== null) {
        throw conflictFor({ job: name, reason });
      }
      void reply.code(ACCEPTED);
      return { ok: true, run: 'started' } as const;
    },
  );
  scope.post(
    '/jobs/:name/stop',
    {
      schema: {
        params: s.params,
        querystring: s.noQuery,
        body: s.stopBody,
        response: { [ACCEPTED]: JobStopAnswerSchema, ...s.refusals },
      },
    },
    (request, reply) => {
      const { name } = request.params;
      const reason = stopRefusalReason(foundOrRefuse(deps.registry, name).job);
      if (reason !== null) {
        throw conflictFor({ job: name, reason });
      }
      void reply.code(ACCEPTED);
      return { ok: true } as const;
    },
  );
};

const routes =
  (deps: JobRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = zodScope(instance);
    const s = schemas();
    // Every refusal, the schema's 400 included, is the one ApiError handler's (R21).
    scope.setErrorHandler(apiErrorHandler);
    readRoutes(scope, deps, s);
    writeRoutes(scope, deps, s);
    done();
  };

/** Registers the four job routes in their own scope (R20-R22). The token guard of createServer runs before each. */
export const registerJobRoutes = async (
  app: FastifyInstance,
  deps: JobRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
