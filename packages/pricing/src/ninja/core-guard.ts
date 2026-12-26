// guardCoreRates (S17 R11, S8 Q8): the core-rate guard, applied once at write. Chaos per divine and exalted per divine are
// each guarded alone against the 6 newest earlier rows: a 10x step either way is stored at the bound for one pass.
import type { CoreGuard, NinjaPriceTable } from '@exile-workbench/contracts';

// The S8 spike guard's numbers (`spike-guard.ts:7-9`).
const HISTORY_ROWS = 6;
export const MIN_POINTS = 3;
const FACTOR = 10;

type CoreRate = 'chaos' | 'exalted';

export type CoreRates = {
  readonly divineChaos: number;
  readonly exaltedPerDivine: number;
  /** Present only when a rate was guarded. */
  readonly core?: { readonly chaos?: CoreGuard; readonly exalted?: CoreGuard };
};

/** An earlier table's point: the raw rate when that pass was guarded, else its stored rate. */
const pointOf = (table: NinjaPriceTable, rate: CoreRate): number =>
  table.core?.[rate]?.raw ?? (rate === 'chaos' ? table.divineChaos : table.exaltedPerDivine);

export const pointsOf = (history: readonly (NinjaPriceTable | null)[], rate: CoreRate): number[] =>
  history.slice(0, HISTORY_ROWS).flatMap((table) => {
    if (table === null) {
      return [];
    }
    const point = pointOf(table, rate);
    return Number.isFinite(point) && point > 0 ? [point] : [];
  });

/** The bound a raw rate is stored at, or null when it stands: strictly past 10x the dearest or 1/10 the cheapest. */
const boundOf = (raw: number, points: readonly number[]): number | null => {
  if (points.length < MIN_POINTS) {
    return null;
  }
  const dearest = Math.max(...points);
  const cheapest = Math.min(...points);
  if (raw > FACTOR * dearest) {
    return dearest;
  }
  return raw < cheapest / FACTOR ? cheapest : null;
};

/** `history` is the 6 newest earlier rows' parsed `prices`, newest first, `null` for a row that does not read. */
export const guardCoreRates = (input: {
  readonly divineChaos: number;
  readonly exaltedPerDivine: number;
  readonly history: readonly (NinjaPriceTable | null)[];
}): CoreRates => {
  const chaosBound = boundOf(input.divineChaos, pointsOf(input.history, 'chaos'));
  const exaltedBound = boundOf(input.exaltedPerDivine, pointsOf(input.history, 'exalted'));
  const chaos = chaosBound === null ? undefined : { raw: input.divineChaos, bound: chaosBound };
  const exalted =
    exaltedBound === null ? undefined : { raw: input.exaltedPerDivine, bound: exaltedBound };
  const rates = {
    divineChaos: chaos?.bound ?? input.divineChaos,
    exaltedPerDivine: exalted?.bound ?? input.exaltedPerDivine,
  };
  if (chaos === undefined && exalted === undefined) {
    return rates;
  }
  return {
    ...rates,
    core: {
      ...(chaos === undefined ? {} : { chaos }),
      ...(exalted === undefined ? {} : { exalted }),
    },
  };
};
