// S34 R4, R5, R7, R8, R11-R17: POST /v1/agent/trade/search. Wiring only: the body's game picks the trade client, the
// store and the league; the rates are the rates door's own answer (one read for both doors); the door decides the rest.
import {
  AgentPriceRefusalSchema,
  AgentSearchAnswerSchema,
  AgentSearchRequestSchema,
  RatesSchema,
  type AgentSearchAnswer,
  type AgentSearchRequest,
  type Game,
  type Rates,
} from '@exile-workbench/contracts';
import {
  readAgentRates,
  runAgentSearch,
  type AgentDoorOutcome,
  type AgentSearchDeps,
} from '@exile-workbench/trade';
import { z } from 'zod';
import { peerOff, serveBodyDoor, type AgentRouteParts, type Scoped } from '../plugin.ts';
import { ratesDepsOf } from '../rates/route.ts';

const PATH = '/v1/agent/trade/search';
/** R6: a 429's retry is never under a second, whatever the gate answers. */
const MIN_GATE_MS = 1000;

const integerIn = (min: number, max: number): z.ZodOptional<z.ZodInt> => {
  const error = `must be an integer ${String(min)}..${String(max)}`;
  return z.int({ error }).min(min, { error }).max(max, { error }).optional();
};

/** The contract's body, `top` and `offset` read first so their texts are the old wire's (`offset must be an integer 0..99`). */
const AgentSearchBodySchema: z.ZodType<AgentSearchRequest> = z
  .looseObject({ top: integerIn(1, 10), offset: integerIn(0, 99) })
  .transform((body): unknown => body)
  .pipe(AgentSearchRequestSchema);

type Outcome = AgentDoorOutcome<AgentSearchAnswer>;

/** What the module instance owns across calls: R14's in-flight map. */
type Shared = { readonly inFlight: AgentSearchDeps['inFlight'] };

const ratesFrom = (divine: number | null | undefined, exalted?: number | null): Rates | null => {
  const parsed = RatesSchema.safeParse(
    exalted === undefined || exalted === null ? { divine } : { divine, exalted },
  );
  return parsed.success ? parsed.data : null;
};

/** The rates door's own answer (`readAgentRates` over `ratesDepsOf`), its divine and exalted; any refusal = none. */
const ratesOf = async (
  parts: AgentRouteParts,
  game: Game,
  signal: AbortSignal,
): Promise<Rates | null> => {
  const answer = await readAgentRates(ratesDepsOf(parts), { game }, signal);
  if (!answer.ok) {
    return null;
  }
  const of = (id: string): number | undefined =>
    Object.entries(answer.answer.rates).find(([k]) => k === id)?.[1];
  return ratesFrom(of('divine'), of('exalted'));
};

/** R8: why a send would be refused before its grant, null while the game's store takes writes. */
const unwritableOf = async (
  store: { readonly archive: { readonly writable: (s: AbortSignal) => Promise<boolean> } },
  signal: AbortSignal,
): Promise<string | null> =>
  (await store.archive.writable(signal)) ? null : 'the archive does not take writes';

const depsOf = async (
  parts: AgentRouteParts,
  shared: Shared,
  game: Game,
): Promise<AgentSearchDeps | Outcome> => {
  const trade = peerOff(parts.view, 'trade') ? undefined : parts.peers.tradeFor?.(game);
  const store = parts.storeFor(game);
  const rows = store.ok ? store.value.agent?.searches : undefined;
  if (trade === undefined) {
    return { ok: false, failure: { kind: 'not-served', path: PATH, peer: 'trade' } };
  }
  if (!store.ok || rows === undefined) {
    return { ok: false, failure: { kind: 'store-closed', game, reason: 'store.unavailable' } };
  }
  const league = parts.leagueOf(game);
  const unwritable = await unwritableOf(store.value, parts.signal);
  const secrets = await parts.sessionSecrets();
  const rates = await ratesOf(parts, game, parts.signal);
  return {
    game,
    league,
    trade,
    store: rows,
    unwritable: () => unwritable,
    rates: () => rates,
    counters: { search: parts.searches, fetch: parts.fetches },
    // R8: one line per call to the game's `agent/search` stream; a failed append is counted, never the answer's.
    archive: parts.archive,
    clock: {
      mono: { now: parts.clock.monoMs, setTimer: parts.clock.setTimer },
      wall: { now: parts.clock.nowMs },
    },
    gateMs: (family) =>
      Math.max(MIN_GATE_MS, parts.peers.bankStatus()?.families[family]?.gatedMs ?? MIN_GATE_MS),
    secrets: () => secrets,
    stop: parts.signal,
    inFlight: shared.inFlight,
    log: {
      warn: (fields) => {
        parts.logger.error(fields, 'agent search row not written');
      },
    },
  };
};

const runSearch = async (
  parts: AgentRouteParts,
  shared: Shared,
  call: { readonly request: AgentSearchRequest; readonly signal: AbortSignal },
): Promise<Outcome> => {
  const deps = await depsOf(parts, shared, call.request.game ?? 'poe1');
  return 'game' in deps ? runAgentSearch(deps, call.request, call.signal) : deps;
};

/** The search door over the module's parts. It holds R14's in-flight map, so a module builds one. */
export const searchDoorOf = (parts: AgentRouteParts) => {
  const shared: Shared = { inFlight: new Map() };
  return {
    url: '/agent/trade/search',
    door: 'search',
    schema: AgentSearchBodySchema,
    answer: AgentSearchAnswerSchema,
    // R7: a deadline reached while the search is in flight carries the spend already sent.
    refusal: AgentPriceRefusalSchema,
    peer: 'trade',
    run: async (request: AgentSearchRequest, signal: AbortSignal) =>
      runSearch(parts, shared, { request, signal }),
  } as const;
};

export const registerSearchRoute = (
  scoped: Scoped,
  door: ReturnType<typeof searchDoorOf>,
): void => {
  serveBodyDoor(scoped, door);
};
