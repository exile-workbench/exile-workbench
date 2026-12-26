// The fetch chunk scheduler (S3 R13, R15, R16, R20): chunk 0 alone (a click's two chunks together), then at most 5 in flight,
// a stop on a session, rate-limit, challenge or one-sender answer, and the paid pages kept.
import type { LeagueId, ListingId, QueryId } from '@exile-workbench/contracts';
import { assembleChunk, type AssembledChunk } from './assemble.ts';
import { pathsFor, type GamePaths } from './game-paths.ts';
import { abortedFailure, hooksOf, sendOne, type SendDeps, type SendOutcome } from './send.ts';
import type {
  ArchiveRef,
  CallInput,
  ClientError,
  ClientResult,
  Trade2FetchOutcome,
  Withdrawable,
} from './types.ts';

/**
 * R13: at most this many ids per chunk. Verified live: not yet (the spec names no date; source: probe 34
 * `r6.json`, where 11 ids answer 400).
 */
const CHUNK_IDS = 10;
/** R13: at most this many chunks in flight after chunk 0. */
const MAX_IN_FLIGHT = 5;

/** A validated fetch call (R7): Task 11 validates the raw `FetchInput` before it gets here. */
export type FetchChunksInput = CallInput &
  Withdrawable & {
    readonly league: LeagueId;
    readonly queryId: QueryId;
    readonly ids: readonly ListingId[];
    /** The search record id when the caller has it: every chunk's parent. */
    readonly parentId: string | null;
  };

type Chunk = { readonly ids: readonly ListingId[]; readonly path: string };

/** What one chunk ended as: assembled, failed with its error, or never sent because of a stop. */
type ChunkEnd =
  | { readonly kind: 'ok'; readonly part: AssembledChunk<ArchiveRef | null> }
  | { readonly kind: 'failed'; readonly error: ClientError }
  | { readonly kind: 'cancelled' };

/** R13: after one of these no further grant is asked. */
const stopsTheRun = (error: ClientError): boolean =>
  (error.kind === 'trade-error' && (error.class === 'session' || error.class === 'rate-limited')) ||
  (error.kind === 'transport' && (error.cause === 'challenge' || error.cause === 'one-sender'));

/** R13: duplicates dropped keeping the first, the rest split in order into chunks of at most 10. */
const toChunks = (
  fetchPath: GamePaths['fetch'],
  ids: readonly ListingId[],
  queryId: QueryId,
): ClientResult<readonly Chunk[]> => {
  const unique = [...new Set(ids)];
  const chunks: Chunk[] = [];
  for (let start = 0; start < unique.length; start += CHUNK_IDS) {
    const part = unique.slice(start, start + CHUNK_IDS);
    const path = fetchPath(part, queryId);
    if (!path.ok) {
      return { ok: false, error: path.error, archived: null };
    }
    chunks.push({ ids: part, path: path.value });
  }
  return { ok: true, value: chunks, archived: null };
};

const endOf = (
  ids: readonly ListingId[],
  sent: SendOutcome<'fetch'>,
  stop: AbortSignal,
): ChunkEnd => {
  if (sent.result.ok) {
    return { kind: 'ok', part: assembleChunk(ids, sent.result.value, sent.archived) };
  }
  // An acquire the stop aborted sent nothing: its ids go to `unasked`, never its error.
  const error = sent.result.error;
  const stopAborted =
    stop.aborted &&
    sent.recordId === null &&
    error.kind === 'transport' &&
    error.cause === 'aborted';
  return stopAborted ? { kind: 'cancelled' } : { kind: 'failed', error };
};

/** R15: the paid chunks in id order, the first error by chunk index, `Err` when no chunk succeeded. */
const outcomeOf = (
  chunks: readonly Chunk[],
  ends: readonly ChunkEnd[],
  archived: ArchiveRef | null,
): ClientResult<Trade2FetchOutcome> => {
  const listings: Trade2FetchOutcome['listings'][number][] = [];
  const missing: ListingId[] = [];
  let absent = 0;
  const unasked: ListingId[] = [];
  const warnings: string[] = [];
  const pages: Trade2FetchOutcome['archived'][number][] = [];
  let error: ClientError | null = null;
  let succeeded = 0;
  for (const [i, chunk] of chunks.entries()) {
    const end = ends[i] ?? { kind: 'cancelled' };
    if (end.kind === 'ok') {
      succeeded += 1;
      listings.push(...end.part.listings);
      missing.push(...end.part.missing);
      absent += end.part.absent;
      warnings.push(...end.part.warnings);
      pages.push(...end.part.archived);
      continue;
    }
    unasked.push(...chunk.ids);
    if (end.kind === 'failed') {
      error ??= end.error;
    }
  }
  if (succeeded === 0 && error !== null) {
    return { ok: false, error, archived };
  }
  const complete = succeeded === chunks.length;
  return {
    ok: true,
    value: { listings, missing, absent, unasked, complete, error, warnings, archived: pages },
    archived,
  };
};

const stopWith =
  (stopper: AbortController) =>
  (error: ClientError): void => {
    if (stopsTheRun(error)) {
      stopper.abort();
    }
  };

/** The chunks from `from` on, at most `MAX_IN_FLIGHT` at once, until `isStopped`. */
const runRest = async (
  rest: {
    readonly from: number;
    readonly total: number;
    readonly run: (index: number) => Promise<unknown>;
  },
  isStopped: () => boolean,
): Promise<void> => {
  let next = rest.from;
  const worker = async (): Promise<void> => {
    while (next < rest.total && !isStopped()) {
      const index = next;
      next += 1;
      await rest.run(index);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(MAX_IN_FLIGHT, rest.total - rest.from) }, async () => worker()),
  );
};

// R16a: the caller's withdrawal halts the waiting acquires the same way; its unsent chunks go to `unasked`.
const stopSignalOf = (stopper: AbortController, input: Withdrawable): AbortSignal =>
  input.acquireSignal === undefined
    ? stopper.signal
    : AbortSignal.any([stopper.signal, input.acquireSignal]);

/**
 * R13, R15, R16: one grant per chunk, chunk 0 alone, then the rest with at most 5 in flight; a click's page of
 * exactly two chunks is asked at once, because the user waits for both. The
 * top-level `archived` is chunk 0's record; every chunk's parent is the caller's search record.
 */
export const fetchChunks = async (
  deps: SendDeps,
  input: FetchChunksInput,
): Promise<ClientResult<Trade2FetchOutcome>> => {
  if (input.signal.aborted) {
    return { ok: false, error: abortedFailure('aborted before a grant'), archived: null };
  }
  // S22 R1: the game's fetch path, PoE2's when the deps name no game.
  const split = toChunks(pathsFor(deps.game ?? 'poe2').fetch, input.ids, input.queryId);
  if (!split.ok) {
    return split;
  }
  const chunks = split.value;
  const ends: ChunkEnd[] = [];
  // Aborts every waiting acquire once a chunk answers a stop (R13, AC30); a granted request goes on.
  const stopper = new AbortController();
  const stop = { signal: stopSignalOf(stopper, input) };
  // S27 R17: after a chunk home was asked again for, the call's later chunks go on home only.
  const route = { deps };

  const stopOn = stopWith(stopper);
  const run = async (index: number): Promise<SendOutcome<'fetch'>> => {
    const chunk = chunks[index];
    if (chunk === undefined) {
      throw new Error(`no chunk ${String(index)}`);
    }
    const sent = await sendOne(route.deps, {
      kind: 'fetch',
      priority: input.priority,
      origin: input.origin,
      signal: input.signal,
      acquireSignal: stop.signal,
      ...hooksOf(input),
      request: { method: 'GET', path: chunk.path, body: null },
      league: input.league,
      queryId: input.queryId,
      parentId: input.parentId,
      chunk: { index, of: chunks.length },
      namesOwnAccount: false,
      onError: stopOn,
    });
    route.deps = sent.retried ? { ...deps, choose: () => [] } : route.deps;
    ends[index] = endOf(chunk.ids, sent, stop.signal);
    // The end onError was not told of: another identity's first attempt that home then refused to repeat (S27 R17).
    if (!sent.result.ok) {
      stopOn(sent.result.error);
    }
    return sent;
  };

  if (chunks.length === 0) {
    return outcomeOf(chunks, ends, null);
  }
  const isPair = input.priority === 'click' && chunks.length === 2;
  const [first] = await Promise.all([run(0), isPair ? run(1) : null]);
  await runRest(
    { from: isPair ? 2 : 1, total: chunks.length, run },
    () =>
      // R13, R16: no grant is asked after a stop or an abort.
      stop.signal.aborted || input.signal.aborted,
  );
  return outcomeOf(chunks, ends, first.archived);
};
