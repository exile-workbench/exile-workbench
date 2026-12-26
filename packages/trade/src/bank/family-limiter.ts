// One family's pacing state on one identity (or one account for `history`): windows, gate, foreign burns, counters, spend (S2 `data`).
import type { Family, Priority } from '@exile-workbench/contracts';
import { capacityFor, type ForeignBurn } from './capacity.ts';
import { FOREIGN_WINDOW_MS, SPEND_WINDOW_MS } from './constants.ts';
import { seedWindowsFor } from './families.ts';
import type { ParsedRate } from './headers.ts';
import { resync, type ResyncResult } from './resync.ts';
import { createWindow, type LimitWindow, type Slot } from './window.ts';

export type FamilyLimiterInit = {
  readonly family: Family;
  /** Restored windows (Task 8). Absent = the family's seed (R7, R8). */
  readonly windows?: readonly LimitWindow[];
  /** Monotonic ms; 0 = no gate. */
  readonly gateUntil?: number;
  readonly foreignBurns?: readonly ForeignBurn[];
  /** Counters a limiter replaced at a late restore had reached (R12, R30). Absent = 0. */
  readonly counters?: FamilyCounters;
};

export type FamilyCounters = {
  readonly strikes: number;
  readonly tooManyRequests: number;
  readonly foreignSpend: number;
};

export class FamilyLimiter {
  readonly family: Family;
  /** 429 strikes since the last other answer (R12, R13), set by the observe path. */
  strikes = 0;
  /** Cumulative since start (R30). */
  tooManyRequests = 0;
  /** Cumulative foreign requests since start (R30), the sum of every recorded burn. */
  foreignSpend = 0;
  #windows: readonly LimitWindow[];
  #gateUntil: number;
  #foreignBurns: ForeignBurn[];
  readonly #spend = new Map<string, number[]>();
  /** Slots held by a pass and not yet settled or freed. */
  readonly #held = new Set<Slot>();

  constructor(init: FamilyLimiterInit) {
    this.family = init.family;
    this.#windows = init.windows ?? seedWindowsFor(init.family).map((spec) => createWindow(spec));
    this.#gateUntil = init.gateUntil ?? 0;
    this.#foreignBurns = [...(init.foreignBurns ?? [])];
    this.strikes = init.counters?.strikes ?? 0;
    this.tooManyRequests = init.counters?.tooManyRequests ?? 0;
    this.foreignSpend = init.counters?.foreignSpend ?? 0;
  }

  get windows(): readonly LimitWindow[] {
    return this.#windows;
  }

  /** Monotonic ms the gate ends; at or before now = no gate (I3). */
  get gateUntil(): number {
    return this.#gateUntil;
  }

  get foreignBurns(): readonly ForeignBurn[] {
    return this.#foreignBurns;
  }

  gateLeftMs(nowMs: number): number {
    return Math.max(0, this.#gateUntil - nowMs);
  }

  /** A gate only extends, never shortens (R12). The clamp to the ceiling is the caller's (Task 5). */
  extendGate(untilMs: number): void {
    this.#gateUntil = Math.max(this.#gateUntil, untilMs);
  }

  /**
   * Resyncs the windows to one answer (R5). An answer without windows keeps every window, the seeds and
   * the static `self` rows included (R7, R8). A burn above 0 is recorded at `nowMs` with resync's `requests`.
   */
  learn(parsed: ParsedRate, nowMs: number): ResyncResult {
    const result = resync(this.#windows, parsed, nowMs);
    // A window the answer created counts the slots still held: their grants are not sent yet (I1).
    for (const w of result.windows.filter((n) => !this.#windows.includes(n))) {
      for (const slot of this.#held) {
        w.hold(slot);
      }
    }
    this.#windows = result.windows;
    this.#foreignBurns = this.#foreignBurns.filter((b) => b.at > nowMs - FOREIGN_WINDOW_MS);
    if (result.requests > 0) {
      this.#foreignBurns.push({ at: nowMs, requests: result.requests });
      this.foreignSpend += result.requests;
    }
    return result;
  }

  /** True while no gate is active and every window's live count is below its capacity for `priority` (R10). */
  canGrant(priority: Priority, nowMs: number): boolean {
    if (nowMs < this.#gateUntil) {
      return false;
    }
    const caps = capacityFor(this.#windows, { priority, foreignBurns: this.#foreignBurns, nowMs });
    return this.#windows.every((w, i) => w.live(nowMs) < (caps[i] ?? 0));
  }

  /** Holds one slot, the same in every window, from the pass (R6). */
  hold(): readonly Slot[] {
    const [first, ...rest] = this.#windows;
    if (first === undefined) {
      return [];
    }
    const slot = first.hold();
    for (const w of rest) {
      w.hold(slot);
    }
    this.#held.add(slot);
    return [slot];
  }

  /** Stamps the held slots at resolution (R6), in every window that holds them, created ones included. */
  settle(slots: readonly Slot[], resolvedAtMs: number): void {
    for (const slot of slots) {
      this.#held.delete(slot);
      for (const w of this.#windows) {
        w.settle(slot, resolvedAtMs);
      }
    }
  }

  /** Frees held slots that will never be sent (R17 refusal at resolution). */
  free(slots: readonly Slot[]): void {
    for (const slot of slots) {
      this.#held.delete(slot);
      for (const w of this.#windows) {
        w.free(slot);
      }
    }
  }

  /** One grant for `origin` at `nowMs`, kept 21600000 ms for the status (R30). */
  recordSpend(origin: string, nowMs: number): void {
    this.#pruneSpend(nowMs);
    const at = this.#spend.get(origin);
    if (at === undefined) {
      this.#spend.set(origin, [nowMs]);
    } else {
      at.push(nowMs);
    }
  }

  /** Grants per origin over the last 21600000 ms. */
  spend(nowMs: number): ReadonlyMap<string, number> {
    this.#pruneSpend(nowMs);
    return new Map([...this.#spend].map(([origin, at]) => [origin, at.length]));
  }

  #pruneSpend(nowMs: number): void {
    for (const [origin, at] of this.#spend) {
      const kept = at.filter((t) => t > nowMs - SPEND_WINDOW_MS);
      if (kept.length === 0) {
        this.#spend.delete(origin);
      } else {
        this.#spend.set(origin, kept);
      }
    }
  }
}

export const createFamilyLimiter = (init: FamilyLimiterInit): FamilyLimiter =>
  new FamilyLimiter(init);
