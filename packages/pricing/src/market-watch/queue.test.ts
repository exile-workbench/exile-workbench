// @layer unit. S12b R2, R3, AC1, AC2: the queue is a stable sort by last_asked_at over the listings R3 leaves in.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { queueOf, REPRICE_WINDOW_MS, type QueueListing, type QueueReads } from './queue.ts';

const NOW = 1_000_000_000_000;
const ask = { amount: 5, currency: 'exalted' } as const;

const listing = (listingId: string, firstSeenMs: number): QueueListing => ({
  listingId,
  firstSeenMs,
  ask,
});

const reads = (o: {
  readonly asked?: Readonly<Record<string, number>>;
  readonly deferred?: Readonly<Record<string, number>>;
}): QueueReads => ({
  lastAskedAt: (id) => o.asked?.[id] ?? 0,
  newestRunTs: (id) => o.asked?.[id] ?? null,
  deferredUntil: (id) => o.deferred?.[id] ?? 0,
});

const ids = (q: readonly QueueListing[]): string[] => q.map((l) => l.listingId);

describe('market-watch queue', () => {
  it('listings A first seen 1, B 2, C 2 after B with no runs queue A, B, C, and A with a run at 5 queues B, C, A', () => {
    const listings = [listing('A', 1), listing('B', 2), listing('C', 2)];
    expect(ids(queueOf(listings, reads({}), NOW))).toEqual(['A', 'B', 'C']);
    // A run at 5 is far past the reprice window at NOW: A stays in, behind the never-asked.
    expect(ids(queueOf(listings, reads({ asked: { A: 5 } }), NOW))).toEqual(['B', 'C', 'A']);
  });

  it('deferred until now + 1, a newest ok, no-market or refusal run 172799999 ms old and a null ask are left out, deferred until now and a run 172800000 ms old are in', () => {
    const young = NOW - (REPRICE_WINDOW_MS - 1);
    const old = NOW - REPRICE_WINDOW_MS;
    const listings = [
      listing('deferredAhead', 1),
      listing('youngRun', 2),
      { listingId: 'nullAsk', firstSeenMs: 3, ask: null },
      { listingId: 'nullAmount', firstSeenMs: 4, ask: { amount: null, currency: 'exalted' } },
      listing('deferredNow', 5),
      listing('oldRun', 6),
    ];
    const view = reads({
      asked: { youngRun: young, oldRun: old },
      deferred: { deferredAhead: NOW + 1, deferredNow: NOW },
    });
    expect(REPRICE_WINDOW_MS).toBe(172_800_000);
    expect(ids(queueOf(listings, view, NOW))).toEqual(['deferredNow', 'oldRun']);
  });

  it('over random listings and run times the queue is a stable sort of the input by lastAskedAt and the head is its first element (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.option(fc.integer({ min: 0, max: NOW - REPRICE_WINDOW_MS }), { nil: null }), {
          maxLength: 30,
        }),
        (runs) => {
          const listings = runs.map((_, i) => listing(`L${String(i)}`, i));
          const asked = Object.fromEntries(
            runs.flatMap((ts, i) => (ts === null ? [] : [[`L${String(i)}`, ts]])),
          );
          const view = reads({ asked });
          const queue = queueOf(listings, view, NOW);
          const expected = listings
            .map((l, i) => ({ l, i, at: view.lastAskedAt(l.listingId) }))
            .toSorted((a, b) => (a.at === b.at ? a.i - b.i : a.at - b.at))
            .map(({ l }) => l.listingId);
          expect(ids(queue)).toEqual(expected);
          expect(queue[0]?.listingId).toBe(expected[0]);
        },
      ),
    );
  });
});
