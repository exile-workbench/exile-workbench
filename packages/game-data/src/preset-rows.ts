// The agent item filters door's read of a PoE2 copy's active preset rows, the ones rung 0 leaves out
// included; no price search reads it: presetRows.
import type { Result } from '@exile-workbench/contracts';
import { traceInput, type BuildDeps, type BuildRequest } from './build-input.ts';
import { presetRowsWithPseudoSources } from './rung0/pseudo-source-rows.ts';
import type { PresetRow } from './rung0/stat-selection.ts';

/** The search paths with no preset of their own: an exchange record and a Wombgift (EE2's createPresets throws for it). */
const NO_PRESET: readonly string[] = ['exchange', 'wombgift'] as const;

/**
 * The rows with a trade id of the preset a priced copy searched from; none for a refused copy or a path with no
 * preset. Rows that do not read are the error (`ee2StatsOf`'s), never an empty list (TS-ERR-8).
 */
export const presetRows = (deps: BuildDeps, req: BuildRequest): Result<PresetRow[], string> => {
  const trace = traceInput(deps, req);
  const preset = trace.path === null || NO_PRESET.includes(trace.path) ? null : trace.preset();
  if (preset === null) {
    return { ok: true, value: [] };
  }
  // PoE2 only; the PoE1 rows (`poe1/build-input.ts`) take no pseudo source rows.
  return presetRowsWithPseudoSources(preset.presetStats);
};
