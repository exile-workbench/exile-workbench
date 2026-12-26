// The in-memory hits (S5 R15): paid run answers held while their price_checks op waits, so a repeat never pays twice.
import type { CachedHit, CachedQuery, AskRecord } from './queries.ts';

/** R15: at most this many answers are held, the oldest dropped first. */
const MEMORY_HITS_MAX = 50;
/** R14's future clamp, applied to held answers as to rows. */
const FUTURE_CLAMP_MS = 60_000;
/** One held answer. `row.rowId` is the id its op's last attempt inserted, null before any attempt ran. */
export type HeldAnswer = {
  readonly league: string;
  readonly rung0Hash: string;
  readonly rulesV: number;
  readonly ownKey: string;
  readonly ts: number;
  readonly itemHash: string;
  readonly answer: string;
  readonly answerV: number;
  readonly status: 'ok' | 'insufficient_data';
  /** S21 R7: the held op's origin. */
  readonly origin: string;
  readonly row: { rowId: number | null };
};

export type MemoryHits = {
  /** Holds a paid `run` ask that passes R14's filter, null for any other ask (an unpaid exchange line included). */
  readonly hold: (rec: AskRecord) => HeldAnswer | null;
  /** Drops a held answer: its row committed. */
  readonly drop: (held: HeldAnswer) => void;
  /** Drops every held answer `committed` says has its row. */
  readonly prune: (committed: (held: HeldAnswer) => boolean) => void;
  /** The newest held answer for the question inside the window, as a hit with `fromMemory: true`. */
  readonly newest: (q: CachedQuery, nowMs: number) => CachedHit | null;
  readonly size: () => number;
};

const heldOf = (rec: AskRecord): HeldAnswer | null => {
  const { kind, league, rung0Hash, status, answer, answerV, rulesV, ownKey } = rec;
  if (kind !== 'run' || rec.searches + rec.fetches <= 0) {
    return null;
  }
  if (league === null || rung0Hash === null || answer === null || answerV === null) {
    return null;
  }
  // S12a R31: a run with no rules version or own-accounts key never serves a hit.
  if (rulesV === null || ownKey === null) {
    return null;
  }
  if (status !== 'ok' && status !== 'insufficient_data') {
    return null;
  }
  return {
    league,
    rung0Hash,
    rulesV,
    ownKey,
    ts: rec.ts,
    itemHash: rec.itemHash,
    answer,
    answerV,
    status,
    origin: rec.origin,
    row: { rowId: null },
  };
};

export const createMemoryHits = (): MemoryHits => {
  // Oldest first.
  let held: HeldAnswer[] = [];

  return {
    hold: (rec) => {
      const entry = heldOf(rec);
      if (entry === null) {
        return null;
      }
      held.push(entry);
      if (held.length > MEMORY_HITS_MAX) {
        held = held.slice(held.length - MEMORY_HITS_MAX);
      }
      return entry;
    },
    drop: (entry) => {
      held = held.filter((h) => h !== entry);
    },
    prune: (committed) => {
      held = held.filter((h) => !committed(h));
    },
    newest: (q, nowMs) => {
      let best: HeldAnswer | null = null;
      for (const h of held) {
        const inWindow = h.ts >= nowMs - q.windowMs && h.ts <= nowMs + FUTURE_CLAMP_MS;
        // Later entries win a tie: they were held later.
        if (
          inWindow &&
          h.league === q.league &&
          h.rung0Hash === q.rung0Hash &&
          h.rulesV === q.rulesV &&
          h.ownKey === q.ownKey &&
          (best === null || h.ts >= best.ts)
        ) {
          best = h;
        }
      }
      if (best === null) {
        return null;
      }
      const { ts, answer, answerV, status, origin } = best;
      // No committed row yet (D4): a replay of this hit records replayOf null.
      return { rowId: null, ts, answer, answerV, status, fromMemory: true, origin };
    },
    size: () => held.length,
  };
};
