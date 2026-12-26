// One stored run row as the learner reads it, shared by the drain and the rebuild, and the one learner
// the daemon hands the store.
import { z } from 'zod';
import { parseJson, PRICE_RUN_VERSION, PriceRungSchema } from '@exile-workbench/contracts';
import { learnRung, rungKeyOf } from '@exile-workbench/pricing';
import type { ConsumeEntry, LearnRun, StoreLearner, UnconsumedRun } from '@exile-workbench/store';

/**
 * The learner reads only `rungs`, so every `answer_v` whose rung shape
 * is unchanged is readable. A bump of `PRICE_RUN_VERSION` keeps the earlier value here when rungs do not move.
 */
const RUNG_READABLE_VERSIONS = [PRICE_RUN_VERSION] as const;

const RungsSchema = z.array(PriceRungSchema);

type Parsed =
  | { readonly kind: 'learn'; readonly run: LearnRun }
  | { readonly kind: 'consume'; readonly entry: Omit<ConsumeEntry, 'gen'> };

const unreadable = (row: UnconsumedRun, detail: string): Parsed => ({
  kind: 'consume',
  entry: { checkId: row.id, kind: 'unreadable', detail },
});

/** The origins of background runs. `market-watch` is the repricer's row origin (market-watch/replay-pass.ts), `market-watch-poe1` the PoE1 job's. */
const BACKGROUND_ORIGINS = ['background', 'market-watch', 'market-watch-poe1'] as const;

/** A background run is skipped, an unreadable version or rung list is consumed unreadable, else it learns. */
export const parseRun = (row: UnconsumedRun): Parsed => {
  if (BACKGROUND_ORIGINS.some((origin) => origin === row.origin)) {
    return { kind: 'consume', entry: { checkId: row.id, kind: 'skipped', detail: 'background' } };
  }
  if (row.answerV === null || !RUNG_READABLE_VERSIONS.some((v) => v === row.answerV)) {
    return unreadable(row, `answer_v ${String(row.answerV)} is not a readable PriceRun version`);
  }
  if (row.league === null) {
    return unreadable(row, 'no league');
  }
  if (row.rungs === null) {
    return unreadable(row, 'the answer holds no rungs');
  }
  const rungs = parseJson(row.rungs, RungsSchema, 'PriceRung[]');
  if (!rungs.ok) {
    return unreadable(
      row,
      `rungs refused: ${rungs.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  // The old PoE2 learner wrote a run with no category under ''.
  return {
    kind: 'learn',
    run: {
      checkId: row.id,
      ts: row.ts,
      league: row.league,
      category: row.category ?? '',
      rungs: rungs.value,
    },
  };
};

/** The pure learner of `@exile-workbench/pricing`, by shape the store's `StoreLearner`. */
export const STORE_LEARNER = { keyOf: rungKeyOf, learn: learnRung } as const satisfies StoreLearner;
