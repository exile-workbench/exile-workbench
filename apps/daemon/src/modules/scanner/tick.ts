// The scanner tick (S29 R2-R4): per picked query one fetch at priority background, then one run row, with the missing
// listings as vanishes only when every asked id was answered: a partial answer judges nothing.
import type { LeagueId } from '@exile-workbench/contracts';
import type { PickedQuery, ScannerStore, ScanRunWrite } from '@exile-workbench/store';
import type { ClientError, Poe1TradeClient } from '@exile-workbench/trade';
import type { TickOutcome } from '@exile-workbench/workers';
import { clientErrorText, clientErrorYields } from '../../client-error.ts';
import type { JobLog } from '../../job-log.ts';
import { pickInputOf } from './pick.ts';

/** The job's name and bank origin (E8). */
export const SCANNER_ORIGIN = 'scanner-poe1';

type Fetch = Poe1TradeClient['fetch'];
type Answer = Awaited<ReturnType<Fetch>>;

export type ScannerTickDeps = {
  readonly store: Pick<ScannerStore, 'pick' | 'record'>;
  /** Undefined while there is no PoE1 client. */
  readonly fetch: () => Fetch | undefined;
  /** Read again by the tick: a forced Run now never sends for a disabled worker. */
  readonly enabled: () => boolean;
  readonly league: () => LeagueId | null;
  /** The trade section's own accounts: their listings are never asked. */
  readonly ownAccounts: () => readonly string[];
  readonly clock: { readonly nowMs: () => number };
  readonly log: JobLog;
  readonly perQuery?: number;
};

type Scan = {
  readonly league: LeagueId;
  readonly fetch: Fetch;
  readonly signal: AbortSignal;
};

const CANCELLED = 'cancelled';
/** GGG answered the fetch and said nothing of an asked id: no null, no listing. */
const UNANSWERED = 'unanswered';

/** Why an answer judges nothing: its short text, whether the tick yields for it, and the listings it did hold. */
type Cut = { readonly text: string; readonly yields: boolean; readonly alive: number };

const errorCut = (error: ClientError, alive: number): Cut => ({
  text: clientErrorText(error),
  yields: clientErrorYields(error),
  alive,
});

/** R4: null when every asked id was answered, with its listing or with a null. An unset `absent` proves nothing. */
const cutOf = (answer: Answer): Cut | null => {
  if (!answer.ok) {
    return errorCut(answer.error, 0);
  }
  const { complete, error, absent, listings } = answer.value;
  const alive = listings.length;
  if (complete) {
    return absent === 0 ? null : { text: UNANSWERED, yields: false, alive };
  }
  return error === null ? { text: CANCELLED, yields: true, alive } : errorCut(error, alive);
};

/** R4: a null is a vanish, only in an answer that left no asked id out. */
const vanishedOf = (picked: PickedQuery, answer: Answer): PickedQuery['listings'] => {
  const gone = new Set<string>(answer.ok ? answer.value.missing : []);
  return picked.listings.filter((listing) => gone.has(listing.listingId));
};

const runOf = (
  picked: PickedQuery,
  answer: Answer,
  at: { readonly scannedAtMs: number; readonly league: LeagueId },
): { readonly write: ScanRunWrite; readonly cut: Cut | null } => {
  const asked = picked.listings.length;
  const base = { ...at, queryId: picked.queryId, asked };
  const cut = cutOf(answer);
  if (cut !== null) {
    return { write: { ...base, alive: cut.alive, complete: false, error: cut.text }, cut };
  }
  const vanished = vanishedOf(picked, answer);
  return { write: { ...base, alive: asked - vanished.length, complete: true, vanished }, cut };
};

type ScanEnd = 'complete' | 'refused' | 'failed' | 'unwritten';

const endOf = (cut: Cut | null): ScanEnd => {
  if (cut === null) {
    return 'complete';
  }
  return cut.yields ? 'refused' : 'failed';
};

const noteAllNull = (deps: ScannerTickDeps, write: ScanRunWrite): void => {
  if (write.complete && write.alive === 0) {
    const { league, queryId, asked } = write;
    deps.log.warn({ event: 'scanner.all-null', league, queryId, asked });
  }
};

const scanOne = async (
  deps: ScannerTickDeps,
  scan: Scan,
  picked: PickedQuery,
): Promise<ScanEnd> => {
  const answer = await scan.fetch({
    league: scan.league,
    queryId: picked.queryId,
    ids: picked.listings.map((listing) => listing.listingId),
    parentId: null,
    priority: 'background',
    origin: SCANNER_ORIGIN,
    signal: scan.signal,
  });
  const at = { scannedAtMs: deps.clock.nowMs(), league: scan.league };
  const { write, cut } = runOf(picked, answer, at);
  noteAllNull(deps, write);
  const recorded = await deps.store.record(write);
  if (!recorded.ok) {
    deps.log.warn({ event: 'scanner.write-failed', code: recorded.error.code });
    return 'unwritten';
  }
  deps.log.info({
    event: 'scanner.scanned',
    league: scan.league,
    asked: write.asked,
    alive: write.alive,
    vanished: recorded.value.vanished,
    error: write.complete ? null : write.error,
  });
  return endOf(cut);
};

/** A write lost fails the tick; one complete scan is a change; a tick of refusals only yields. */
const outcomeOf = (ends: readonly ScanEnd[]): TickOutcome => {
  if (ends.includes('unwritten')) {
    return 'failed';
  }
  if (ends.includes('complete')) {
    return 'changed';
  }
  return ends.includes('failed') ? 'failed' : 'yielded';
};

const scanAll = async (
  deps: ScannerTickDeps,
  scan: Scan,
  picked: readonly PickedQuery[],
): Promise<TickOutcome> => {
  const ends: ScanEnd[] = [];
  for (const query of picked) {
    if (!scan.signal.aborted) {
      ends.push(await scanOne(deps, scan, query));
    }
  }
  return outcomeOf(ends);
};

/** One tick: at most one fetch per picked query, `unchanged` with no request when nothing is picked. */
export const scannerTick =
  (deps: ScannerTickDeps): ((signal: AbortSignal) => Promise<TickOutcome>) =>
  async (signal) => {
    // Read once: a league changed in settings applies to the next tick.
    const league = deps.enabled() ? deps.league() : null;
    const fetch = deps.fetch();
    if (league === null || fetch === undefined) {
      return 'yielded';
    }
    const picked = deps.store.pick(
      pickInputOf({
        league,
        nowMs: deps.clock.nowMs(),
        ownAccounts: deps.ownAccounts(),
        ...(deps.perQuery === undefined ? {} : { perQuery: deps.perQuery }),
      }),
    );
    if (!picked.ok) {
      deps.log.warn({ event: 'scanner.read-failed', detail: picked.error.detail });
      return 'failed';
    }
    return picked.value.length === 0
      ? 'unchanged'
      : scanAll(deps, { league, fetch, signal }, picked.value);
  };
