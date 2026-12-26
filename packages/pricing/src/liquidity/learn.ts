// S13 R4-R10: the pure learner of one rung: its key, its ratio, the outlier verdict, the EWMA and the re-base.
import type { PriceRung } from '@exile-workbench/contracts';
import { median, outlierVerdict } from './outlier.ts';

/** The row the learner folds into, declared by shape (the same members as `LiquidityRow` in `types.ts`). */
type LearnRow = { readonly ewma: number; readonly samples: number };

/** The rung members the learner reads, `droppedKey` the value key when the walk knew one. */
export type LearnRung = Pick<PriceRung, 'droppedId' | 'totalBefore' | 'totalAfter'> & {
  readonly droppedKey?: string;
};

/** What the op reads for the key: the accepted history (oldest first), the trailing rejected run and the row. */
export type LearnInput = {
  readonly history: readonly number[];
  readonly trailing: readonly number[];
  readonly row: LearnRow | null;
};

export type LearnStep =
  | { readonly kind: 'skip'; readonly why: 'zero-zero' | 'no-key' }
  | { readonly kind: 'accept'; readonly ratio: number; readonly row: LearnRow }
  | {
      readonly kind: 'reject';
      readonly ratio: number;
      readonly median: number;
      readonly run: number;
    }
  | {
      readonly kind: 'rebase';
      readonly ratio: number;
      readonly row: LearnRow;
      readonly run: number;
    };

/** E-S13-11: the op reads the key's newest 200 accepted ratios. */
export const HISTORY_WINDOW = 200;
// R7, `PgArchiveStore.Writes.cs:260-270`: the old upsert's literals, 0.7 old and 0.3 new.
const EWMA_KEEP = 0.7;
const EWMA_NEW = 0.3;
/** R8: the third rejected sample in a row re-bases the row on the run. */
const REBASE_RUN = 3;

/** R4: `droppedKey` when present and non-empty, else `droppedId`, null when that is empty. */
export const rungKeyOf = (rung: LearnRung): string | null => {
  if (rung.droppedKey !== undefined && rung.droppedKey !== '') {
    return rung.droppedKey;
  }
  return rung.droppedId === '' ? null : rung.droppedId;
};

/** R5: null on a 0 to 0 rung, else `(totalAfter + 1) / (totalBefore + 1)`. */
const rungRatio = (rung: LearnRung): number | null =>
  rung.totalBefore === 0 && rung.totalAfter === 0
    ? null
    : (rung.totalAfter + 1) / (rung.totalBefore + 1);

/** R6-R8: one rung's step against the key's stored state. */
export const learnRung = (input: LearnInput, rung: LearnRung): LearnStep => {
  if (rungKeyOf(rung) === null) {
    return { kind: 'skip', why: 'no-key' };
  }
  const ratio = rungRatio(rung);
  if (ratio === null) {
    return { kind: 'skip', why: 'zero-zero' };
  }
  const verdict = outlierVerdict(input.history, ratio);
  if (!verdict.outlier) {
    const row =
      input.row === null
        ? { ewma: ratio, samples: 1 }
        : {
            ewma: EWMA_KEEP * input.row.ewma + EWMA_NEW * ratio,
            samples: input.row.samples + 1,
          };
    return { kind: 'accept', ratio, row };
  }
  const run = input.trailing.length + 1;
  if (run >= REBASE_RUN) {
    const ratios = [...input.trailing, ratio];
    return { kind: 'rebase', ratio, row: { ewma: median(ratios), samples: run }, run };
  }
  return { kind: 'reject', ratio, median: verdict.median, run };
};
