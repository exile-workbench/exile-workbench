// A caller's hang-up as a signal (S6 R23, S39 R21): hangUpOf aborts once the client's socket closed before its answer was written.
import type { FastifyReply, FastifyRequest } from 'fastify';

/** Aborted at once when the socket closed before the handler ran. */
export const hangUpOf = (request: FastifyRequest, reply: FastifyReply): AbortSignal => {
  const controller = new AbortController();
  const hangUp = (): void => {
    if (!reply.raw.writableFinished) {
      controller.abort();
    }
  };
  if (request.socket.destroyed) {
    hangUp();
  } else {
    reply.raw.on('close', hangUp);
  }
  return controller.signal;
};
