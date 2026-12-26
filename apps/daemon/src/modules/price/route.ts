// POST /price (S6 R22, S23 R34): the body (S1 R11), the game's configured league, buildInput, then a refusal or the unique-candidates answer, each recorded once in the game's file.
import {
  ApiErrorSchema,
  AskIdSchema,
  PriceAnswerSchema,
  PriceRefusalSchema,
  PriceRequestSchema,
  MAX_PRICE_REQUEST_BYTES,
  type Game,
  type LeagueId,
  type Poe2PriceRequest,
  type PriceAnswer,
  type PriceRequest,
  type Result,
  toPriceAnswer,
} from '@exile-workbench/contracts';
import type { GameData, TradeOptions } from '@exile-workbench/game-data';
import { candidatesRun, policyOf, showPrice, type RateTable } from '@exile-workbench/pricing';
import type { Pricing } from '@exile-workbench/store';
import {
  hasZodFastifySchemaValidationErrors,
  type ZodTypeProvider,
} from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import type { Peers } from '../../define-module.ts';
import { apiErrorHandler } from '../../http/api-error.ts';
import { hangUpOf } from '../../http/hang-up.ts';
import type { InFlight } from '../../in-flight.ts';
import { passLineOf } from '../../pass-line.ts';
import { withWarningsAfter } from '../../price-warnings.ts';
import { paidOrPass } from './if-no-market.ts';
import { HUNG_UP, recordRefused, recordRun, type AskCall, type PaidAsk } from './ask.ts';
import { candidatesAnswer } from './candidates.ts';
import { withAskNames } from './few-asks-names.ts';
import { candidatePricesOf, withUnlistedUnique, type UniquesOnBase } from './ninja-uniques.ts';
import { ignoredOf } from './partial.ts';
import { refusalReply, type RefusalReply } from './refusal.ts';

const ROUTE = '/price';
const FastifyErrorSchema = z.looseObject({ code: z.string() });

/** S38 R18: the refusal of a first start names the place to fix it. */
const noLeagueText = (game: Game): string =>
  `no ${game} league is set: open Configure from the tray icon, section trade`;

/** S16 R45: the refusal of a check in a league the trade site no longer lists, before any search is spent. */
const unlistedText = (game: string, league: string): string =>
  `the trade site no longer lists the ${game} league ${league}: switch the league in the notice or in Configure`;

/** The configured league, or the no-league refusal: none set, or (S16 R45) one the trade site no longer lists. */
const leagueOrRefusal = (
  game: Game,
  league: LeagueId | null,
  notListed: ((game: Game) => boolean) | undefined,
): Result<LeagueId, RefusalReply> => {
  if (league === null) {
    return { ok: false, error: refusalReply('no-league', noLeagueText(game)) };
  }
  if (notListed?.(game) === true) {
    const label = game === 'poe1' ? 'PoE1' : 'PoE2';
    return { ok: false, error: refusalReply('no-league', unlistedText(label, league)) };
  }
  return { ok: true, value: league };
};

export type PriceRouteDeps = {
  /** The one GameData built at start, or the init error (S6 R14): an error answers 503 no-game-data. */
  readonly gameData: Result<GameData, string>;
  /** The configured PoE2 league: never a request member or header (S1 R11). */
  readonly league: () => LeagueId | null;
  /** S16 R45: true only when the league watch holds a list without the configured league; absent or unknown = false. */
  readonly notListed?: (game: Game) => boolean;
  /** S16 R7: `price.trade` as published now, read per request. */
  readonly trade: () => TradeOptions;
  readonly ninja: Peers['ninja'];
  /** S37: the unique candidates' rates when S8 has none. Absent = no rates-fallback module. */
  readonly ratesFallback?: Peers['ratesFallback'];
  /** R49, R50: poe.ninja's stored prices of uniques, read per PoE2 answer; never part of the price or the stored run. */
  readonly uniquesOnBase: UniquesOnBase;
  readonly recordAsk: Pricing['recordAsk'];
  readonly nowMs: () => number;
  readonly rng: () => string;
  /** R23: an input game-data built goes to the cache, the single-flight entry and S4. */
  readonly paid: (ask: PaidAsk) => Promise<Result<PriceAnswer, RefusalReply | typeof HUNG_UP>>;
  /** S23 R34: the PoE1 route's own parts. Absent = no PoE1 store: a poe1 ask answers 503 store-unavailable. */
  readonly poe1?: Poe1RouteDeps;
  /** S40 R30: counts each ask while it is answered. Absent = nobody reads the count. */
  readonly asks?: InFlight;
};

/** S23 R34: the PoE1 game data, league, store, pass rates and paid ask (its own cache and flights). */
export type Poe1RouteDeps = {
  /** `ctx.gameDataOf('poe1')`: an init error answers 503 no-game-data. */
  readonly gameData: Result<GameData, string>;
  readonly league: () => LeagueId | null;
  /** S16 R45: true only when the league watch holds a list without the configured league; absent or unknown = false. */
  readonly notListed?: (game: Game) => boolean;
  /** `ctx.storeFor('poe1')`: its asks are recorded there only. */
  readonly store: Result<Pick<Pricing, 'recordAsk'>, string>;
  /** The stored PoE1 pass's rates (R27), null with none. */
  readonly rates: (league: LeagueId) => RateTable | null;
  readonly nowMs: () => number;
  readonly rng: () => string;
  readonly paid: (ask: PaidAsk) => Promise<Result<PriceAnswer, RefusalReply | typeof HUNG_UP>>;
};

const isBodyError = (error: unknown): boolean => {
  if (hasZodFastifySchemaValidationErrors(error)) {
    return true;
  }
  const parsed = FastifyErrorSchema.safeParse(error);
  return parsed.success && parsed.data.code.startsWith('FST_ERR_CTP_');
};

const CALLERS = ['panel', 'quick'] as const;

/** The door main names in `x-ew-caller`, stored as the row's origin (S5 `origin`, in-game 01.11 D7); else none. */
const callerOf = (request: FastifyRequest): Pick<AskCall, 'origin'> => {
  const sent = request.headers['x-ew-caller'];
  const origin = CALLERS.find((caller) => caller === sent);
  return origin === undefined ? {} : { origin };
};

/** S21 R9: the ask id main forwards in `x-ew-ask`, parsed again; any other value is no id (the ask gets no frame). */
const askIdOf = (request: FastifyRequest): Pick<PaidAsk, 'askId'> => {
  const parsed = AskIdSchema.safeParse(request.headers['x-ew-ask']);
  return parsed.success ? { askId: parsed.data } : {};
};

type AskFrom = {
  readonly gone: AbortSignal;
  readonly caller: Pick<AskCall, 'origin'>;
  readonly askId: Pick<PaidAsk, 'askId'>;
};

type Answered = Result<PriceAnswer, RefusalReply | typeof HUNG_UP>;

/** One ask from its body to the answer or a refusal, each recorded once (R22, R23). */
const priceOf = async (
  deps: PriceRouteDeps,
  body: Poe2PriceRequest,
  from: AskFrom,
): Promise<Answered> => {
  const { itemText, unit, unidUnique } = body;
  const { gone, caller, askId } = from;
  const configured = deps.league();
  const ask: AskCall = { itemText, league: configured, ...caller };
  const refuse = async (refused: RefusalReply): Promise<Result<never, RefusalReply>> => {
    await recordRefused(deps, ask, { reason: refused.body.reason });
    return { ok: false, error: refused };
  };
  const checked = leagueOrRefusal('poe2', configured, deps.notListed);
  if (!checked.ok) {
    return refuse(checked.error);
  }
  const league = checked.value;
  if (!deps.gameData.ok) {
    return refuse(refusalReply('no-game-data', deps.gameData.error));
  }
  const built = deps.gameData.value.buildInput({
    itemText,
    unidUnique: unidUnique ?? null,
    league,
    trade: deps.trade(),
    // The user's own price check is the one caller that takes a partial price.
    allowPartial: true,
    passLine: passLineOf(deps.ninja, league),
  });
  if (!built.ok) {
    return refuse(refusalReply(built.error.reason, built.error.error));
  }
  if (built.value.kind === 'input') {
    // The paid ask records its own call (cache, single-flight, S4); the lines it left out are this copy's, never stored.
    const answered = await paidOrPass(deps.paid, built.value, {
      ...ask,
      league,
      unit,
      refresh: body.refresh === true,
      gone,
      ...askId,
      ...ignoredOf(built.value),
    });
    return withUnlistedUnique(answered, built.value.input, deps.uniquesOnBase);
  }
  const run = await poe2Candidates(deps, { ...ask, league }, { ...built.value, unit });
  return run.ok ? run : refuse(run.error);
};

/** The unique-candidates answer with poe.ninja's price of each (S4 X47, R49), its run recorded once; a refusal is the caller's to record. */
const poe2Candidates = async (
  deps: PriceRouteDeps,
  ask: AskCall & { readonly league: LeagueId },
  found: {
    readonly base: string;
    readonly names: readonly string[];
    readonly unit: Poe2PriceRequest['unit'];
  },
): Promise<Result<PriceAnswer, RefusalReply>> => {
  const run = candidatesAnswer(found, ask.league, {
    ninja: deps.ninja,
    ratesFallback: deps.ratesFallback,
    rng: deps.rng,
  });
  if (!run.ok) {
    return run;
  }
  // S12a R30, R31: an unpaid run read no own-accounts list, so its row keys none and never hits.
  await recordRun(deps, ask, { run: run.value, rung0Hash: null, category: null, ownKey: null });
  const shown = showPrice(run.value, found.unit);
  return {
    ok: true,
    value: {
      ...toPriceAnswer(run.value, { cached: false, ageMinutes: 0, shown }),
      ...candidatePricesOf(deps.uniquesOnBase(ask.league, found)),
    },
  };
};

type Poe1PriceRequest = Extract<PriceRequest, { readonly game: 'poe1' }>;

/** The unique-candidates answer over the PoE1 pass's rates (S4 X47), recorded once in the PoE1 file. */
const poe1Candidates = async (
  poe1: Poe1RouteDeps & { readonly recordAsk: Pricing['recordAsk'] },
  ask: AskCall & { readonly league: LeagueId },
  found: {
    readonly base: string;
    readonly names: readonly string[];
    readonly unit: Poe1PriceRequest['unit'];
  },
): Promise<Answered> => {
  const rec = { recordAsk: poe1.recordAsk, nowMs: poe1.nowMs };
  const rates = poe1.rates(ask.league);
  const run =
    rates === null
      ? null
      : candidatesRun(
          { base: found.base, names: found.names, rates, league: ask.league },
          { rng: poe1.rng },
          policyOf('poe1'),
        );
  if (run === null || !run.ok) {
    const refused =
      run === null
        ? refusalReply('no-rates', `no poe.ninja pass for ${ask.league} yet`)
        : refusalReply(run.error.kind, run.error.error);
    await recordRefused(rec, ask, { reason: refused.body.reason });
    return { ok: false, error: refused };
  }
  await recordRun(rec, ask, { run: run.value, rung0Hash: null, category: null, ownKey: null });
  const shown = showPrice(run.value, found.unit, 'poe1');
  return { ok: true, value: toPriceAnswer(run.value, { cached: false, ageMinutes: 0, shown }) };
};

/**
 * S23 R34, R7: a PoE1 ask over the PoE1 store, league, game data and paid ask; S6 R22-R23a otherwise unchanged. The
 * store is read first: with no PoE1 file nothing can be recorded, so it answers 503 at no spend.
 */
const poe1PriceOf = async (
  deps: PriceRouteDeps,
  body: Poe1PriceRequest,
  from: AskFrom,
): Promise<Answered> => {
  const { poe1 } = deps;
  if (poe1 === undefined || !poe1.store.ok) {
    return { ok: false, error: refusalReply('store-unavailable', 'the PoE1 store is unavailable') };
  }
  const { recordAsk } = poe1.store.value;
  const rec = { recordAsk, nowMs: poe1.nowMs };
  const configured = poe1.league();
  const ask: AskCall = { itemText: body.itemText, league: configured, ...from.caller };
  const refuse = async (refused: RefusalReply): Promise<Result<never, RefusalReply>> => {
    await recordRefused(rec, ask, { reason: refused.body.reason });
    return { ok: false, error: refused };
  };
  const checked = leagueOrRefusal('poe1', configured, poe1.notListed);
  if (!checked.ok) {
    return refuse(checked.error);
  }
  const league = checked.value;
  if (!poe1.gameData.ok) {
    return refuse(
      refusalReply('no-game-data', `PoE1 game data did not load: ${poe1.gameData.error}`),
    );
  }
  const built = poe1.gameData.value.buildInput({
    itemText: body.itemText,
    unidUnique: body.unidUnique ?? null,
    league,
    trade: deps.trade(),
    // S23 R37: as PoE2's, the user's own price check takes a partial price.
    allowPartial: true,
  });
  if (!built.ok) {
    return refuse(refusalReply(built.error.reason, built.error.error));
  }
  if (built.value.kind === 'input') {
    const paid = await poe1.paid({
      ...ask,
      league,
      unit: body.unit,
      refresh: body.refresh === true,
      input: built.value.input,
      rung0Hash: built.value.rung0Hash,
      gone: from.gone,
      ...from.askId,
      ...ignoredOf(built.value),
    });
    return withWarningsAfter(paid, built.value.warnings);
  }
  return poe1Candidates(
    { ...poe1, recordAsk },
    { ...ask, league },
    { ...built.value, unit: body.unit },
  );
};

/** S6 R22 for PoE2, S23 R34 for PoE1: the body's game picks its route. */
const askOf = async (
  deps: PriceRouteDeps,
  body: PriceRequest,
  from: AskFrom,
): Promise<Answered> => {
  const priced = async (): Promise<Answered> =>
    body.game === 'poe1'
      ? withAskNames(await poe1PriceOf(deps, body, from), deps.poe1?.gameData)
      : withAskNames(await priceOf(deps, body, from), deps.gameData);
  return deps.asks === undefined ? priced() : deps.asks.during(priced);
};

const routes =
  (deps: PriceRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.setErrorHandler((error, request, reply) => {
      if (!isBodyError(error)) {
        return apiErrorHandler(error, request, reply);
      }
      // TS-MOD-26: an item text over its bound answers the contract's own text, naming the field and the limit;
      // every other miss keeps S1's text.
      const tooLong = hasZodFastifySchemaValidationErrors(error)
        ? error.validation.find(
            (issue) => issue.instancePath === '/itemText' && issue.keyword === 'too_big',
          )?.message
        : undefined;
      const refused = refusalReply('bad-request', tooLong ?? 'the body is not a PriceRequest');
      return reply.code(refused.status).send(refused.body);
    });
    const refusalOrError = z.union([PriceRefusalSchema, ApiErrorSchema]);
    const answers = {
      ...GUARD_REPLIES,
      200: PriceAnswerSchema,
      400: refusalOrError,
      429: refusalOrError,
      500: ApiErrorSchema,
      502: refusalOrError,
      503: refusalOrError,
    } as const;
    scope.post(
      ROUTE,
      {
        bodyLimit: MAX_PRICE_REQUEST_BYTES,
        schema: { body: PriceRequestSchema, response: answers },
      },
      async (request, reply) => {
        const answer = await askOf(deps, request.body, {
          gone: hangUpOf(request, reply),
          caller: callerOf(request),
          askId: askIdOf(request),
        });
        if (answer.ok) {
          return answer.value;
        }
        if (answer.error === HUNG_UP) {
          // The socket is closed: nothing is sent.
          reply.hijack();
          reply.raw.destroy();
          return reply;
        }
        const { retryAfterSec } = answer.error.body;
        // S1 R17: a 429's Retry-After header equals its retryAfterSec.
        if (retryAfterSec !== undefined) {
          reply.header('retry-after', String(retryAfterSec));
        }
        return reply.code(answer.error.status).send(answer.error.body);
      },
    );
    done();
  };

/** Registers POST /price in its own scope. Await it before the server listens. */
export const registerPriceRoute = async (
  app: FastifyInstance,
  deps: PriceRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
