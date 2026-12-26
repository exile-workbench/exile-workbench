// S34 R19 (Adapter): the agent price door's ask over the price module's own paid asks, one per game: the form built
// by the game's data as POST /price builds it, then the SAME paid ask (one cache, one flight with the overlay) with the
// agent's call options; a refusal before the run is recorded as the overlay's is. agentPriceAsk.
import type { Game, LeagueId, PriceAnswer, Result } from '@exile-workbench/contracts';
import type { GameData, TradeOptions } from '@exile-workbench/game-data';
import type { AgentPriceDeps } from '@exile-workbench/trade';
import { passLineOf } from '../../pass-line.ts';
import { paidOrPass } from './if-no-market.ts';
import { keyOf, type AgentAsk } from './agent-ask.ts';
import { HUNG_UP, recordRefused, type AskCall, type PaidAsk, type Recorder } from './ask.ts';
import { refusalReply, type RefusalReply } from './refusal.ts';
import type { PriceRouteDeps } from './route.ts';

type AgentAskOf = Parameters<AgentPriceDeps['ask']>[0];
type Ran = Awaited<ReturnType<AgentPriceDeps['ask']>>;
type Built = ReturnType<GameData['buildInput']>;

/** One game's parts: its data, the published trade options, its store's recorder (null = no store) and paid ask. */
type AgentPriceGame = {
  readonly gameData: Result<GameData, string>;
  readonly trade: () => TradeOptions;
  readonly record: Recorder | null;
  readonly paid: (ask: PaidAsk) => Promise<Result<PriceAnswer, RefusalReply | typeof HUNG_UP>>;
  /** S19 D18: the PoE2 pass an untagged item is priced off; absent = PoE1, whose table tags its own. */
  readonly ninja?: PriceRouteDeps['ninja'];
  /** The unit the run's `shown` is in; the agent answer drops `shown`, so any unit of the game. */
  readonly unit: PaidAsk['unit'];
};

const AGENT = { priority: 'agent', tradeOrigin: 'agent-price' } as const;
const CHARACTER_FORM = 'item.shape "character" is not priced by this build: send itemText';
const CANDIDATES =
  'an unidentified unique with several candidates is not priced through the agent door';

/** The row's item text: the ask's text, or the JSON form as sent (its hash keys the row, never the cache). */
const textOf = (ask: AgentAskOf): string =>
  ask.form.kind === 'itemText' ? ask.form.itemText : JSON.stringify(ask.form.item);

const builtOf = (data: GameData, ask: AgentAskOf, game: AgentPriceGame): Built => {
  const league: LeagueId = ask.league;
  const common = { league, trade: game.trade(), passLine: passLineOf(game.ninja, league) };
  if (ask.form.kind === 'itemText') {
    return data.buildInput({ itemText: ask.form.itemText, unidUnique: null, ...common });
  }
  return ask.form.item.shape === 'trade2'
    ? data.buildListingInput({ listing: ask.form.item.listing, ...common })
    : { ok: false, error: { reason: 'not-ported', error: CHARACTER_FORM } };
};

/** The games' parts read from POST /price's own deps: the same paid asks, game data, trade options and stores. */
export const agentPriceOf = (route: PriceRouteDeps): AgentPriceDeps['ask'] => {
  const { poe1 } = route;
  return agentPriceAsk({
    poe2: {
      gameData: route.gameData,
      trade: route.trade,
      record: { recordAsk: route.recordAsk, nowMs: route.nowMs },
      paid: route.paid,
      ninja: route.ninja,
      unit: 'exalted',
    },
    poe1: {
      gameData: poe1?.gameData ?? { ok: false, error: 'no PoE1 game data' },
      trade: route.trade,
      record:
        poe1?.store.ok === true
          ? { recordAsk: poe1.store.value.recordAsk, nowMs: poe1.nowMs }
          : null,
      paid: poe1?.paid ?? route.paid,
      unit: 'chaos',
    },
  });
};

type Priced = Extract<Built, { readonly ok: true }>['value'] & { readonly kind: 'input' };

/** The game data's rung-0 input of the ask, or its refusal (unique candidates are not priced here). */
const inputOf = (game: AgentPriceGame, ask: AgentAskOf): Result<Priced, RefusalReply> => {
  if (!game.gameData.ok) {
    return { ok: false, error: refusalReply('upstream', game.gameData.error) };
  }
  const built = builtOf(game.gameData.value, ask, game);
  if (!built.ok) {
    return { ok: false, error: refusalReply(built.error.reason, built.error.error) };
  }
  return built.value.kind === 'input'
    ? { ok: true, value: built.value }
    : { ok: false, error: refusalReply('not-ported', CANDIDATES) };
};

const optionsOf = ({ maxAgeMinutes, maxSearches }: AgentAskOf): AgentAsk => ({
  ...AGENT,
  maxAgeMinutes,
  ...(maxSearches === undefined ? {} : { maxSearches }),
});

/** S34 R19: the door's `ask` over the games' paid asks. */
const agentPriceAsk =
  (games: Readonly<Record<Game, AgentPriceGame>>): AgentPriceDeps['ask'] =>
  async (ask, signal): Promise<Ran> => {
    const game = games[ask.game];
    const call: AskCall = { itemText: textOf(ask), league: ask.league, origin: 'agent' };
    const { record } = game;
    if (record === null) {
      return {
        ok: false,
        error: refusalReply('store-unavailable', 'the store is unavailable').body,
      };
    }
    const priced = inputOf(game, ask);
    if (!priced.ok) {
      // A refusal before the run is recorded as POST /price records it.
      await recordRefused(record, call, { reason: priced.error.body.reason });
      return { ok: false, error: priced.error.body };
    }
    const { input } = priced.value;
    const excludeListingIds = [...input.excludeListingIds, ...ask.excludeListingIds];
    const built = {
      ...priced.value,
      input: { ...input, excludeListingIds },
      rung0Hash: keyOf(priced.value.rung0Hash, { ...ask, excludeListingIds }),
    };
    const answered = await paidOrPass(game.paid, built, {
      ...call,
      league: ask.league,
      unit: game.unit,
      refresh: false,
      gone: signal,
      agent: optionsOf(ask),
    });
    if (answered.ok) {
      return answered;
    }
    // A caller gone (its deadline or hang-up) reads no answer: the door has answered already.
    return {
      ok: false,
      error:
        answered.error === HUNG_UP
          ? refusalReply('stopping', 'the agent call ended').body
          : answered.error.body,
    };
  };
