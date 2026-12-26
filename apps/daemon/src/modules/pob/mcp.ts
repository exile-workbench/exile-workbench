// The MCP face of the pob module (S40 R24): the commands' tools over Streamable HTTP with no session, a fresh SDK server per request.
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createToolServer, type ToolServerDeps } from '@exile-workbench/pob/host';
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';

type McpDeps = Pick<ToolServerDeps, 'commands' | 'run' | 'version'> & {
  readonly logger: Pick<FastifyBaseLogger, 'warn'>;
};

/** Answers one request whole: the SDK writes to the raw response, so the reply is taken from Fastify. */
export type ServeMcp = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

// Nothing to close: the handler holds no session, and its own close would cut the answers of the daemon's stop.
export const createMcpFace = (deps: McpDeps): ServeMcp => {
  const onerror = (error: Error): void => {
    deps.logger.warn({ err: error }, 'pob.mcp-error');
  };
  const handler = createMcpHandler(
    () => createToolServer({ ...deps, name: 'exile-workbench-pob' }),
    {
      onerror,
      // An event stream sends a comment every 15 s, so a client does not give up on a command of minutes (D15).
      responseMode: 'sse',
      // Nothing changes to listen to, and an open stream would hold the daemon's stop for its whole drain.
      maxSubscriptions: 0,
    },
  );
  const node = toNodeHandler(handler, { onerror });
  return async (request, reply) => {
    reply.hijack();
    const { method, url, headers, raw, body } = request;
    const asked = {
      method,
      url,
      headers,
      [Symbol.asyncIterator]: () => raw[Symbol.asyncIterator](),
    };
    await node(asked, reply.raw, body);
  };
};
