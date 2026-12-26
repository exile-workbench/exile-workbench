// The item names of the currencies a few sellers ask in (S4 R50): the game's own names over the trade tags of an answer's
// `fewAsks`. The stored run keeps the tags, so each answer is named as it leaves.
import type { PriceAnswer, Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';

/** The answer with each ask's currency named; a tag the game data has no name for, or no game data, leaves the tag alone. */
export const withAskNames = <E>(
  answered: Result<PriceAnswer, E>,
  gameData: Result<Pick<GameData, 'tradeTagToRefName'>, string> | undefined,
): Result<PriceAnswer, E> => {
  if (!answered.ok || answered.value.fewAsks === undefined || gameData?.ok !== true) {
    return answered;
  }
  const names = gameData.value.tradeTagToRefName();
  const fewAsks = answered.value.fewAsks.map((ask) => {
    const name = names.get(ask.currency);
    return name === undefined ? ask : { ...ask, name };
  });
  return { ok: true, value: { ...answered.value, fewAsks } };
};
