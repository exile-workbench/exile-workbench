// S19 D18: what the league's newest servable poe.ninja pass holds for a name, for game-data's `passLine`: the PoE2 price
// doors and the market watch ask through it, so an item a new league adds is priced with no data update: passLineOf.
import type { LeagueId } from '@exile-workbench/contracts';
import { passLineState, type PassLine } from '@exile-workbench/pricing';
import type { Peers } from './define-module.ts';

/** The view is read only when a name is asked: a copy with an exchange tag, and gear, ask none. */
export const passLineOf =
  (ninja: Peers['ninja'], league: LeagueId): ((name: string) => PassLine) =>
  (name) =>
    ninja === undefined ? 'none' : passLineState(ninja.view(league), name);
