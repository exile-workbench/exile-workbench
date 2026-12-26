// A partial ask (a rare or magic copy priced without the modifier lines the game data
// maps to no stat): the ask's ignored lines from game data's outcome, its answer marked partial, and its row.
import {
  toPriceAnswer,
  type PriceAnswer,
  type PriceAnswerContext,
  type PriceRun,
  type Result,
  type Shown,
  type Spend,
} from '@exile-workbench/contracts';
import type { Rung0Outcome } from '@exile-workbench/game-data';
import { isTrash, type PricingInput } from '@exile-workbench/pricing';

/** A partial ask's refusal reason: its row is the very row the copy wrote before it priced. */
const PARTIAL_ROW = 'unmapped-lines';

type Refused = {
  readonly kind: string;
  readonly spend?: Spend;
  readonly steps?: PriceRun['steps'];
};
type RefusedRow = {
  readonly reason: string;
  readonly spend?: Spend;
  readonly steps?: PriceRun['steps'];
  readonly rung0Hash: string;
};

/** The refused row of a run: the pricing run's refusal as before, or a partial run's (its spend and steps, today's refusal reason). */
export const refusedRowOf = <E extends Refused>(
  ran: Result<PriceRun, E>,
  rung0Hash: string,
): RefusedRow =>
  ran.ok
    ? { reason: PARTIAL_ROW, spend: ran.value.spend, steps: ran.value.steps, rung0Hash }
    : { ...ran.error, reason: ran.error.kind, rung0Hash };

/** The PaidAsk member of a built input: the warnings of the lines the price ignores, none on a full copy. */
export const ignoredOf = (
  built: Extract<Rung0Outcome, { readonly kind: 'input' }>,
): { readonly ignored?: readonly string[] } =>
  built.partial === undefined ? {} : { ignored: built.partial.warnings };

/**
 * An uncached answer of a run, marked partial when the ask ignored lines. A partial price can be far too low, so it
 * never calls the item trash.
 */
export const freshAnswer = (
  run: PriceRun,
  shown: Shown,
  { input, ignored }: { readonly input: PricingInput; readonly ignored?: readonly string[] },
): PriceAnswer => {
  const fresh = { cached: false, ageMinutes: 0, shown } as const;
  return ignored === undefined
    ? toPriceAnswer(run, { ...fresh, trash: isTrash(run, input) })
    : { ...toPriceAnswer(run, fresh), partial: true };
};

/** The cached answer a stored run repeats; it is never partial, such an answer is no stored run. */
export const repeatedAnswer = (
  run: PriceRun,
  from: Omit<PriceAnswerContext, 'cached' | 'trash'>,
  input: PricingInput,
): PriceAnswer => toPriceAnswer(run, { ...from, cached: true, trash: isTrash(run, input) });
