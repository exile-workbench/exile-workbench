// R13: a rolled min lowered by a soften step, and the step tables each dial path reads.
import { STEPS_EMPTY, STEPS_IDENTITY, STEPS_THIN } from '../constants.ts';

/** The dial paths that soften: `empty` and `identity` (R13), `thin` (R16). */
export type SoftenPath = 'empty' | 'thin' | 'identity';

/** One rolled min to soften: `dp` marks a decimal roll. */
type SoftenInput = {
  readonly min: number;
  readonly dp: boolean;
  readonly step: number;
};

/**
 * The min softened by `step`, measured from the original min: null for step 0 (presence only),
 * else `floor(min * f * s) / s` with `f = step` for `min >= 0`, `f = 2 - step` below 0, `s = 100`
 * for a decimal roll and 1 otherwise. The operation order is R13's, so the fixtures hold with ===.
 */
export const softened = ({ min, dp, step }: SoftenInput): number | null => {
  if (step === 0) {
    return null;
  }
  const factor = min < 0 ? 2 - step : step;
  const scale = dp ? 100 : 1;
  return Math.floor(min * factor * scale) / scale;
};

/** The soften steps of one dial path, in walk order. */
export const softenSteps = (path: SoftenPath): readonly number[] => {
  switch (path) {
    case 'empty':
      return STEPS_EMPTY;
    case 'thin':
      return STEPS_THIN;
    case 'identity':
      return STEPS_IDENTITY;
  }
};
