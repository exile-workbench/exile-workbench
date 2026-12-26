// useZodProvider: the one zod type provider of the daemon's Fastify instances (ADR-0003). A route's zod schemas validate its input and filter its answer.
import { serializerCompiler, validatorCompiler } from '@fastify/type-provider-zod';
import type { FastifyInstance } from 'fastify';

/** Sets the zod validator and serializer on `app`, before any route is added. Returns the same instance. */
export const useZodProvider = <App extends FastifyInstance>(app: App): App => {
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  return app;
};
