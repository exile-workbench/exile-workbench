// The Hub's logs routes (S15a R12, R13, R17): GET /hub/data/logs/days and GET /hub/data/logs/lines over the daemon's day files, in one scope over the zod type provider.
import {
  ApiErrorSchema,
  LogDaysAnswerSchema,
  LogsAnswerSchema,
  LogsQuerySchema,
  type LogsAnswer,
  type LogsQuery,
} from '@exile-workbench/contracts';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { join } from 'node:path';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import type { FsAdapter } from '../../adapters/fs.ts';
import { apiErrorHandler, RouteRefusal } from '../../http/api-error.ts';
import { logDaysOf, logFileName, readLogTail, type TailPort } from '../../log/tail.ts';

/** What the routes read: the logs folder's names and one day file's byte port. */
export type LogFiles = {
  readonly names: () => Promise<readonly string[]>;
  readonly port: (day: string) => TailPort;
};

/** The day files of `<dataDir>/logs` through the fs adapter. The routes ask a port only for a day `logDaysOf` listed. */
export const logFilesOf = (
  fs: Pick<FsAdapter, 'listNames' | 'fileSize' | 'readRange'>,
  dataDir: string,
): LogFiles => {
  const folder = join(dataDir, 'logs');
  return {
    names: async () => fs.listNames(folder),
    port: (day) => {
      const file = join(folder, logFileName(day));
      return {
        size: async () => fs.fileSize(file),
        read: async (start, length) => fs.readRange(file, start, length),
      };
    },
  };
};

const noDay = (): LogsAnswer => ({
  ok: true,
  day: null,
  lines: [],
  scannedBytes: 0,
  truncated: false,
  unreadable: 0,
});

// The asked day, else the newest: a day with no file is the 404 naming it.
const dayToRead = (days: readonly string[], asked: string | undefined): string | null => {
  const day = asked ?? days[0] ?? null;
  if (day !== null && !days.includes(day)) {
    throw new RouteRefusal({ statusCode: 404, details: { day } });
  }
  return day;
};

const linesOf = async (files: LogFiles, query: LogsQuery): Promise<LogsAnswer> => {
  const day = dayToRead(logDaysOf(await files.names()), query.day);
  if (day === null) {
    return noDay();
  }
  const tail = await readLogTail(files.port(day), query);
  return { ok: true, day, ...tail };
};

// TS-MOD-25: one day file a day, so the cap is ten years of days; the default is the cap, so a caller that names no limit
// gets every day it got before.
const LOG_DAYS_MAX = 3650;
const LogDaysQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(LOG_DAYS_MAX).default(LOG_DAYS_MAX),
});

const zodScope = (instance: FastifyInstance) => instance.withTypeProvider<ZodTypeProvider>();

const routes =
  (files: LogFiles): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = zodScope(instance);
    const refusals = {
      ...GUARD_REPLIES,
      400: ApiErrorSchema,
      404: ApiErrorSchema,
      500: ApiErrorSchema,
    };
    // Every refusal, the schema's 400 included, is the one ApiError handler's.
    scope.setErrorHandler(apiErrorHandler);
    scope.get(
      '/hub/data/logs/days',
      {
        schema: {
          querystring: LogDaysQuerySchema,
          response: { 200: LogDaysAnswerSchema, ...refusals },
        },
      },
      async (request) =>
        ({
          ok: true,
          days: logDaysOf(await files.names()).slice(0, request.query.limit),
        }) as const,
    );
    scope.get(
      '/hub/data/logs/lines',
      {
        schema: { querystring: LogsQuerySchema, response: { 200: LogsAnswerSchema, ...refusals } },
      },
      async (request) => linesOf(files, request.query),
    );
    done();
  };

/** Registers the two logs routes in their own scope. The token guard of createServer runs before each. */
export const registerHubLogsRoutes = async (
  app: FastifyInstance,
  deps: { readonly files: LogFiles },
): Promise<void> => {
  await app.register(routes(deps.files));
};
