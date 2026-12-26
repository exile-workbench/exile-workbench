// POST /vision/read (S39 R21): the game and the cursor in, a VisionAnswer out, for the overlay only: a request with any Origin (a page, the Hub, the extension) is refused before the body is read.
import { ApiErrorSchema } from '@exile-workbench/contracts';
import {
  VisionAnswerSchema,
  VisionRequestSchema,
  type VisionAnswer,
  type VisionRequest,
} from '@exile-workbench/contracts/vision';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { apiErrorHandler } from '../../http/api-error.ts';
import { GUARD_REPLIES, refuseEveryOrigin } from '../../http/guards.ts';
import { hangUpOf } from '../../http/hang-up.ts';

const MAX_BODY_BYTES = 1024;

/** One read: the signal aborts when the caller hung up. */
type ReadScreen = (request: VisionRequest, gone: AbortSignal) => Promise<VisionAnswer>;

const routes =
  (read: ReadScreen): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.setErrorHandler(apiErrorHandler);
    // The overlay calls from its main process, which sends no Origin (S14 R6).
    scope.addHook('onRequest', refuseEveryOrigin);
    scope.post(
      '/vision/read',
      {
        bodyLimit: MAX_BODY_BYTES,
        schema: {
          body: VisionRequestSchema,
          response: {
            ...GUARD_REPLIES,
            200: VisionAnswerSchema,
            400: ApiErrorSchema,
            413: ApiErrorSchema,
            415: ApiErrorSchema,
            500: ApiErrorSchema,
          },
        },
      },
      async (request, reply) => read(request.body, hangUpOf(request, reply)),
    );
    done();
  };

/** Registers the read in its own scope; createServer's token guard runs before it. */
export const registerVisionRoute = async (
  app: FastifyInstance,
  read: ReadScreen,
): Promise<void> => {
  await app.register(routes(read));
};
