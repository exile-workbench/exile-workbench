// The market's port over the daemon's own parts: the peer `agentDoors`, the item copy writer and
// the item names. marketPortOf. Nothing here sends: a door does, through the bank.
import type { AgentSearchAnswer, Game, Spend } from '@exile-workbench/contracts';
import type {
  MarketAnswer,
  MarketCall,
  MarketPort,
  MarketRefusal,
  PriceAsk,
} from '@exile-workbench/pob';
import { itemCopyOf, toAgentAnswer, type AgentDoorOutcome } from '@exile-workbench/trade';
import type { BaseContext, Peers } from '../../define-module.ts';
import { copyItemOf } from './copy-item.ts';

/** The doors of the peer the market asks; it has more. */
export type MarketDoors = Pick<
  NonNullable<Peers['agentDoors']>,
  'search' | 'price' | 'rates' | 'ninja' | 'itemFilters'
>;
type PortContext = Pick<
  BaseContext,
  'leagueOf' | 'gameData' | 'gameDataOf' | 'daemon' | 'ownAccounts'
> & {
  readonly peers: { readonly agentDoors?: MarketDoors };
};
type FormRequest = Extract<Parameters<MarketDoors['price']>[0], { readonly form: unknown }>;
type Failure = Extract<AgentDoorOutcome<unknown>, { readonly ok: false }>['failure'];

const NOTHING: Spend = { searches: 0, fetches: 0 } as const;

const partOff = (part: string, spend = NOTHING): MarketRefusal => ({
  ok: false,
  kind: 'part-off',
  text: `the daemon's part ${part} is off`,
  retryAfterS: null,
  spend,
});

/** What GGG itself refused, in words; null for every other failure. */
const gggText = (failure: Failure): string | null => {
  switch (failure.kind) {
    case 'ggg-429':
      return `GGG refused: too many requests, wait ${String(failure.retryAfterSec)} seconds`;
    case 'no-session':
      return 'GGG refused: there is no trade session, log in again';
    case 'session-refused':
      return `GGG refused the trade session (${String(failure.status)}): log in again`;
    case 'trade-error':
      return `GGG refused: ${failure.message}`;
    case 'egress':
    case 'upstream-refused':
      return `GGG gave no answer: ${failure.what}`;
    case 'bank-refused':
    case 'one-sender':
    case 'store-closed':
    case 'no-league':
    case 'stopping':
    case 'deadline':
    case 'agent-cap':
    case 'not-served':
    case 'bad-request':
    case 'not-found':
    case 'private':
    case 'unavailable':
      return null;
  }
};

/** The part the failure says is off: the price door reads a trade module that is off as a session that is not there. */
const offPartOf = (ctx: PortContext, failure: Failure): string | null => {
  if (failure.kind === 'not-served') {
    return failure.peer;
  }
  const trade = ctx.daemon.view().modules.find(({ name }) => name === 'trade');
  return failure.kind === 'no-session' && trade?.state !== 'ready' ? 'trade' : null;
};

/** The PoE2 price door says "no league" and "the store is closed" by one kind, so the league is asked for itself. */
const isNoLeague = (ctx: PortContext, game: Game, { kind }: Failure): boolean =>
  kind === 'no-league' || (kind === 'unavailable' && (ctx.leagueOf?.(game) ?? null) === null);

/** A failure of neither a part nor a league: whose it is, its text and its wait. */
const refusedBy = (failure: Failure, spend: Spend): MarketRefusal => {
  const { error, retryAfterSec = null } = toAgentAnswer(failure).body;
  const said = { ok: false, retryAfterS: retryAfterSec, spend } as const;
  if (failure.kind === 'bank-refused' && retryAfterSec !== null) {
    const text = `the bank says wait ${String(retryAfterSec)} seconds`;
    return { ...said, kind: 'bank', text, retryAfterS: retryAfterSec };
  }
  const ggg = gggText(failure);
  return ggg === null
    ? { ...said, kind: 'other', text: error }
    : { ...said, kind: 'ggg', text: ggg };
};

/** One of the four texts, or the door's own words. */
const refusalOf = (
  ctx: PortContext,
  game: Game,
  { failure, spend = NOTHING }: { readonly failure: Failure; readonly spend?: Spend },
): MarketRefusal => {
  const part = offPartOf(ctx, failure);
  if (part !== null) {
    return partOff(part, spend);
  }
  return isNoLeague(ctx, game, failure)
    ? { ok: false, kind: 'no-league', text: 'no league is set', retryAfterS: null, spend }
    : refusedBy(failure, spend);
};

/** Whether the door says what the call paid. A price run its caller left says nothing, and that is no zero. */
const saysSpend = (outcome: AgentDoorOutcome<object>): boolean =>
  outcome.ok ? 'spend' in outcome.answer : outcome.spend !== undefined;

/** One door as a function of the port. A door that throws has a bug: the call rejects with it. */
const doorCall =
  <Ask extends { readonly game: Game }, Answer extends { readonly ok: true }>(
    ctx: PortContext,
    ask: (
      doors: MarketDoors,
      wanted: Ask,
      signal: AbortSignal,
    ) => Promise<AgentDoorOutcome<Answer>>,
  ): MarketCall<Ask, Answer> =>
  async (wanted, signal): Promise<MarketAnswer<Answer>> => {
    signal.throwIfAborted();
    const doors = ctx.peers.agentDoors;
    if (doors === undefined) {
      return partOff('agent');
    }
    const outcome = await ask(doors, wanted, signal);
    if (!saysSpend(outcome)) {
      signal.throwIfAborted();
    }
    return outcome.ok ? outcome.answer : refusalOf(ctx, wanted.game, outcome);
  };

/** The answer without the listings of these accounts, which are not counted either. */
const withoutSellers = (
  answer: AgentSearchAnswer,
  accounts: readonly string[],
): AgentSearchAnswer => {
  const { total, idsAvailable } = answer;
  const listings = answer.listings.filter(
    ({ seller }) => seller === null || seller === '' || !accounts.includes(seller),
  );
  const left = answer.listings.length - listings.length;
  return {
    ...answer,
    ...{ listings, idsAvailable: idsAvailable - left },
    total: total === null ? null : total - left,
  };
};

/** A listing goes as the row it was fetched in, its own id left out of the asks that are counted. */
const formOf = (form: PriceAsk['form']): Pick<FormRequest, 'form' | 'excludeListingIds'> => {
  if (form.kind === 'text') {
    return { form: { kind: 'itemText', itemText: form.itemText } };
  }
  const { listingId, item } = form;
  return {
    form: {
      kind: 'json',
      item: { shape: 'trade2', listing: { id: listingId, listing: {}, item } },
    },
    excludeListingIds: [listingId],
  };
};

const namesOf =
  (ctx: PortContext): MarketPort['names'] =>
  async ({ game }, signal) => {
    signal.throwIfAborted();
    const loaded = ctx.gameDataOf?.(game) ?? (game === 'poe2' ? ctx.gameData : undefined);
    const names = loaded?.ok === true ? loaded.value.itemNames?.() : undefined;
    return Promise.resolve(
      names === undefined ? partOff('game-data') : ({ ok: true, names } as const),
    );
  };

const itemCopy: MarketPort['itemCopy'] = async (ask, signal) => {
  signal.throwIfAborted();
  const item = copyItemOf(ask);
  const written = item.ok ? itemCopyOf(item.value) : item;
  return Promise.resolve(
    written.ok
      ? { ok: true, text: written.value }
      : {
          ok: false,
          kind: 'other',
          text: `no item copy: ${written.error}`,
          retryAfterS: null,
          spend: NOTHING,
        },
  );
};

/** The peers are read at each call, so a module that is not there is seen as it is then. */
export const marketPortOf = (ctx: PortContext): MarketPort => ({
  search: doorCall(ctx, async (doors, { leaveOutOwn, ...ask }, signal) => {
    const found = await doors.search(ask, signal);
    return found.ok && leaveOutOwn === true
      ? { ...found, answer: withoutSellers(found.answer, ctx.ownAccounts()) }
      : found;
  }),
  price: doorCall(ctx, async (doors, { form, ...ask }, signal) =>
    doors.price({ ...ask, ...formOf(form) }, signal),
  ),
  // The door's query names the game alone: a read of stored rates has no archive line to put a purpose in.
  rates: doorCall(ctx, async (doors, { game }, signal) => doors.rates({ game }, signal)),
  ninja: doorCall(ctx, async (doors, ask, signal) => doors.ninja(ask, signal)),
  itemFilters: doorCall(ctx, async (doors, ask, signal) => doors.itemFilters(ask, signal)),
  itemCopy,
  names: namesOf(ctx),
});
