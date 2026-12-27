// The price door (Adapter over the price module's own paid ask): the game splits the ask,
// a PoE1 `item` is read by readPoe1ItemJson, the ask runs under the 590 s deadline, its answer is the run's PriceAnswer
// without `shown`, and a refusal is mapped once to the rows with the spend the run paid.
import type {
  AgentPriceItemAnswer,
  AgentPriceItemAnswerPoe1,
  AgentPriceItemForm,
  AgentPriceItemRequest,
  Game,
  LeagueId,
  ListingId,
  PriceAnswer,
  PriceRefusal,
  Result,
  Spend,
} from '@exile-workbench/contracts';
import type { MonotonicClock } from '../../bank/types.ts';
import { AGENT_DEADLINE_MS, withDeadline } from '../deadline.ts';
import type { HourCounter } from '../hour-counters.ts';
import { scrubCut, toAgentAnswer, type AgentDoorOutcome, type AgentFailure } from '../refusal.ts';
import { AGENT_PREFIX } from '../strict-body.ts';
import { agentLine, type AgentArchiveLine } from '../archive-line.ts';
import { readPoe1ItemJson } from './item-json.ts';

const PATH = '/v1/agent/price/item';
/** The cache window when the ask names none. */
const DEFAULT_MAX_AGE_MINUTES = 60;
/** PoE2's own prefix after the door's (400) or alone (503); PoE1 refusals carry none. */
const POE2_PREFIX = `${PATH} game poe2: `;
/** A GGG status inside the price module's session text (`trade session refused (401)`). */
const SESSION_STATUS = /\b(40[13])\b/;

/** The form the price module prices: the item text or a PoE2 JSON form. */
type AgentPriceAskForm =
  | { readonly kind: 'itemText'; readonly itemText: string }
  | { readonly kind: 'json'; readonly item: AgentPriceItemForm };

/** A PoE1 GGG item the JSON alone does not refuse is not priced by this build (no PoE1 item shell). */
const ITEM_FORM_NOT_PRICED =
  'the item form is not priced by this build: send itemText (Advanced Mod Descriptions)';

/** One ask handed to the price module: the game's own league (never the caller's), its form and cache window. */
export type AgentPriceAsk = {
  readonly game: Game;
  readonly league: LeagueId;
  readonly form: AgentPriceAskForm;
  readonly maxAgeMinutes: number;
  readonly excludeListingIds: readonly ListingId[];
  /**
   * The most searches the run sends, the currency sweep included and the one retry of the lower rolls beside them;
   * absent = the price module's own budget.
   */
  readonly maxSearches?: number;
};

/**
 * An ask of the daemon's own modules beside the wire's: a built form, so a fetched listing of either game,
 * with the listings left out of its asks and a search limit. No route takes it.
 */
type AgentPriceFormRequest = {
  readonly game: Game;
  readonly form: AgentPriceAskForm;
  readonly maxAgeMinutes?: number;
  readonly excludeListingIds?: readonly ListingId[];
  readonly maxSearches?: number;
  readonly purpose: string;
  readonly build?: string | null;
};

type AgentPriceRequest = AgentPriceItemRequest | AgentPriceFormRequest;

/** The price module's answer to one ask: the run's answer, or its refusal as `POST /price` would send it. */
export type AgentPriceRan = Result<PriceAnswer, PriceRefusal>;

export type AgentPriceDeps = {
  /** `leagueOf(game)`: null = unset. */
  readonly league: (game: Game) => LeagueId | null;
  /** The price module's paid ask; `signal` aborts when the caller left or the deadline fell. */
  readonly ask: (ask: AgentPriceAsk, signal: AbortSignal) => Promise<AgentPriceRan>;
  /** The module's hour counters, one instant per search and fetch the run sent. */
  readonly counters: { readonly search: HourCounter; readonly fetch: HourCounter };
  readonly monotonic: MonotonicClock['now'];
  readonly setTimer: MonotonicClock['setTimer'];
  /** The request's arrival on the monotonic clock; absent = now. */
  readonly arrivedAt?: number;
  /** Wall ms, the archive line's `ts`. */
  readonly nowMs: () => number;
  /** The session's secret values, scrubbed from GGG's echoed text before it is cut; absent = none. */
  readonly secrets?: readonly string[];
  /** Appends the call's line to `agent/price` of its game; absent = no appender composed. */
  readonly archive?: (line: AgentArchiveLine) => void;
};

type AgentPriceAnswer = AgentPriceItemAnswer | AgentPriceItemAnswerPoe1;

type Outcome = AgentDoorOutcome<AgentPriceAnswer>;

const bad = (game: Game, text: string): AgentFailure => ({
  kind: 'bad-request',
  text: `${AGENT_PREFIX.price}${game === 'poe2' ? POE2_PREFIX : ''}${text}`,
});

const isLimit = (n: number | undefined): boolean =>
  n === undefined || (Number.isInteger(n) && n > 0);

/** The ask's form, or the 400 that refuses a PoE1 GGG item or a search limit that is none. */
const formOf = (request: AgentPriceRequest): Result<AgentPriceAskForm, AgentFailure> => {
  if ('form' in request) {
    return isLimit(request.maxSearches)
      ? { ok: true, value: request.form }
      : { ok: false, error: bad(request.game, 'maxSearches must be an integer of at least 1') };
  }
  if (request.itemText !== undefined) {
    return { ok: true, value: { kind: 'itemText', itemText: request.itemText } };
  }
  if (request.game === 'poe2') {
    // The contract admits exactly one form: no text means the JSON form.
    return request.item === undefined
      ? { ok: false, error: bad('poe2', 'exactly one of item and itemText is required') }
      : { ok: true, value: { kind: 'json', item: request.item } };
  }
  const read = readPoe1ItemJson(request.item ?? {});
  return { ok: false, error: bad('poe1', read.ok ? ITEM_FORM_NOT_PRICED : read.error) };
};

/** The seconds a 429 refusal names, at least one. */
const secondsOf = (refusal: PriceRefusal): number => refusal.retryAfterSec ?? 1;

/**
 * A game's own 503: PoE1 the row (`no league configured`, `archive unreachable`, or the price module's
 * text), PoE2 the same texts under its route and game prefix.
 */
const unavailable = (game: Game, poe1: AgentFailure, poe2Text: string): AgentFailure =>
  game === 'poe1' ? poe1 : { kind: 'unavailable', text: `${POE2_PREFIX}${poe2Text}` };

const noLeague = (game: Game): AgentFailure =>
  unavailable(game, { kind: 'no-league', game }, 'no poe2 league configured');

/** A refused GGG session: its 401 or 403 when the text names one, else no session at all. */
const sessionFailure = (text: string): AgentFailure => {
  const status = SESSION_STATUS.exec(text)?.[1];
  return status === undefined
    ? { kind: 'no-session' }
    : { kind: 'session-refused', status: Number(status) };
};

/** The price module's refusal as the door's failure; GGG's text is scrubbed before it is cut. */
const failureOf = (game: Game, refusal: PriceRefusal, secrets: readonly string[]): AgentFailure => {
  const { error } = refusal;
  switch (refusal.reason) {
    case 'budget':
      return {
        kind: 'bank-refused',
        retryAfterMs: secondsOf(refusal) * 1000,
        detail: 'wait-bound',
      };
    case 'rate-limited':
      return { kind: 'ggg-429', retryAfterSec: secondsOf(refusal) };
    case 'trade-error':
      return { kind: 'trade-error', message: scrubCut(error, secrets) };
    case 'upstream':
      return { kind: 'egress', what: scrubCut(error, secrets) };
    case 'session-refused':
      return sessionFailure(error);
    case 'stopping':
      return { kind: 'stopping' };
    case 'one-sender':
      return { kind: 'one-sender' };
    case 'no-league':
      return noLeague(game);
    case 'store-unavailable':
      return unavailable(
        game,
        { kind: 'store-closed', game, reason: error },
        `the poe2 archive is unavailable: ${error}`,
      );
    case 'no-rates':
    case 'no-exchange-prices':
    case 'no-game-data':
      return unavailable(game, { kind: 'unavailable', text: error }, error);
    case 'bad-request':
    case 'not-advanced':
    case 'not-ported':
    case 'not-tradeable':
    case 'line-not-read':
    case 'unmapped-lines':
    case 'no-trade-id':
    case 'unidentified-rare':
    case 'no-searchable-stat':
      return bad(game, error);
  }
};

/** The run's optional members the door keeps, each only when the run carried it. */
const optionalMembers = (
  answer: PriceAnswer,
): Pick<
  AgentPriceItemAnswerPoe1,
  'stack' | 'thin' | 'unidentified' | 'uniqueCandidates' | 'lowerRolls'
> => ({
  ...(answer.stack === undefined ? {} : { stack: answer.stack }),
  ...(answer.thin === undefined ? {} : { thin: answer.thin }),
  ...(answer.unidentified === undefined ? {} : { unidentified: answer.unidentified }),
  ...(answer.uniqueCandidates === undefined ? {} : { uniqueCandidates: answer.uniqueCandidates }),
  ...(answer.lowerRolls === undefined ? {} : { lowerRolls: answer.lowerRolls }),
});

/** The two groups of an anchor that sets no price, as the card shows them. */
const identicalOf = ({ shown }: PriceAnswer): Pick<AgentPriceItemAnswer, 'identical'> => {
  const { info, unit } = shown;
  return info?.asks === undefined
    ? {}
    : {
        identical: {
          asks: info.asks,
          unit,
          similar: { low: info.low, high: info.high, unit: info.unit ?? unit },
        },
      };
};

/** The run's answer without `shown` and the panel's members; PoE1 without `game`, `rates` and `ratesFrom`. */
const toAgentPriceAnswer = (
  answer: PriceAnswer,
  form: AgentPriceAskForm['kind'],
): AgentPriceAnswer => {
  const poe1: AgentPriceItemAnswerPoe1 = {
    ok: answer.ok,
    league: answer.league,
    status: answer.status,
    price: answer.price,
    divine: answer.divine,
    basis: answer.basis,
    band: answer.band,
    floor: answer.floor,
    comparables: answer.comparables,
    queryId: answer.queryId,
    rung: answer.rung,
    spend: answer.spend,
    cached: answer.cached,
    ageMinutes: answer.ageMinutes,
    form: form === 'itemText' ? 'itemText' : 'item',
    warnings: answer.warnings,
    ...optionalMembers(answer),
  };
  return answer.game === 'poe2'
    ? {
        ...poe1,
        game: answer.game,
        rates: answer.rates,
        ratesFrom: answer.ratesFrom,
        form: form === 'itemText' ? 'itemText' : 'json',
        ...identicalOf(answer),
      }
    : poe1;
};

const counted = (deps: AgentPriceDeps, spend: Spend): void => {
  for (let n = 0; n < spend.searches; n += 1) {
    deps.counters.search.add();
  }
  for (let n = 0; n < spend.fetches; n += 1) {
    deps.counters.fetch.add();
  }
};

const ran = async (
  deps: AgentPriceDeps,
  ask: AgentPriceAsk,
  signal: AbortSignal,
): Promise<Outcome> => {
  const answered = await deps.ask(ask, signal);
  if (answered.ok) {
    counted(deps, answered.value.spend);
    return { ok: true, answer: toAgentPriceAnswer(answered.value, ask.form.kind) };
  }
  const { spend } = answered.error;
  if (spend !== undefined) {
    counted(deps, spend);
  }
  return {
    ok: false,
    failure: failureOf(ask.game, answered.error, deps.secrets ?? []),
    ...(spend === undefined ? {} : { spend }),
  };
};

/** What the ask leaves out and may spend: a PoE1 wire ask names neither, no wire ask names a limit. */
const boundsOf = (
  request: AgentPriceRequest,
): Pick<AgentPriceAsk, 'excludeListingIds' | 'maxSearches'> => {
  if ('form' in request) {
    const { excludeListingIds = [], maxSearches } = request;
    return { excludeListingIds, ...(maxSearches === undefined ? {} : { maxSearches }) };
  }
  return { excludeListingIds: request.game === 'poe2' ? (request.excludeListingIds ?? []) : [] };
};

/** One agent price ask, answered within the price deadline. */
const answerAsk = async (
  deps: AgentPriceDeps,
  request: AgentPriceRequest,
  signal: AbortSignal,
): Promise<Outcome> => {
  const game: Game = request.game ?? 'poe1';
  const form = formOf(request);
  if (!form.ok) {
    return { ok: false, failure: form.error };
  }
  const league = deps.league(game);
  if (league === null) {
    return { ok: false, failure: noLeague(game) };
  }
  const ask: AgentPriceAsk = {
    game,
    league,
    form: form.value,
    maxAgeMinutes: request.maxAgeMinutes ?? DEFAULT_MAX_AGE_MINUTES,
    ...boundsOf(request),
  };
  return withDeadline<Outcome>({
    monotonic: deps.monotonic,
    setTimer: deps.setTimer,
    ms: AGENT_DEADLINE_MS.price,
    path: PATH,
    ...(deps.arrivedAt === undefined ? {} : { arrivedAt: deps.arrivedAt }),
    caller: signal,
    run: async (runSignal) => ran(deps, ask, runSignal),
  });
};

/** The call's line: its request with purpose and build, the status and body sent, the spend. */
const lineOf = (
  deps: AgentPriceDeps,
  request: AgentPriceRequest,
  done: { readonly outcome: Outcome; readonly ms: number },
): AgentArchiveLine => {
  const { outcome } = done;
  const sent = outcome.ok ? null : toAgentAnswer(outcome.failure, outcome.spend);
  return agentLine({
    door: 'price',
    game: request.game ?? 'poe1',
    request,
    status: sent?.status ?? 200,
    answer: outcome.ok ? outcome.answer : sent?.body,
    spend: outcome.ok ? outcome.answer.spend : (outcome.spend ?? null),
    ts: deps.nowMs(),
    ms: done.ms,
  });
};

/** One agent price ask; its archive line is appended once the answer is decided. */
export const runAgentPrice = async (
  deps: AgentPriceDeps,
  request: AgentPriceRequest,
  signal: AbortSignal,
): Promise<Outcome> => {
  const arrivedAt = deps.arrivedAt ?? deps.monotonic();
  const outcome = await answerAsk({ ...deps, arrivedAt }, request, signal);
  deps.archive?.(lineOf(deps, request, { outcome, ms: deps.monotonic() - arrivedAt }));
  return outcome;
};
