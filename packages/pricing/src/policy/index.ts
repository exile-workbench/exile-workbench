// policyOf (S23 R17): the run's LadderPolicy by `PricingInput.game`, a lookup, never a branch in the walk.
import type { Game } from '@exile-workbench/contracts';
import { poe1Policy } from './poe1.ts';
import { poe2Policy } from './poe2.ts';
import type { LadderPolicy } from './types.ts';

const POLICIES: Readonly<Record<Game, LadderPolicy>> = {
  poe1: poe1Policy,
  poe2: poe2Policy,
} as const;

export const policyOf = (game: Game): LadderPolicy => POLICIES[game];
