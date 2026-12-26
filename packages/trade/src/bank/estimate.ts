// The wait estimate (R18), a port of `Limiter.EstimateWait` (`Limiter.cs:554-632`): the windows simulated forward at the priority's capacity.
import { capacityFor, type CapacityInput } from './capacity.ts';
import { GATE_CEILING_MS } from './constants.ts';
import type { LimitWindow } from './window.ts';

export type EstimateInput = CapacityInput & {
  /** Grants to fit, the job's own included. */
  readonly count: number;
  readonly gateLeftMs: number;
};

/** One window's simulated stack, ascending; the simulation edits `releases` in place. */
type Sim = { readonly max: number; readonly stepMs: number; readonly releases: number[] };

// Releases relative to now. A held slot is counted as settling now, the earliest its release can be.
const simOf = (w: LimitWindow, max: number, nowMs: number): Sim => {
  const stepMs = w.periodMs + w.padMs;
  const ahead = w
    .releases()
    .filter((r) => r > nowMs)
    .map((r) => r - nowMs);
  const held = Array.from({ length: w.pending() }, () => stepMs);
  return { max, stepMs, releases: [...ahead, ...held].sort((a, b) => a - b) };
};

// How long past `totalMs` until no simulated window is full, 0 when none is.
const waitPast = (sims: readonly Sim[], totalMs: number): number | null => {
  let wait: number | null = null;
  for (const sim of sims) {
    if (sim.releases.length >= sim.max) {
      wait = Math.max(wait ?? 0, (sim.releases[0] ?? totalMs) - totalMs);
    }
  }
  return wait;
};

/** Monotonic ms until `count` more grants fit, from the gate left on. 21600000 when any capacity is 0. */
export const estimateWait = (windows: readonly LimitWindow[], input: EstimateInput): number => {
  const caps = capacityFor(windows, input);
  if (caps.some((c) => c <= 0)) {
    return GATE_CEILING_MS;
  }
  const sims = windows.map((w, i) => simOf(w, caps[i] ?? 0, input.nowMs));
  // Each step frees at least one simulated release, so the steps are bounded by every release there can be.
  // Past the bound the simulation is broken: fail closed with the ceiling, never loop.
  let steps = sims.reduce((sum, s) => sum + s.releases.length, 0) + input.count * (sims.length + 1);
  let total = Math.max(0, input.gateLeftMs);
  for (let n = 0; n < input.count; n += 1) {
    for (let wait = waitPast(sims, total); wait !== null; wait = waitPast(sims, total)) {
      steps -= 1;
      if (steps < 0) {
        return GATE_CEILING_MS;
      }
      total += wait;
      for (const sim of sims) {
        const freeAt = total;
        sim.releases.splice(0, sim.releases.filter((r) => r <= freeAt).length);
      }
    }
    for (const sim of sims) {
      sim.releases.push(total + sim.stepMs);
      sim.releases.sort((a, b) => a - b);
    }
  }
  return total;
};
