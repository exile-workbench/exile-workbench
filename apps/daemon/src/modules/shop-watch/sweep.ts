// The sweep (S12a R16, R33): when the walk saw fewer ids than the shop's total, the account's unstamped rows the walk
// did not enumerate are fetched by id, 10 a chunk, one chunk at a time and 6,000 ms of monotonic time apart.
import type { LeagueId, ListingId, Trade2Listing } from '@exile-workbench/contracts';
import type { Trade2Client } from '@exile-workbench/trade';
import { chunksSent, SHOP_ORIGIN } from './walk.ts';

/** R16: at most 50 chunks of 10 ids, 6,000 ms between two chunks. */
const MAX_CHUNKS = 50;
const CHUNK_IDS = 10;
const SPACING_MS = 6000;

export type SweepDeps = {
  readonly trade2: Pick<Trade2Client, 'fetch'>;
  /** S28 R3: the job's origin, absent = PoE2's. */
  readonly origin?: string;
  /** The daemon clock's sleep: rejects once the signal aborts (R33). */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type SweepInput = {
  readonly league: LeagueId;
  readonly queryId: string;
  readonly parentId: string | null;
  readonly candidates: readonly ListingId[];
  readonly signal: AbortSignal;
};

export type SweepResult = {
  readonly resolved: readonly ListingId[];
  readonly fetches: number;
  readonly listings: readonly Trade2Listing[];
  readonly refused: boolean;
};

/** R16: a sweep runs only when the total is known and the walk saw fewer distinct ids. */
export const needsSweep = (total: number | null, walked: number): boolean =>
  total !== null && walked < total;

const chunksOf = (ids: readonly ListingId[]): ListingId[][] =>
  Array.from({ length: Math.min(Math.ceil(ids.length / CHUNK_IDS), MAX_CHUNKS) }, (_, i) =>
    ids.slice(i * CHUNK_IDS, (i + 1) * CHUNK_IDS),
  );

const NOTHING: SweepResult = { resolved: [], fetches: 0, listings: [], refused: false } as const;

/** One chunk's share of the result. A refused or failed chunk adds no id (R16). */
const fetchChunk = async (
  deps: SweepDeps,
  input: SweepInput,
  chunk: readonly ListingId[],
): Promise<SweepResult> => {
  const answer = await deps.trade2.fetch({
    priority: 'background',
    origin: deps.origin ?? SHOP_ORIGIN,
    signal: input.signal,
    league: input.league,
    queryId: input.queryId,
    ids: chunk,
    parentId: input.parentId,
  });
  if (!answer.ok) {
    return { ...NOTHING, refused: answer.error.kind === 'refused' };
  }
  const { value } = answer;
  return {
    resolved: value.listings.map((l) => l.id),
    fetches: chunksSent(chunk.length, value.unasked.length),
    listings: value.listings,
    refused: value.error?.kind === 'refused',
  };
};

const merge = (a: SweepResult, b: SweepResult): SweepResult => ({
  resolved: [...a.resolved, ...b.resolved],
  fetches: a.fetches + b.fetches,
  listings: [...a.listings, ...b.listings],
  refused: a.refused || b.refused,
});

/** R33: the spacing before every chunk but the first, false once the signal aborts. */
const spaced = async (deps: SweepDeps, input: SweepInput, index: number): Promise<boolean> =>
  index === 0 ||
  deps.sleep(SPACING_MS, input.signal).then(
    () => true,
    () => false,
  );

/** R16: the candidates in chunks of 10, one at a time; an abort ends the sweep with what it has. */
export const sweepShop = async (deps: SweepDeps, input: SweepInput): Promise<SweepResult> => {
  let swept = NOTHING;
  for (const [i, chunk] of chunksOf(input.candidates).entries()) {
    if (!(await spaced(deps, input, i))) {
      break;
    }
    swept = merge(swept, await fetchChunk(deps, input, chunk));
  }
  return swept;
};
