// The background search ceiling (R16): at most 8 background search grants per identity in any rolling hour.
import { BACKGROUND_SEARCHES_PER_HOUR, BACKGROUND_WINDOW_MS } from './constants.ts';

/** What a grant reads and writes of the ceiling. */
export type GrantCeiling = {
  /** True while fewer than 8 grants (less the held slots, R34) lie inside the hour before `nowMs`. */
  canGrant: (nowMs: number) => boolean;
  /** One background search granted at `nowMs`. */
  record: (nowMs: number) => void;
  /** oldest + 3600000 - now while closed, 0 while open (R16, R30 `resetMs`). */
  retryAfterMs: (nowMs: number) => number;
};

export type BackgroundCeiling = GrantCeiling & {
  /** R34: the same ceiling for a request that must leave `held` slots free. */
  reserving: (held: number) => GrantCeiling;
  /** A rejected or unreadable row closes the ceiling: 8 entries at now (R23). */
  seedClosed: (nowMs: number) => void;
  used: (nowMs: number) => number;
  /** The live grant instants, ascending, for the snapshot (R23 `backgroundSearchesMs`). */
  entries: () => readonly number[];
};

/** `entries` are restored grant instants (already clamped by restore), in any order. */
export const createBackgroundCeiling = (entries: readonly number[] = []): BackgroundCeiling => {
  const grants = entries.toSorted((a, b) => a - b);
  // An entry counts while now < entry + 3600000.
  const prune = (nowMs: number): void => {
    const live = grants.findIndex((at) => at + BACKGROUND_WINDOW_MS > nowMs);
    grants.splice(0, live === -1 ? grants.length : live);
  };
  const used = (nowMs: number): number => {
    prune(nowMs);
    return grants.length;
  };
  const reserving = (held: number): GrantCeiling => {
    const max = BACKGROUND_SEARCHES_PER_HOUR - held;
    return {
      canGrant: (nowMs) => used(nowMs) < max,
      record: (nowMs) => {
        grants.push(nowMs);
        grants.sort((a, b) => a - b);
      },
      retryAfterMs: (nowMs) => {
        if (used(nowMs) < max) {
          return 0;
        }
        // It opens when the grant that leaves max - 1 ages out.
        const opener = grants[grants.length - max] ?? nowMs;
        return Math.max(0, opener + BACKGROUND_WINDOW_MS - nowMs);
      },
    };
  };
  return {
    ...reserving(0),
    reserving,
    seedClosed: (nowMs) => {
      grants.splice(
        0,
        grants.length,
        ...Array.from({ length: BACKGROUND_SEARCHES_PER_HOUR }, () => nowMs),
      );
    },
    used,
    entries: () => [...grants],
  };
};
