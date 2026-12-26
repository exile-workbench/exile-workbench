// GET /pob/commands and /pob/status, POST /pob/run, /pob/mcp and /pob/waystone, GET /pob/waystone/dangers (S40 R23, R24, R27, R29, R30) in one scope that refuses every Origin, the Hub's and the extension's included, before the body is read.
import { ApiErrorSchema, MAX_PRICE_REQUEST_BYTES } from '@exile-workbench/contracts';
import {
  MAX_POB_RUN_REQUEST_BYTES,
  PobCommandsAnswerSchema,
  PobRunAnswerSchema,
  PobRunRequestSchema,
  PobStatusSchema,
  WaystoneDangerSchema,
  WaystoneDangersSchema,
  WaystoneRequestSchema,
  type PobCommand,
  type PobRunAnswer,
  type PobStatus,
} from '@exile-workbench/contracts/pob';
import type { RunPob } from '@exile-workbench/pob/host';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { apiErrorHandler } from '../../http/api-error.ts';
import { GUARD_REPLIES, refuseEveryOrigin } from '../../http/guards.ts';
import { hangUpOf } from '../../http/hang-up.ts';
import type { ServeMcp } from './mcp.ts';
import type { AskDangers } from './waystone-dangers.ts';
import type { AskWaystone } from './waystone.ts';

const FAULT = 500;
const MCP_PATH = '/pob/mcp';

type PobRouteParts = {
  /** S48 R24: read per call, so a plugin's command added at start is listed. */
  readonly commands: () => readonly PobCommand[];
  /** From memory, or the refusal of a module that is off. */
  readonly status: () => PobStatus | PobRunAnswer;
  readonly run: RunPob;
  readonly mcp: ServeMcp;
  readonly waystone: AskWaystone;
  readonly dangers: AskDangers;
};

const BODY_REPLIES = {
  ...GUARD_REPLIES,
  400: ApiErrorSchema,
  413: ApiErrorSchema,
  415: ApiErrorSchema,
  500: ApiErrorSchema,
} as const;

/** The state, or the refusal of a module that is off. */
const STATUS_REPLIES = {
  ...GUARD_REPLIES,
  200: z.union([PobStatusSchema, PobRunAnswerSchema]),
  500: ApiErrorSchema,
} as const;

const waystoneRoutes = (
  instance: FastifyInstance,
  { waystone, dangers }: Pick<PobRouteParts, 'waystone' | 'dangers'>,
): void => {
  const scope = instance.withTypeProvider<ZodTypeProvider>();
  scope.get(
    '/pob/waystone/dangers',
    {
      schema: { response: { ...GUARD_REPLIES, 200: WaystoneDangersSchema, 500: ApiErrorSchema } },
    },
    dangers,
  );
  scope.post(
    '/pob/waystone',
    {
      bodyLimit: MAX_PRICE_REQUEST_BYTES,
      schema: {
        body: WaystoneRequestSchema,
        response: { ...BODY_REPLIES, 200: WaystoneDangerSchema },
      },
    },
    async (request, reply) => waystone(request.body.itemText, hangUpOf(request, reply)),
  );
};

/** The SDK's own bodies: one JSON-RPC message, as JSON or as an event. */
const JsonRpcSchema = z.looseObject({ jsonrpc: z.literal('2.0') });

const routes =
  ({ commands, status, run, mcp, waystone, dangers }: PobRouteParts): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.setErrorHandler(apiErrorHandler);
    // `ew-pob` and an MCP client send none, a page always does.
    scope.addHook('onRequest', refuseEveryOrigin);
    scope.get(
      '/pob/commands',
      {
        schema: {
          response: { ...GUARD_REPLIES, 200: PobCommandsAnswerSchema, 500: ApiErrorSchema },
        },
      },
      () => ({ commands: commands() }),
    );
    scope.get(
      '/pob/status',
      {
        schema: { response: STATUS_REPLIES },
      },
      status,
    );
    scope.post(
      '/pob/run',
      {
        bodyLimit: MAX_POB_RUN_REQUEST_BYTES,
        schema: {
          body: PobRunRequestSchema,
          response: { ...BODY_REPLIES, 200: PobRunAnswerSchema },
        },
      },
      async (request, reply) => {
        const { command, args } = request.body;
        const ran = await run(command, args, hangUpOf(request, reply));
        return 'ok' in ran ? ran : reply.code(FAULT).send(ran);
      },
    );
    waystoneRoutes(instance, { waystone, dangers });
    // The SDK checks the message and writes the whole answer itself.
    scope.post(
      MCP_PATH,
      { schema: { body: z.unknown(), response: { ...BODY_REPLIES, 200: JsonRpcSchema } } },
      mcp,
    );
    // There is no session to open a stream of or to end: the SDK answers 405.
    scope.route({
      method: ['GET', 'DELETE'],
      url: MCP_PATH,
      schema: {
        response: { ...GUARD_REPLIES, 200: z.never(), 405: JsonRpcSchema, 500: ApiErrorSchema },
      },
      handler: mcp,
    });
    done();
  };

/** Registers the doors in their own scope; createServer's guards run before it. */
export const registerPobRoutes = async (
  app: FastifyInstance,
  parts: PobRouteParts,
): Promise<void> => {
  await app.register(routes(parts));
};
