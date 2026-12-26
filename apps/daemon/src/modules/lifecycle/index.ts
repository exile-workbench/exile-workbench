// The lifecycle module (S7 R8): POST /shutdown, behind the token, answers { ok: true } at once and starts the daemon's stop path; POST /restart does the same and the daemon ends with the code the overlay's supervisor starts it again on (the Hub's restart).
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { ApiErrorSchema } from '@exile-workbench/contracts';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { defineModule } from '../../define-module.ts';

const AnswerSchema = z.strictObject({ ok: z.literal(true) });

export const lifecycleModule = defineModule({
  name: 'lifecycle',
  dependsOn: [],
  settings: z.strictObject({}),
  optional: false,
  register: async (ctx) => {
    // The route reads no body: it answers in its own onRequest, after the root guards and before
    // Fastify's body parsing, so an empty JSON or a form POST (PowerShell's default) still stops.
    const answer = { ok: true } as const;
    for (const [path, reason] of [
      ['/shutdown', 'shutdown'],
      ['/restart', 'restart'],
    ] as const) {
      ctx.routes.withTypeProvider<ZodTypeProvider>().post(path, {
        schema: { response: { ...GUARD_REPLIES, 200: AnswerSchema, 500: ApiErrorSchema } },
        onRequest: async (_request, reply) => {
          ctx.daemon.stop(reason);
          return reply.send(answer);
        },
        handler: () => answer,
      });
    }
    // S15a R1: the Run screen About, both games.
    ctx.hub.screen({
      id: 'about',
      section: 'run',
      title: 'About',
      games: ['poe1', 'poe2'],
      noData: {},
    });
    return Promise.resolve({});
  },
});
