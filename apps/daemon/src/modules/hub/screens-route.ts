// GET /hub/screens (S14 HS1, R9): the run's registered screens from memory, in registration order, each with its module. Token required (the root guard).
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { ApiErrorSchema, HubScreensAnswerSchema } from '@exile-workbench/contracts';
import type { FastifyInstance } from 'fastify';
import { GUARD_REPLIES } from '../../http/guards.ts';
import type { RegisteredScreen } from '../../screens-registry.ts';

export const registerScreensRoute = (
  app: FastifyInstance,
  screens: () => readonly RegisteredScreen[],
): void => {
  app.withTypeProvider<ZodTypeProvider>().get(
    '/hub/screens',
    {
      schema: {
        response: { ...GUARD_REPLIES, 200: HubScreensAnswerSchema, 500: ApiErrorSchema },
      },
    },
    () => ({
      ok: true as const,
      screens: screens(),
    }),
  );
};
