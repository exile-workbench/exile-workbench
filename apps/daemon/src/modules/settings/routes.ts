// GET /settings and PUT /settings/:section (S16 R3 to R6): the published sections from memory, one section written through S5's one writer, then `settings.changed` on the bus. Token required (the root guard).
import {
  ApiErrorSchema,
  SettingsAnswerSchema,
  SettingsPutAnswerSchema,
  type ApiError,
  type JsonObject,
  type Result,
  type SettingsAnswer,
  type SettingsPutAnswer,
} from '@exile-workbench/contracts';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyBaseLogger, FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import type { SettingsFile } from '../../define-module.ts';
import { TradePutSchema } from '../../start/trade.ts';
import type { SectionSchema } from './sections.ts';

export type SettingsRouteDeps = {
  readonly file: SettingsFile;
  /** The sections GET lists, built once at register (`sectionsOf`). */
  readonly sections: readonly SectionSchema[];
  /** `ctx.bus.publish` (S14 HS4). */
  readonly publish: (kind: string, data: JsonObject) => void;
};

/** R4: the PUT body cap in bytes. */
const MAX_BODY_BYTES = 65_536;
/** R5: the one section the daemon reads per call (the price module's `trade`), so it applies with no restart. */
const LIVE_SECTION = 'price';
const JSON_TYPE = 'application/json';

type Refusal = { readonly status: 400 | 404 | 500; readonly body: ApiError };

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const mediaTypeOf = (header: string | undefined): string =>
  (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';

const restartNeeded = (section: string): boolean => section !== LIVE_SECTION;

const badRequest = (path: string, issue: string): Refusal => ({
  status: 400,
  body: {
    code: 'bad_request',
    message: 'the body does not match the settings section',
    details: { path, issue },
  },
});

/** R3: every listed section with its published value, `{}` when the file has none. */
const answerOf = (deps: SettingsRouteDeps): SettingsAnswer => {
  const doc = deps.file.read();
  return {
    ok: true,
    sections: deps.sections.map(({ name, schema }) => ({
      name,
      schema,
      value: Object.hasOwn(doc, name) ? doc[name] : {},
      restartNeeded: restartNeeded(name),
    })),
  };
};

/** R4: why a PUT is refused before the write, or null. */
const refusalOf = (file: SettingsFile, section: string, body: unknown): Refusal | null => {
  // A Map lookup: `__proto__` and `constructor` are names like any other, unknown here.
  const schema = file.schemas.get(section);
  if (schema === undefined) {
    return {
      status: 404,
      body: { code: 'not_found', message: 'no such settings section', details: { section } },
    };
  }
  if (!isObject(body)) {
    return badRequest('', 'the body must be a JSON object');
  }
  const issue =
    schema.safeParse(body).error?.issues[0] ??
    (section === 'trade' ? TradePutSchema.safeParse(body).error?.issues[0] : undefined);
  if (issue === undefined) {
    return null;
  }
  return badRequest(issue.path.map(String).join('.'), issue.message);
};

/** R4 to R6: the body as sent to S5's writer (a default is never frozen into the file), then the bus fact. */
const putSection = async (
  deps: SettingsRouteDeps,
  put: { readonly section: string; readonly body: unknown; readonly log: FastifyBaseLogger },
): Promise<Result<SettingsPutAnswer, Refusal>> => {
  const refused = refusalOf(deps.file, put.section, put.body);
  if (refused !== null) {
    return { ok: false, error: refused };
  }
  const written = await deps.file.update(put.section, put.body);
  if (!written.ok) {
    put.log.warn({ section: put.section, code: written.error.code }, 'settings.write-refused');
    return {
      ok: false,
      error: {
        status: 500,
        body: {
          code: 'internal_error',
          message: 'the settings file was not written',
          details: { code: written.error.code },
        },
      },
    };
  }
  // CR6: written first, published second.
  deps.publish('settings.changed', { section: put.section });
  return { ok: true, value: { ok: true, restartNeeded: restartNeeded(put.section) } };
};

const routes =
  (deps: SettingsRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.get(
      '/settings',
      {
        schema: { response: { ...GUARD_REPLIES, 200: SettingsAnswerSchema, 500: ApiErrorSchema } },
      },
      () => answerOf(deps),
    );
    scope.put(
      '/settings/:section',
      {
        bodyLimit: MAX_BODY_BYTES,
        schema: {
          params: z.strictObject({ section: z.string() }),
          body: z.unknown(),
          response: {
            ...GUARD_REPLIES,
            200: SettingsPutAnswerSchema,
            400: ApiErrorSchema,
            404: ApiErrorSchema,
            413: ApiErrorSchema,
            415: ApiErrorSchema,
            500: ApiErrorSchema,
          },
        },
        // Fastify parses text/plain too: anything but JSON is refused before the handler.
        preValidation: async (request, reply) =>
          mediaTypeOf(request.headers['content-type']) === JSON_TYPE
            ? undefined
            : reply.code(415).send({
                code: 'unsupported_media_type',
                message: 'the content type is not supported',
              }),
      },
      async (request, reply) => {
        const put = await putSection(deps, {
          section: request.params.section,
          body: request.body,
          log: request.log,
        });
        return put.ok ? put.value : reply.code(put.error.status).send(put.error.body);
      },
    );
    done();
  };

/** Registers the two settings routes in their own scope. Await it before the server listens. */
export const registerSettingsRoutes = async (
  app: FastifyInstance,
  deps: SettingsRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
