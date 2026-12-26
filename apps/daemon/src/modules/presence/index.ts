// The presence module (S1 R21): POST /game/presence takes the overlay's strict GamePresenceReport, and its record is /status.game.
import { z } from 'zod';
import {
  ApiErrorSchema,
  GamePresenceAnswerSchema,
  GamePresenceRefusalSchema,
  GamePresenceReportSchema,
  type GamePresenceRefusal,
} from '@exile-workbench/contracts';
import {
  hasZodFastifySchemaValidationErrors,
  type ZodTypeProvider,
} from '@fastify/type-provider-zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';
import { defineModule } from '../../define-module.ts';
import { createPresenceRecord } from './presence-record.ts';

const BAD_REPORT = {
  ok: false,
  error: 'body is not a GamePresenceReport',
} as const satisfies GamePresenceRefusal;

export const presenceModule = defineModule({
  name: 'presence',
  dependsOn: [],
  settings: z.strictObject({}),
  optional: false,
  register: async (ctx) => {
    // The record lives for the life of this register (no module-level state).
    const record = createPresenceRecord({ clock: ctx.clock });
    await ctx.routes.register((instance, _options, done) => {
      const scope = instance.withTypeProvider<ZodTypeProvider>();
      // Scoped to this plugin: a body the schema refuses is answered as before, any other error keeps Fastify's own answer.
      scope.setErrorHandler((error, request, reply) =>
        hasZodFastifySchemaValidationErrors(error)
          ? reply.code(400).send(BAD_REPORT)
          : apiErrorHandler(error, request, reply),
      );
      scope.post(
        '/game/presence',
        {
          schema: {
            body: GamePresenceReportSchema,
            response: {
              ...GUARD_REPLIES,
              200: GamePresenceAnswerSchema,
              400: z.union([GamePresenceRefusalSchema, ApiErrorSchema]),
              500: ApiErrorSchema,
            },
          },
        },
        (request) => {
          // A late report the record drops still answers ok: the sender has nothing to retry.
          record.accept(request.body);
          return { ok: true } as const;
        },
      );
      done();
    });
    return Promise.resolve({ provides: { game: record.read } });
  },
});
