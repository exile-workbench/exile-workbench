// Which snapshots lose their items (S29 R16): all past 7 days but the last complete one of each local day. One rule for the prune job and the PoE1 export (S36 R8, D-S36-7).
import type { HeldSnapshot } from './types.ts';

/** The user's rule: a week of every item. */
const KEPT_MS = 604_800_000;

/** The machine's local day by Date's local getters, as the Hub paints it (S14 HS10): a DST day ends at its own midnight. */
const dayOf = (ms: number): string => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth(), d.getDate()].join('-');
};

const isLater = (a: HeldSnapshot, b: HeldSnapshot): boolean =>
  a.takenAtMs === b.takenAtMs ? a.id > b.id : a.takenAtMs > b.takenAtMs;

/** The last complete snapshot of each league and day: the newest complete one of a league is always among them. */
const dayLasts = (held: readonly HeldSnapshot[]): ReadonlySet<number> => {
  const lasts = new Map<string, HeldSnapshot>();
  for (const snapshot of held.filter((s) => s.complete && !s.pruning)) {
    const key = `${dayOf(snapshot.takenAtMs)} ${snapshot.league}`;
    const last = lasts.get(key);
    if (last === undefined || isLater(snapshot, last)) {
      lasts.set(key, snapshot);
    }
  }
  return new Set([...lasts.values()].map((s) => s.id));
};

/** The instant the 7 days count back from: never past the newest snapshot, so a clock jumped forward prunes nothing more. */
export const judgedAt = (held: readonly HeldSnapshot[], nowMs: number): number =>
  Math.min(
    nowMs,
    held.reduce((newest, s) => Math.max(newest, s.takenAtMs), Number.NEGATIVE_INFINITY),
  );

/** The ids whose items go, a delete a stop left unfinished among them. Only snapshots holding items decide a day. */
export const expiredIds = (held: readonly HeldSnapshot[], nowMs: number): readonly number[] => {
  const kept = dayLasts(held);
  return held
    .filter((s) => s.pruning || (s.takenAtMs < nowMs - KEPT_MS && !kept.has(s.id)))
    .map((s) => s.id);
};
