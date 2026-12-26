// The overlay's /trade2/* routes (S6 R24, X35) and APT's /trade/* routes (S22 R10-R12): search, fetch, exchange, leagues and trade data through each game's client at priority click.
import {
  ID_MAX_LENGTH,
  ApiErrorSchema,
  PoeLeaguesAnswerSchema,
  type Family,
} from '@exile-workbench/contracts';
import type { ClientResult, Poe1TradeClient, Trade2Client } from '@exile-workbench/trade';
import {
  hasZodFastifySchemaValidationErrors,
  type ZodTypeProvider,
} from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback, FastifyReply } from 'fastify';
import { z } from 'zod';
import { GuardRefusalSchema } from '../../http/guards.ts';
import {
  bodyTooLarge,
  errorAnswer,
  inputRefused,
  noPoe1League,
  otherLeague,
  tooManyIds,
  tradeOff,
  unknownData,
  type ProxyRefusal,
} from './error-map.ts';

/**
 * R24: a body over this many bytes is 413. TS-MOD-26: the bound on what is forwarded to
 * the trade site, the largest legitimate body the repository holds (2730 bytes, a search in the browser extension's
 * golden fixtures) times twenty-four, down from the 1 MiB S3's client still checks.
 */
export const PROXY_BODY_CAP_BYTES = 65_536;
/**
 * EE2 fetches 10 ids at a time: up to 10 pass (one GGG fetch), more is 400 before any grant. Two chunks in a row
 * could outlast the overlay's trade hop, TRADE2_CLICK_CALL_BOUND_MS plus 5 s (in-game 01.11 D4).
 */
const FETCH_MAX_IDS = 10;
const ORIGIN = 'overlay';
const DATA_NAMES = ['stats', 'items'] as const;
// S3's client names the same two (packages/trade client/types.ts), its barrel does not export the type.
type TradeDataName = (typeof DATA_NAMES)[number];

export type TradeProxyDeps = {
  /** Read at each request: absent = the trade module is off. */
  readonly client: () => Trade2Client | undefined;
  /** The configured PoE2 league, null when none is set. */
  readonly league: () => string | null;
  /** GGG's last `x-rate-limit-*` headers of a family, whoever spent them: EE2's limiter learns its policy from them. */
  readonly rateHeaders: (family: Family) => Readonly<Record<string, string>>;
};

/** S22 R10: APT's PoE1 routes, the configured league `ctx.leagueOf('poe1')`. */
export type Poe1ProxyDeps = {
  readonly client: () => Poe1TradeClient | undefined;
  readonly league: () => string | null;
  readonly rateHeaders: (family: Family) => Readonly<Record<string, string>>;
};

/** One game's search, exchange and fetch routes: the path prefix, the client and the refusal of an unset league. */
type GameRoutes = {
  readonly prefix: '/trade2' | '/trade';
  readonly client: () => Pick<Trade2Client, 'search' | 'exchange' | 'fetch'> | undefined;
  readonly league: () => string | null;
  readonly unset: () => ProxyRefusal;
};

const LeagueParams = z.strictObject({ league: z.string() });
// A wildcard, not `:ids`: ten 64-character ids exceed the router's 100-character parameter cap, which answers 414 unlogged.
// The cap does not reach a wildcard (TS-MOD-26): at most ten of the longest ListingIds and their nine commas.
const FETCH_MAX_IDS_TEXT = FETCH_MAX_IDS * (ID_MAX_LENGTH.listingId + 1) - 1;
const FetchParams = z.strictObject({ '*': z.string().max(FETCH_MAX_IDS_TEXT) });
// EE2 builds the query string: other keys pass, `query` is the search id, bounded as S3's QueryId.
const FetchQuery = z.looseObject({ query: z.string().max(ID_MAX_LENGTH.queryId).default('') });
const DataParams = z.strictObject({ name: z.string() });
// The raw text S3 validates itself (R5, R6): absent passes as '' as before. A character is at least one byte, so the
// parser's byte cap answers 413 before this bound can refuse.
const ProxyBody = z.string().max(PROXY_BODY_CAP_BYTES).optional();
const FastifyErrorSchema = z.looseObject({ code: z.string() });

// Answers are sent as JSON text, so these schemas declare the contract and never re-serialize it.
// The 200 bodies are GGG's JSON, passed through (R24): loose, we do not own them.
const GggAnswer = z.looseObject({});
const FetchAnswer = z.looseObject({ result: z.array(z.unknown()) });
const RefusalBody = z.strictObject({
  error: z.strictObject({ code: z.number().int(), message: z.string() }),
});
const ErrorBody = z.union([RefusalBody, ApiErrorSchema]);
// The guards' statuses take their own key: under '4xx' alone the guards' object body failed ErrorBody into a 500.
// A session refusal is a 401 too (error code 6), sent as text, so the 401 declares both bodies.
const GuardOrError = z.union([GuardRefusalSchema, RefusalBody, ApiErrorSchema]);
const answersOf = <Ok extends z.ZodType>(ok: Ok) =>
  ({
    200: ok,
    400: ErrorBody,
    401: GuardOrError,
    403: GuardOrError,
    421: GuardOrError,
    '4xx': ErrorBody,
    500: ErrorBody,
    '5xx': ErrorBody,
  }) as const;

const zodScope = (instance: FastifyInstance) => instance.withTypeProvider<ZodTypeProvider>();
type Scope = ReturnType<typeof zodScope>;

const isDataName = (name: string): name is TradeDataName =>
  DATA_NAMES.some((known) => known === name);

// The job of a caller that hung up before its answer ends with it.
const signalOf = (reply: FastifyReply): AbortSignal => {
  const controller = new AbortController();
  reply.raw.on('close', () => {
    if (!reply.raw.writableFinished) {
      controller.abort();
    }
  });
  return controller.signal;
};

const json = (reply: FastifyReply, status: number, value: unknown): FastifyReply =>
  reply.code(status).header('content-type', 'application/json').send(JSON.stringify(value));

const refuse = (reply: FastifyReply, refusal: ProxyRefusal): FastifyReply =>
  json(reply.headers(refusal.headers), refusal.status, refusal.body);

const answer = <T>(
  reply: FastifyReply,
  result: ClientResult<T>,
  body: (value: T) => unknown,
): FastifyReply =>
  result.ok ? json(reply, 200, body(result.value)) : refuse(reply, errorAnswer(result.error));

// The bank family of each route: its answers carry that family's rate state.
const ROUTE_FAMILY: Readonly<Record<string, Family>> = {
  '/trade2/search/:league': 'search',
  '/trade2/exchange/:league': 'exchange',
  '/trade2/fetch/*': 'fetch',
  '/trade2/data/leagues': 'trade-data',
  '/trade2/data/:name': 'trade-data',
  // S22 R12: the one limiter, so a PoE1 answer carries the same family's headers.
  '/trade/search/:league': 'search',
  '/trade/exchange/:league': 'exchange',
  '/trade/fetch/*': 'fetch',
  '/trade/data/leagues': 'trade-data',
} as const;

// Every answer, a refusal included, carries its family's rate state, read after the call: EE2 adjusts its limiter on each one (common.ts adjustRateLimits).
const sendRateHeaders = (
  scope: FastifyInstance,
  deps: Pick<TradeProxyDeps, 'rateHeaders'>,
): void => {
  scope.addHook('onSend', async (request, reply, payload) => {
    const family = ROUTE_FAMILY[request.routeOptions.url ?? ''];
    if (family !== undefined) {
      reply.headers(deps.rateHeaders(family));
    }
    return payload;
  });
};

const call = (reply: FastifyReply) =>
  ({ priority: 'click', origin: ORIGIN, signal: signalOf(reply) }) as const;

// The body passes byte for byte: S3 validates the text itself (R5, R6). Over the cap is 413.
const keepBodyText = (scope: FastifyInstance): void => {
  scope.addContentTypeParser(
    ['application/json', 'text/plain'],
    { parseAs: 'string', bodyLimit: PROXY_BODY_CAP_BYTES },
    (_request, body, parsed) => {
      parsed(null, body);
    },
  );
  scope.setErrorHandler((error, _request, reply) => {
    const parsed = FastifyErrorSchema.safeParse(error);
    if (parsed.success && parsed.data.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return refuse(reply, bodyTooLarge());
    }
    // EE2 reads GGG's error shape: a schema miss answers it too, never the daemon's ApiError.
    if (hasZodFastifySchemaValidationErrors(error)) {
      return refuse(reply, inputRefused(error.message));
    }
    throw error;
  });
};

// Search and exchange: the league is checked before the client is asked, so before any grant.
const postRoute = (scope: Scope, deps: GameRoutes, kind: 'search' | 'exchange') =>
  scope.post(
    `${deps.prefix}/${kind}/:league`,
    { schema: { body: ProxyBody, params: LeagueParams, response: answersOf(GggAnswer) } },
    async (request, reply) => {
      const client = deps.client();
      if (client === undefined) {
        return refuse(reply, tradeOff());
      }
      const { league } = request.params;
      const configured = deps.league();
      if (configured === null) {
        return refuse(reply, deps.unset());
      }
      if (league !== configured) {
        return refuse(reply, otherLeague(configured));
      }
      const body = request.body ?? '';
      const input = { ...call(reply), league, body };
      return kind === 'search'
        ? answer(reply, await client.search(input), (value) => value.answer)
        : answer(reply, await client.exchange(input), (value) => value.answer);
    },
  );

// EE2's fetch names no league: the configured one. Listings answer as GGG's `result`.
const fetchRoute = (scope: Scope, deps: GameRoutes) =>
  scope.get(
    `${deps.prefix}/fetch/*`,
    { schema: { params: FetchParams, querystring: FetchQuery, response: answersOf(FetchAnswer) } },
    async (request, reply) => {
      const client = deps.client();
      if (client === undefined) {
        return refuse(reply, tradeOff());
      }
      const league = deps.league();
      if (league === null) {
        return refuse(reply, deps.unset());
      }
      const ids = request.params['*'].split(',');
      if (ids.length > FETCH_MAX_IDS) {
        return refuse(reply, tooManyIds(FETCH_MAX_IDS));
      }
      const { query } = request.query;
      const result = await client.fetch({
        ...call(reply),
        league,
        queryId: query,
        ids,
        parentId: null,
      });
      if (result.ok && result.value.listings.length === 0 && result.value.error !== null) {
        return refuse(reply, errorAnswer(result.value.error));
      }
      return answer(reply, result, (value) => ({ result: value.listings }));
    },
  );

const dataRoutes = (scope: Scope, deps: TradeProxyDeps): void => {
  scope.get(
    '/trade2/data/leagues',
    { schema: { response: answersOf(GggAnswer) } },
    async (_request, reply) => {
      const client = deps.client();
      return client === undefined
        ? refuse(reply, tradeOff())
        : answer(reply, await client.leagues(call(reply)), (value) => value.answer);
    },
  );
  scope.get(
    '/trade2/data/:name',
    { schema: { params: DataParams, response: answersOf(GggAnswer) } },
    async (request, reply) => {
      const client = deps.client();
      if (client === undefined) {
        return refuse(reply, tradeOff());
      }
      const { name } = request.params;
      if (!isDataName(name)) {
        return refuse(reply, unknownData(name));
      }
      return answer(
        reply,
        await client.tradeData({ ...call(reply), name }),
        (value) => value.answer,
      );
    },
  );
};

const routes =
  (deps: TradeProxyDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = zodScope(instance);
    keepBodyText(scope);
    sendRateHeaders(scope, deps);
    const game: GameRoutes = { ...deps, prefix: '/trade2', unset: () => otherLeague(null) };
    postRoute(scope, game, 'search');
    postRoute(scope, game, 'exchange');
    fetchRoute(scope, game);
    dataRoutes(scope, deps);
    done();
  };

/** Registers the five /trade2 routes in their own scope. Await it before the server listens. */
export const registerTradeProxyRoutes = async (
  app: FastifyInstance,
  deps: TradeProxyDeps,
): Promise<void> => {
  await app.register(routes(deps));
};

// S22 R11: the leagues list answers with no PoE1 league set, so APT can show it.
const poe1LeaguesRoute = (scope: Scope, deps: Poe1ProxyDeps) =>
  scope.get(
    '/trade/data/leagues',
    { schema: { response: answersOf(PoeLeaguesAnswerSchema) } },
    async (_request, reply) => {
      const client = deps.client();
      return client === undefined
        ? refuse(reply, tradeOff())
        : answer(reply, await client.leagues(call(reply)), (value) => value.answer);
    },
  );

const poe1Routes =
  (deps: Poe1ProxyDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = zodScope(instance);
    keepBodyText(scope);
    sendRateHeaders(scope, deps);
    const game: GameRoutes = { ...deps, prefix: '/trade', unset: noPoe1League };
    postRoute(scope, game, 'search');
    postRoute(scope, game, 'exchange');
    fetchRoute(scope, game);
    poe1LeaguesRoute(scope, deps);
    done();
  };

/** S22 R10: registers APT's four /trade routes over the PoE1 client in their own scope. Await it before the server listens. */
export const registerPoe1TradeRoutes = async (
  app: FastifyInstance,
  deps: Poe1ProxyDeps,
): Promise<void> => {
  await app.register(poe1Routes(deps));
};
