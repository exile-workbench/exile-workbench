// POST /v1/agent/ninja/prices. PoE2 prices off the ninja module's view of the league (the one the price check reads) and
// the ninja module's `uniqueQuote`; PoE1 off the ninja-poe1 peer's newest stored pass through `quotePoe1Ninja`, divine at the pass's
// own rate (`poe1RatesOf`). No request, no grant: the PoE1 read is an ask, so the ninja-poe1 job's next due tick
// downloads a missing or old pass.
import {
  AgentNinjaPricesAnswerSchema,
  AgentNinjaPricesPoe2AnswerSchema,
  AgentNinjaPricesRequestSchema,
  CurrencyIdSchema,
  type AgentNinjaPricesRequest,
  type LeagueId,
} from '@exile-workbench/contracts';
import {
  poe1NinjaIndexOf,
  quotePoe1Ninja,
  refusalOfMissingView,
  uniqueQuote,
  type NinjaView,
  type Poe1NinjaIndex,
} from '@exile-workbench/pricing';
import { readAgentNinja, type AgentNinjaDeps } from '@exile-workbench/trade';
import { z } from 'zod';
import type { Peers, StoredDense } from '../../../define-module.ts';
import { peerOff, serveBodyDoor, type AgentRouteParts, type Scoped } from '../plugin.ts';

type Poe2Reader = NonNullable<AgentNinjaDeps['poe2']>;
type Poe1Reader = NonNullable<AgentNinjaDeps['poe1']>;
/** One index per stored pass: the peer hands out the same object until a newer pass replaces it. */
type IndexCache = WeakMap<StoredDense, Poe1NinjaIndex | null>;
type NinjaPoe1Peer = NonNullable<Peers['ninjaPoe1']>;

const passOf = (view: NinjaView): ReturnType<Poe2Reader['pass']> =>
  view.kind === 'ready'
    ? { ok: true, value: { table: view.table, downloadedMs: view.from.downloadedMs } }
    : { ok: false, error: refusalOfMissingView(view) };

const poe2Of = (ninja: NonNullable<Peers['ninja']>): Poe2Reader => ({
  pass: (league: LeagueId) => passOf(ninja.view(league)),
  uniqueQuote,
});

// The spike guard compares a price with this many earlier passes.
const PRIORS = 6;

// The priors of a stored pass are the passes older than it, which never change once it is the newest: the index
// is built once per stored pass, keyed by the peer's object, and a newer pass is a new key.
const indexOf = (
  stored: StoredDense,
  cache: IndexCache,
  priorsOf: NinjaPoe1Peer['priors'],
): Poe1NinjaIndex | null => {
  const index = cache.has(stored)
    ? cache.get(stored)
    : poe1NinjaIndexOf(stored.body, priorsOf(stored.league, PRIORS));
  cache.set(stored, index ?? null);
  return index ?? null;
};

const poe1Of =
  (ninjaPoe1: NonNullable<Peers['ninjaPoe1']>, cache: IndexCache): Poe1Reader =>
  (league) => {
    const stored = ninjaPoe1.asked(league);
    const index = stored === null ? null : indexOf(stored, cache, ninjaPoe1.priors);
    return stored === null || index === null
      ? null
      : {
          quote: (item) => quotePoe1Ninja(index, item),
          downloadedMs: stored.pass.downloadedMs,
          divineChaos: stored.pass.rates?.rateOf(CurrencyIdSchema.parse('divine')) ?? null,
        };
  };

const ninjaDepsOf = (
  { peers, leagueOf, view }: AgentRouteParts,
  cache: IndexCache,
): AgentNinjaDeps => {
  const ninja = peerOff(view, 'ninja') ? undefined : peers.ninja;
  const ninjaPoe1 = peerOff(view, 'ninja-poe1') ? undefined : peers.ninjaPoe1;
  return {
    leagueOf,
    ...(ninja === undefined ? {} : { poe2: poe2Of(ninja) }),
    ...(ninjaPoe1 === undefined ? {} : { poe1: poe1Of(ninjaPoe1, cache) }),
  };
};

/** The ninja door over the module's parts. It holds the PoE1 index of each stored pass, so a module builds one. */
export const ninjaDoorOf = (parts: AgentRouteParts) => {
  const cache: IndexCache = new WeakMap();
  return {
    url: '/agent/ninja/prices',
    door: 'ninja',
    schema: AgentNinjaPricesRequestSchema,
    answer: z.union([AgentNinjaPricesAnswerSchema, AgentNinjaPricesPoe2AnswerSchema]),
    // The peer depends on the game: the door answers not-served for the game whose reader is absent.
    peer: null,
    run: async (request: AgentNinjaPricesRequest, signal: AbortSignal) =>
      readAgentNinja(ninjaDepsOf(parts, cache), request, signal),
  } as const;
};

export const registerNinjaRoute = (scoped: Scoped, door: ReturnType<typeof ninjaDoorOf>): void => {
  serveBodyDoor(scoped, door);
};
