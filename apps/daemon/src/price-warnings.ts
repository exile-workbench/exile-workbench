// A priced run's or answer's warnings with more after them (S23 R29, AC24: the market's after S4's own; an answer's: the
// lines its copy's search left out): withWarningsAfter, read by the price module and market-watch's PoE1 cold start.
import type { PriceRun, Result } from '@exile-workbench/contracts';

/** A priced run or answer carrying `warnings` after its own; a refusal, or none to add, is returned as it came. */
export const withWarningsAfter = <V extends Pick<PriceRun, 'warnings'>, E>(
  ran: Result<V, E>,
  warnings: readonly string[],
): Result<V, E> =>
  !ran.ok || warnings.length === 0
    ? ran
    : { ok: true, value: { ...ran.value, warnings: [...ran.value.warnings, ...warnings] } };
