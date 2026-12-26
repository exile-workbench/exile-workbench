// One rate-limit window (R4, R6): ascending release instants plus the slots a pass holds before its save resolves.
import { DESYNC_PAD_MS, SELF_RULE } from './constants.ts';

export type WindowSpec = {
  readonly rule: string;
  readonly max: number;
  readonly periodMs: number;
  readonly timeoutMs: number;
};

/** A slot held at the pass, released once by `settle`. Compared by identity. */
export type Slot = { readonly seq: number };

// The window's identity is (rule, max, period): the timeout is not part of it (R4, `Limits.cs:406-421`).
export const sameWindow = (a: WindowSpec, b: WindowSpec): boolean =>
  a.rule === b.rule && a.max === b.max && a.periodMs === b.periodMs;

/** What a release adds to the period: 0 for a window of rule `self`, it has no server clock to drift from (R6). */
export const padOf = (rule: string): number => (rule === SELF_RULE ? 0 : DESYNC_PAD_MS);

// The index of the first release above `at`: releases at or before an instant are free.
const firstAfter = (releases: readonly number[], at: number): number => {
  let lo = 0;
  let hi = releases.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((releases[mid] ?? Number.POSITIVE_INFINITY) <= at) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
};

export class LimitWindow {
  readonly rule: string;
  readonly max: number;
  readonly periodMs: number;
  readonly timeoutMs: number;
  readonly padMs: number;
  readonly #releases: number[];
  readonly #pending: Set<Slot> = new Set();
  #seq = 0;

  constructor(spec: WindowSpec, releasesMs: readonly number[]) {
    this.rule = spec.rule;
    this.max = spec.max;
    this.periodMs = spec.periodMs;
    this.timeoutMs = spec.timeoutMs;
    this.padMs = padOf(spec.rule);
    this.#releases = releasesMs.toSorted((a, b) => a - b);
  }

  /** Holds one slot from the pass on; its release is unknown until `settle`. A given slot is held as is (a created window inherits it). */
  hold(given?: Slot): Slot {
    this.#seq += 1;
    const slot: Slot = given ?? { seq: this.#seq };
    this.#pending.add(slot);
    return slot;
  }

  /** Stamps a held slot's release at `resolvedAt + period + pad` (R6). A slot not held here is ignored. */
  settle(slot: Slot, resolvedAtMs: number): void {
    if (!this.#pending.delete(slot)) {
      return;
    }
    this.#insert(resolvedAtMs + this.periodMs + this.padMs);
  }

  /** Drops a held slot that will never be sent (R17 refusal at resolution). A settled or unknown slot is ignored. */
  free(slot: Slot): void {
    this.#pending.delete(slot);
  }

  /** One slot the server counted and we never granted, released like a grant resolved now (R5). */
  push(nowMs: number): void {
    this.#insert(nowMs + this.periodMs + this.padMs);
  }

  /** Releases still ahead plus held slots: what the window spends at `nowMs`. */
  live(nowMs: number): number {
    return this.#releases.length - firstAfter(this.#releases, nowMs) + this.#pending.size;
  }

  /** Drops every release at or before `nowMs`. */
  prune(nowMs: number): void {
    this.#releases.splice(0, firstAfter(this.#releases, nowMs));
  }

  pending(): number {
    return this.#pending.size;
  }

  releases(): readonly number[] {
    return [...this.#releases];
  }

  // An upper-bound insert keeps the releases ascending whatever order passes settle in.
  #insert(releaseMs: number): void {
    this.#releases.splice(firstAfter(this.#releases, releaseMs), 0, releaseMs);
  }
}

export const createWindow = (spec: WindowSpec, releasesMs: readonly number[] = []): LimitWindow =>
  new LimitWindow(spec, releasesMs);
