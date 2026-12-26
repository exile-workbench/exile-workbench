// The decision over one screen's lines (S39 R14): the reward list first in PoE2, the card under the cursor first in PoE1, the other one second: decideScreen.
import type { Game } from '@exile-workbench/contracts';
import { decideCard, type Screen } from './card.ts';
import type { ItemDecision, ListDecision, NotSure } from './decision.ts';
import { decideList } from './list.ts';
import type { NameIndex } from './name-index.ts';

type Decision = ItemDecision | ListDecision | NotSure;

/** The reason of the finder that saw something; with nothing seen, the reason of the game's own screen. */
const refusalOf = (first: NotSure, second: NotSure): NotSure =>
  first.reason === 'no-list' && second.reason !== 'no-card' ? second : first;

export const decideScreen = (game: Game, screen: Screen, index: NameIndex): Decision => {
  const finders = { card: () => decideCard(screen, index), list: () => decideList(screen, index) };
  const [own, other] =
    game === 'poe2'
      ? ([finders.list, finders.card] as const)
      : ([finders.card, finders.list] as const);
  const first = own();
  if (first.kind !== 'not-sure') {
    return first;
  }
  // Only after a refusal: the card's finder looks up every line of the screen, and the daemon waits for it.
  const second = other();
  return second.kind === 'not-sure' ? refusalOf(first, second) : second;
};
