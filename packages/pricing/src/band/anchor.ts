// The strict anchor, its band and its stranger quorum.
import { ANCHOR_THIN_MAX_ASKS, STRICT_ANCHOR_RATIO } from '../constants.ts';
import type { Summary } from './summarise.ts';

type Band = { readonly low: number; readonly high: number };

/** What the anchor reads of the relaxed (final) page's summary. */
export type RelaxedBand = Pick<Summary, 'status' | 'stale' | 'band'>;

/**
 * Whether the anchor applies: PoE1's then sets the price, PoE2's only names its asks (`src/Ladder/Suggest/SuggestLadder.Tail.cs:262-267`), over the anchor page's priced stranger
 * asks in chaos, any order, own asks left out by the caller. The request text check is the caller's:
 * the anchor is taken only when the final request text differs from the anchor's.
 */
export const anchorApplies = (anchorAsks: readonly number[], relaxed: RelaxedBand): boolean =>
  (relaxed.status === 'ok' || relaxed.stale) &&
  relaxed.band !== null &&
  anchorAsks.length >= 1 &&
  Math.min(...anchorAsks) >= STRICT_ANCHOR_RATIO * relaxed.band.low;

/** An applied anchor over 1 to `ANCHOR_THIN_MAX_ASKS` stranger asks is thin. */
export const anchorBelowQuorum = (strangerCount: number): boolean =>
  strangerCount >= 1 && strangerCount <= ANCHOR_THIN_MAX_ASKS;

/** The applied band: the cheapest stranger ask as low, the higher of it and the relaxed high. */
export const applyAnchor = (band: Band, anchorAsks: readonly number[]): Band => {
  const cheapest = Math.min(...anchorAsks);
  return { low: cheapest, high: Math.max(cheapest, band.high) };
};
