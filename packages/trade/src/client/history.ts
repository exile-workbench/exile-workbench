// The merchant history call (S12c R2-R5): GET /api/trade2/history/<league> on S3's single-request path,
// acquire (family history) -> send -> observe -> classify -> archive, so every answer that reached GGG has
// its archive line before the caller reads it (E-S12c-4).
// The path: verified live 2026-10-17 (`old: TradeEgressClient.cs:384-390`, probe 42), no realm segment.
// The answer: the PoE1 shape, verified live 2026-09-01 (`old: docs/pricing-mastery/research/sales-ledger/2026-09-01-history-Allflame.json`).
import type { Result, Trade2HistoryRecord, TradeError } from '@exile-workbench/contracts';
import type { TransportFailure } from '../bank/types.ts';
import { pathsFor } from './game-paths.ts';
import { sendOne, type SendDeps } from './send.ts';
import type { ArchiveRef, CallInput, Refused } from './types.ts';
import { validateLeague } from './validate.ts';

export type HistoryInput = CallInput & { readonly league: string };

/** R4: a 200 the schema refuses is `shape`, its detail naming the first failing record index and member. */
export type HistoryError =
  TradeError | Refused | TransportFailure | { readonly kind: 'shape'; readonly detail: string };

export type HistoryResult = Result<
  { readonly records: readonly Trade2HistoryRecord[]; readonly archived: ArchiveRef | null },
  HistoryError
>;

/** One `sendOne` per call, no cache (R7). */
export const createHistory =
  (deps: SendDeps): ((input: HistoryInput) => Promise<HistoryResult>) =>
  async (input) => {
    const league = validateLeague(input.league);
    if (!league.ok) {
      return league;
    }
    const path = pathsFor(deps.game ?? 'poe2').history(league.value);
    if (!path.ok) {
      return path;
    }
    const sent = await sendOne(deps, {
      kind: 'history',
      priority: input.priority,
      origin: input.origin,
      signal: input.signal,
      request: { method: 'GET', path: path.value, body: null },
      league: league.value,
      queryId: null,
      parentId: null,
      chunk: null,
      namesOwnAccount: false,
    });
    if (sent.result.ok) {
      return { ok: true, value: { records: sent.result.value.result, archived: sent.archived } };
    }
    const error = sent.result.error;
    return error.kind === 'transport' && error.cause === 'shape'
      ? { ok: false, error: { kind: 'shape', detail: error.detail } }
      : { ok: false, error };
  };
