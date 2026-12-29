// The market-watch source pick: the newest stored run a replay may resend byte for byte, else a cold start.
import {
  parseJson,
  PRICE_RUN_VERSION,
  PriceRunSchema,
  type PriceRun,
} from '@exile-workbench/contracts';
import { isCoarseRoll } from '@exile-workbench/contracts/coarse-roll';

/** The price_checks columns the pick reads, structural over the store's CheckRow. */
export type SourceRow = {
  readonly id: number;
  /** Epoch ms. */
  readonly ts: number;
  readonly kind: string;
  readonly answerV: number | null;
  readonly answer: string | null;
  readonly itemText: string;
  readonly itemHash: string;
  readonly rung0Hash: string | null;
  readonly category: string | null;
  readonly rulesV: number | null;
};

export type SourcePick =
  | { readonly kind: 'replay'; readonly row: SourceRow; readonly run: PriceRun }
  | { readonly kind: 'cold-start' };

/** `run` is the ladder (cold start), `reprice` a replay this module wrote. A cache hit `replay` holds no new market. */
const SOURCE_KINDS: readonly string[] = ['run', 'reprice'] as const;

/**
 * From here a fractured line is searched by its own id: an older run of a fractured item
 * asked for ordinary ones, and a replay would keep asking that. The day after the install, so none slips through.
 */
const FRACTURED_SEARCHED_FROM_MS = 1_798_070_400_000; // 24.12.2026 00:00 UTC

const isBeforeFractured = (row: SourceRow): boolean =>
  row.ts < FRACTURED_SEARCHED_FROM_MS && /\bfractured\b/iu.test(row.itemText);

/**
 * From here a run holds a small whole roll itself or names what it asked for in `lowerRolls`. An older one
 * asked +2 from +1 and did not say so, and a replay would keep asking that. The day after the install, as above.
 */
const LOWER_ROLLS_SAID_FROM_MS = 1_798_243_200_000; // 26.12.2026 00:00 UTC

/** Its lines print `#` for the roll, so any min one step under a small whole roll counts, one that was the roll too. */
const mayHideLowerRoll = (row: SourceRow, { modVector, lowerRolls }: PriceRun): boolean =>
  row.ts < LOWER_ROLLS_SAID_FROM_MS &&
  lowerRolls === undefined &&
  modVector.some(({ min }) => min !== null && isCoarseRoll({ roll: min + 1, dp: false }));

/**
 * From this rules version a PoE2 rare jewel is priced by its best subset. An older run's query came of the old ladder, and
 * a replay would keep asking that and store it as the new rule's.
 */
const BEST_SUBSET_RULES_V = 4;

/** The item text is the game's copy or the trade site's JSON. */
const isBeforeBestSubset = (row: SourceRow, { game }: PriceRun): boolean =>
  game === 'poe2' &&
  row.category === 'Jewel' &&
  (row.rulesV ?? 0) < BEST_SUBSET_RULES_V &&
  /\bRarity(?:: |":\s*")Rare\b/iu.test(row.itemText);

const runOf = (row: SourceRow): PriceRun | null => {
  if (
    !SOURCE_KINDS.includes(row.kind) ||
    row.answerV !== PRICE_RUN_VERSION ||
    row.answer === null ||
    isBeforeFractured(row)
  ) {
    return null;
  }
  // An unreadable answer is no source.
  const parsed = parseJson(row.answer, PriceRunSchema, 'PriceRun');
  if (!parsed.ok) {
    return null;
  }
  const run = parsed.value;
  if (run.queryBody === null || (run.status !== 'ok' && run.status !== 'insufficient_data')) {
    return null;
  }
  // A floor answer or an applied strict anchor priced another request than the stored body.
  if (run.floor !== null || run.strictAnchor?.applied === true) {
    return null;
  }
  return mayHideLowerRoll(row, run) || isBeforeBestSubset(row, run) ? null : run;
};

/** `rows` are the listing's linked rows, newest first. */
export const pickSource = (rows: readonly SourceRow[]): SourcePick => {
  for (const row of rows) {
    const run = runOf(row);
    if (run !== null) {
      return { kind: 'replay', row, run };
    }
  }
  return { kind: 'cold-start' };
};
