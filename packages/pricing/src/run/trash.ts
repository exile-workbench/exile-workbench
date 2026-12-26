// S24 R29: whether a priced run is trash, not worth the time to list (`old: price-suggest/PriceSuggestPanel.vue:809-818`).
import type { PriceRun } from '@exile-workbench/contracts';
import { policyOf } from '../policy/index.ts';
import type { PricingInput } from '../types.ts';

type TrashInput = Pick<PricingInput, 'game'> & {
  readonly item: Pick<PricingInput['item'], 'stackSize'>;
};

/**
 * The band's low at or under the game's ceiling. A stackable is exempt: its price is one unit's, and a full stack is
 * not trash.
 */
export const isTrash = (run: Pick<PriceRun, 'status' | 'band'>, input: TrashInput): boolean => {
  const ceiling = policyOf(input.game).trashMaxChaos;
  return (
    ceiling !== null &&
    run.status !== 'insufficient_data' &&
    run.band !== null &&
    input.item.stackSize === null &&
    run.band.low <= ceiling
  );
};
