// One market-watch pass: what a pass answers the tick, and the miss classes a deferral names.
import type { ListingId } from '@exile-workbench/contracts';
import type { VerdictAction } from '@exile-workbench/pricing';

/**
 * `off` (the bank's background-off) and `aborted` (the daemon is stopping) defer nothing,
 * `bank-refused` answers `yielded`, every other class `unchanged`.
 */
export type MissClass =
  | 'bank-refused'
  | 'off'
  | 'aborted'
  | 'session'
  | 'trade-error'
  | 'transport'
  | 'fetch-failed'
  | 'archive'
  | 'invalid-run'
  | 'store-read'
  | 'pricing'
  /** Game data did not load, so it holds no buildListingInput: the cold start yields. */
  | 'no-input'
  /** The poe.ninja pass that would price the item is under way or gave up a type. */
  | 'pass-incomplete'
  | 'thrown';

export type PassResult =
  | {
      readonly kind: 'wrote';
      readonly pass: 'cold-start' | 'replay';
      readonly verdict: VerdictAction | null;
      readonly vanished: number;
    }
  | { readonly kind: 'missed'; readonly miss: MissClass; readonly detail: string }
  /** The store refused the pass's transaction. */
  | { readonly kind: 'refused-write'; readonly detail: string };

export const missed = (miss: MissClass, detail: string): PassResult => ({
  kind: 'missed',
  miss,
  detail,
});

/** Whether a miss writes a deferral. */
export const defers = (miss: MissClass): boolean =>
  miss !== 'off' && miss !== 'aborted' && miss !== 'no-input';

export type PassLogger = {
  readonly warn: (
    obj: { readonly listingId: ListingId; readonly detail: string },
    msg: string,
  ) => void;
};

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
