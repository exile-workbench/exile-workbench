// The MCP face of the pob module (S40 R24): one tool per command of the list, over Streamable HTTP with no session, a fresh SDK server per request.
import { toNodeHandler } from '@modelcontextprotocol/node';
import {
  createMcpHandler,
  McpServer,
  type CallToolResult,
  type StandardSchemaWithJSON,
} from '@modelcontextprotocol/server';
import type { PobCommand } from '@exile-workbench/contracts/pob';
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Ran, RunPob } from './runner.ts';

type McpDeps = {
  /** S48 R24: read per server, so a plugin's command added at start is listed. */
  readonly commands: () => readonly PobCommand[];
  readonly run: RunPob;
  readonly version: string;
  readonly logger: Pick<FastifyBaseLogger, 'warn'>;
};

/** Answers one request whole: the SDK writes to the raw response, so the reply is taken from Fastify. */
export type ServeMcp = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

// The command parses its own arguments, so a wrong one is refused with the same words on both faces: the SDK only shows the schema.
const shown = (args: PobCommand['args']): StandardSchemaWithJSON => {
  const schema = (): Record<string, unknown> => ({ ...args });
  return {
    '~standard': {
      version: 1,
      vendor: 'exile-workbench',
      jsonSchema: { input: schema, output: schema },
      validate: (value) => ({ value }),
    },
  };
};

// As `ew-pob` prints a refusal: the code, the message, the hint.
const refusalText = (refused: Exclude<Ran, { readonly ok: true }>): string => {
  const hint = 'hint' in refused ? `\nhint: ${refused.hint}` : '';
  return `${refused.code}: ${refused.message}${hint}`;
};

const toolResult = (ran: Ran): CallToolResult =>
  'ok' in ran && ran.ok
    ? { content: [{ type: 'text', text: ran.text }] }
    : { content: [{ type: 'text', text: refusalText(ran) }], isError: true };

const ArgsSchema = z.record(z.string(), z.unknown());

const serverOf = ({ commands, run, version }: McpDeps): McpServer => {
  const server = new McpServer(
    { name: 'exile-workbench-pob', version },
    // The list is fixed while the daemon runs: no client needs a stream for its changes.
    { capabilities: { tools: { listChanged: false } } },
  );
  for (const { name, purpose, args } of commands()) {
    server.registerTool(
      `pob_${name}`,
      { description: purpose, inputSchema: shown(args) },
      async (given, ctx) => toolResult(await run(name, ArgsSchema.parse(given), ctx.mcpReq.signal)),
    );
  }
  return server;
};

// Nothing to close: the handler holds no session, and its own close would cut the answers of the daemon's stop.
export const createMcpFace = (deps: McpDeps): ServeMcp => {
  const onerror = (error: Error): void => {
    deps.logger.warn({ err: error }, 'pob.mcp-error');
  };
  const handler = createMcpHandler(() => serverOf(deps), {
    onerror,
    // An event stream sends a comment every 15 s, so a client does not give up on a command of minutes (D15).
    responseMode: 'sse',
    // Nothing changes to listen to, and an open stream would hold the daemon's stop for its whole drain.
    maxSubscriptions: 0,
  });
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
