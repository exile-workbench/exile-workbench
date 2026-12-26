// The PoE1 Economy (S31 R9): the newest stored ninja-poe1 pass as Economy lines, the index held per pass id, its answer for
// one query: createPoe1Economy.
import {
  CurrencyIdSchema,
  NinjaPoe1DenseSchema,
  parseJson,
  type EconomyAnswer,
  type EconomyQuery,
  type LeagueId,
  type NinjaPoe1Line,
} from '@exile-workbench/contracts';
import type { StoredDense } from '../../define-module.ts';
import {
  categoriesOf,
  emptyAnswer,
  fillEconomy,
  keyOf,
  last7Of,
  type EconomyIndex,
} from './hub-economy-index.ts';

/** The row schema's longest series. */
const SERIES_MAX = 200;

/** PoE1's pass carries no exalted rate (S23 R27). */
type Poe1EconomyIndex = Omit<EconomyIndex, 'exaltedChaos'>;
type Line = EconomyIndex['lines'][number];

export type Poe1EconomySource = {
  readonly latest: (league: LeagueId) => StoredDense | null;
  readonly league: () => LeagueId | null;
};

const lineOf = (
  category: string,
  { name, variant, chaos, graph }: NinjaPoe1Line,
  divineChaos: number,
): Line => {
  const series = (graph ?? []).slice(-SERIES_MAX);
  return {
    category,
    name,
    variant: variant ?? null,
    divines: chaos / divineChaos,
    chaos,
    // The dense pass carries no listing count (D-S31-3).
    thin: false,
    series,
    last7Pct: last7Of(series),
  };
};

/** Every block's lines with a price, the pricer's and the rest (S31 R9, D24), the first line of a key wins (S15c R4). */
const linesOf = (stored: StoredDense, divineChaos: number): readonly Line[] | null => {
  const parsed = parseJson(stored.body, NinjaPoe1DenseSchema, 'NinjaPoe1Dense');
  if (!parsed.ok) {
    return null;
  }
  const lines = parsed.value.itemOverviews.flatMap((block) =>
    block.lines
      .filter((line) => line.chaos > 0)
      .map((line) => lineOf(block.type, line, divineChaos)),
  );
  const first = new Map(lines.toReversed().map((line) => [keyOf(line), line]));
  return lines.filter((line) => first.get(keyOf(line)) === line);
};

/** Null: the pass has no divine rate or its body does not read. */
const indexOf = (stored: StoredDense): Poe1EconomyIndex | null => {
  const divineChaos = stored.pass.rates?.rateOf(CurrencyIdSchema.parse('divine')) ?? 0;
  const lines = divineChaos > 0 ? linesOf(stored, divineChaos) : null;
  return lines === null ? null : { lines, categories: categoriesOf(lines), divineChaos };
};

/** The PoE1 answer for one query over the source of that request; the held index lives in this closure. */
export const createPoe1Economy = (): ((
  source: Poe1EconomySource,
  query: EconomyQuery,
) => EconomyAnswer) => {
  let held: { readonly id: number; readonly index: Poe1EconomyIndex | null } | null = null;
  const indexFor = (stored: StoredDense): Poe1EconomyIndex | null => {
    if (held?.id !== stored.id) {
      held = { id: stored.id, index: indexOf(stored) };
    }
    return held.index;
  };
  return (source, query) => {
    const league = source.league();
    if (league === null) {
      return emptyAnswer(null, 'no-league');
    }
    const stored = source.latest(league);
    if (stored === null) {
      return emptyAnswer(league, 'no-pass');
    }
    const index = indexFor(stored);
    if (index === null) {
      return emptyAnswer(league, 'unreadable');
    }
    return {
      ok: true,
      league,
      state: 'ready',
      pass: { id: stored.id, ts: stored.ts, downloadedMs: stored.pass.downloadedMs },
      divineChaos: index.divineChaos,
      exaltedChaos: null,
      ...fillEconomy(index, query),
    };
  };
};
