// S34 R12, R13, R15: what a search call does with the archive's rows, a pure choice. A port of the store's rows is
// declared here by shape (ADR-0003: `packages/trade` never imports the store).
import { parseJson, type LeagueId } from '@exile-workbench/contracts';
import { z } from 'zod';

/** One `agent_searches` row as the door writes it (the store's `AgentSearchDraft`, by shape). */
export type SearchRowDraft = {
  readonly ts: number;
  readonly league: LeagueId;
  readonly queryHash: string;
  readonly shapeHash: string | null;
  readonly query: string;
  readonly top: number;
  readonly offset: number;
  readonly queryId: string | null;
  readonly total: number | null;
  readonly resultIds: string | null;
  readonly listings: string | null;
  readonly fetchError: string | null;
  readonly replayOf: number | null;
  readonly match: 'exact' | 'near' | null;
  readonly purpose: string;
  readonly build: string | null;
  readonly searches: number;
  readonly fetches: number;
};

export type SearchRow = SearchRowDraft & { readonly id: number };

type ReplayMatch = 'exact' | 'near';

/** The anchor: the newest row in the window holding the search's first page of ids. */
export type Anchor = { readonly row: SearchRow; readonly match: ReplayMatch };

export type ReplayPlan =
  | { readonly kind: 'fresh' }
  /** A complete page at the asked offset and size, answered as stored. */
  | {
      readonly kind: 'page';
      readonly anchor: Anchor;
      readonly ids: readonly string[];
      readonly page: SearchRow;
    }
  /** One fetch of `ids[offset, offset + top)`, no search. */
  | {
      readonly kind: 'fetch';
      readonly anchor: Anchor;
      readonly ids: readonly string[];
      readonly pageIds: readonly string[];
    }
  /** The offset is past the ids: an empty page, nothing sent. */
  | { readonly kind: 'empty'; readonly anchor: Anchor; readonly ids: readonly string[] };

const IdsSchema = z.array(z.string()).max(100);

/** The anchor's ids; null when the row holds none it can read (a broken row is no anchor). */
const idsOf = (row: SearchRow): readonly string[] | null => {
  const parsed =
    row.resultIds === null ? null : parseJson(row.resultIds, IdsSchema, 'AgentSearchRow.resultIds');
  return parsed?.ok === true ? parsed.value : null;
};

const isPageOf = (row: SearchRow, at: { readonly offset: number; readonly top: number }): boolean =>
  row.listings !== null &&
  row.fetchError === null &&
  row.offset === at.offset &&
  row.top === at.top;

/**
 * R12: the newest complete page at the asked offset (rows newest first), else one fetch of the ids at the offset,
 * else an empty page past the ids; no anchor = a fresh search.
 */
export const replayPlan = (o: {
  readonly anchor: Anchor | null;
  /** The anchor's row and every row whose `replay_of` is it, newest first. */
  readonly family: readonly SearchRow[];
  readonly offset: number;
  readonly top: number;
}): ReplayPlan => {
  const ids = o.anchor === null ? null : idsOf(o.anchor.row);
  if (o.anchor === null || ids === null) {
    return { kind: 'fresh' };
  }
  const page = o.family.find((row) => isPageOf(row, o));
  if (page !== undefined) {
    return { kind: 'page', anchor: o.anchor, ids, page };
  }
  if (o.offset >= ids.length) {
    return { kind: 'empty', anchor: o.anchor, ids };
  }
  return {
    kind: 'fetch',
    anchor: o.anchor,
    ids,
    pageIds: ids.slice(o.offset, o.offset + o.top),
  };
};
