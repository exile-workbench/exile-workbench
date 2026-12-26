// The score chance gives a grade (S18 R33): the same score over shuffled labels, seeded, so one set of pairs always prints one report.

/** The `shuffle` member of a truth rule. */
export type ShuffleRule = {
  readonly runs: number;
  readonly seed: number;
  /** A grade is decided when less than this share of the shuffles scores at least the real score. */
  readonly maxShare: number;
};

export type Chance = {
  readonly score: number;
  /** The mean score of the shuffles. */
  readonly shuffled: number;
  /** The share of the shuffles that score at least `score`. */
  readonly shuffledAtLeast: number;
};

export type Rng = () => number;

// Park-Miller's constants: every product stays under 2^53, so the sequence is exact in a double.
const MODULUS = 2_147_483_647;
const MULTIPLIER = 48_271;

/** The largest seed the generator takes. */
export const MAX_SEED: number = MODULUS - 1;

const seeded = (seed: number): Rng => {
  const state = { s: seed };
  return () => {
    state.s = (state.s * MULTIPLIER) % MODULUS;
    return (state.s - 1) / MODULUS;
  };
};

export const shuffledOf = <T>(xs: readonly T[], rng: Rng): readonly T[] =>
  xs
    .map((x) => ({ x, key: rng() }))
    .toSorted((a, b) => a.key - b.key)
    .map((e) => e.x);

// A shuffle that lands on the real labels sums them in another order: float noise is no lower score.
const NOISE = 1e-9;

/** `shuffledScore` answers the score of one shuffle drawn from the generator it is handed. */
export const chanceOf = (
  score: number,
  shuffledScore: (rng: Rng) => number,
  rule: ShuffleRule,
): Chance => {
  const rng = seeded(rule.seed);
  const scores = Array.from({ length: rule.runs }, () => shuffledScore(rng));
  return {
    score,
    shuffled: scores.reduce((sum, s) => sum + s, 0) / rule.runs,
    shuffledAtLeast: scores.filter((s) => s >= score - NOISE).length / rule.runs,
  };
};

export const beatsChance = (chance: Chance, rule: ShuffleRule): boolean =>
  chance.shuffledAtLeast < rule.maxShare;
