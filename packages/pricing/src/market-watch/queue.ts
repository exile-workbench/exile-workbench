// The market-watch queue (S12b R2, R3): the listings R3 leaves in, stably sorted by last_asked_at. Pure: the
// listings, the reads and now are arguments, no position is kept anywhere.

/** R3: a listing's newest run holds it out of the queue this long, whatever it answered. */
export const REPRICE_WINDOW_MS = 172_800_000;

/** The members of S12a's OwnListing the queue reads, structurally, so pricing imports no store type. */
export type QueueListing = {
  readonly listingId: string;
  readonly firstSeenMs: number;
  readonly ask: { readonly amount: number | null; readonly currency: string | null } | null;
};

export type QueueReads = {
  /** The newest run's ts, 0 when never asked. */
  readonly lastAskedAt: (id: string) => number;
  readonly newestRunTs: (id: string) => number | null;
  /** Wall ms, 0 when not deferred. */
  readonly deferredUntil: (id: string) => number;
};

const isIn = (l: QueueListing, view: QueueReads, nowMs: number): boolean => {
  if (l.ask === null || l.ask.amount === null) {
    return false;
  }
  if (view.deferredUntil(l.listingId) > nowMs) {
    return false;
  }
  const newest = view.newestRunTs(l.listingId);
  return newest === null || nowMs - newest >= REPRICE_WINDOW_MS;
};

/** The input keeps the peer's (first_seen_ms, listing_id) order, the stable sort keeps it among equal times (ES2019). */
export const queueOf = <L extends QueueListing>(
  listings: readonly L[],
  view: QueueReads,
  nowMs: number,
): L[] =>
  listings
    .filter((l) => isIn(l, view, nowMs))
    .toSorted((a, b) => view.lastAskedAt(a.listingId) - view.lastAskedAt(b.listingId));
