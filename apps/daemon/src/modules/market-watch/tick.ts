// The market-watch tick (S12b R1-R3, R6, R7, R17, R24): the queue's first 3 listings, one pass each, a cold start
// only as the first pass and the tick's last, a bank refusal ending the passes, each miss deferred. A pass starts only
// while the bank has room for its searches (R18).
import type { LeagueId } from '@exile-workbench/contracts';
import { deferredUntilOf, pickSource, queueOf, type SourcePick } from '@exile-workbench/pricing';
import type { OwnListing, QueueView } from '@exile-workbench/store';
import type { TickOutcome } from '@exile-workbench/workers';
import { MARKET_WATCH_INTERVAL_MS } from './job.ts';
import { defers, messageOf, missed, type MissClass, type PassResult } from './pass.ts';
import { currentRunOf } from './refused.ts';
import { queueReadsOf, type MarketWatchPorts } from './store-adapter.ts';
import { underLowSinceOf } from './under-low.ts';

/** D-S12bP-13: at most 3 passes a tick. */
const PASSES_PER_TICK = 3;

const PASS_INCOMPLETE: MissClass = 'pass-incomplete';

type SourceOf = Extract<SourcePick, { kind: 'replay' }>;

export type TickDeps = {
  readonly ports: Pick<
    MarketWatchPorts,
    'listings' | 'queueView' | 'sourceRows' | 'defer' | 'soldMap'
  >;
  readonly league: () => LeagueId | null;
  readonly nowMs: () => number;
  /** R18: true while the bank has room for every search one replay may send. */
  readonly replayFits: () => boolean;
  /** R18: true while the bank has room for a cold start's normal budget. */
  readonly coldStartFits: () => boolean;
  readonly replay: (
    listing: OwnListing,
    source: Pick<SourceOf, 'row' | 'run'>,
    underLowSinceMs: number | null,
  ) => Promise<PassResult>;
  /** R19: `underLowSinceMs` is read from the tick's view, before this pass; so are the misses on an incomplete pass. */
  readonly coldStart: (
    listing: OwnListing,
    underLowSinceMs: number | null,
    passMisses: number,
  ) => Promise<PassResult>;
  readonly log: { readonly info: (line: string) => void };
};

/** R17: one pass's outcome against the listing's previous verdict. */
export const outcomeOf = (result: PassResult, previous: string | null): TickOutcome => {
  switch (result.kind) {
    case 'wrote':
      return result.verdict === previous ? 'unchanged' : 'changed';
    case 'refused-write':
      return 'failed';
    case 'missed':
      // off, aborted and no-input send nothing and defer nothing: the bank, the daemon or game data said stop.
      return ['bank-refused', 'off', 'aborted', 'no-input'].includes(result.miss)
        ? 'yielded'
        : 'unchanged';
  }
};

const RANK: readonly TickOutcome[] = ['failed', 'changed', 'yielded', 'unchanged'] as const;

/** R17: the first of failed, changed, yielded, unchanged any pass answered, unchanged for none. */
export const tickOutcomeOf = (outcomes: readonly TickOutcome[]): TickOutcome =>
  RANK.find((o) => outcomes.includes(o)) ?? 'unchanged';

type Planned =
  | { readonly kind: 'replay'; readonly source: SourceOf }
  | { readonly kind: 'cold-start' }
  | { readonly kind: 'read-failed'; readonly detail: string };

/** One tick's reads: the deps, the queue view taken before any pass, the league. */
type TickRun = { readonly deps: TickDeps; readonly view: QueueView; readonly league: LeagueId };

const planOf = (run: TickRun, listing: OwnListing): Planned => {
  const rows = run.deps.ports.sourceRows(run.view, listing.listingId);
  if (!rows.ok) {
    return { kind: 'read-failed', detail: rows.error.detail };
  }
  const pick = pickSource(rows.value);
  return pick.kind === 'replay' ? { kind: 'replay', source: pick } : { kind: 'cold-start' };
};

/** R6, R7: a miss of a deferring class writes the next deferral, a refused deferral write answers failed. */
const settle = async (
  run: TickRun,
  listing: OwnListing,
  result: PassResult,
): Promise<TickOutcome> => {
  const previous = run.view.newestRun(listing.listingId)?.verdict ?? null;
  if (result.kind !== 'missed' || !defers(result.miss)) {
    return outcomeOf(result, previous);
  }
  const misses = (run.view.deferral(listing.listingId)?.misses ?? 0) + 1;
  const nowMs = run.deps.nowMs();
  const written = await run.deps.ports.defer({
    league: run.league,
    listingId: listing.listingId,
    untilMs: deferredUntilOf({ misses, intervalMs: MARKET_WATCH_INTERVAL_MS, nowMs }),
    reason: result.miss,
  });
  return written.ok ? outcomeOf(result, null) : 'failed';
};

/** S19 D18: the listing's misses while its last one waited for a complete poe.ninja pass, else 0. */
const passMissesOf = (run: TickRun, listing: OwnListing): number => {
  const deferral = run.view.deferral(listing.listingId);
  return deferral?.reason === PASS_INCOMPLETE ? deferral.misses : 0;
};

const runPass = async (
  run: TickRun,
  listing: OwnListing,
  planned: Planned,
): Promise<PassResult> => {
  const { deps } = run;
  try {
    if (planned.kind === 'read-failed') {
      return missed('store-read', planned.detail);
    }
    const since = underLowSinceOf(
      run.view.runs(listing.listingId),
      listing.ask?.indexedAtMs ?? null,
    );
    return planned.kind === 'replay'
      ? await deps.replay(listing, planned.source, since)
      : await deps.coldStart(listing, since, passMissesOf(run, listing));
  } catch (error) {
    return missed('thrown', messageOf(error));
  }
};

type Tally = {
  readonly considered: number;
  readonly wrote: number;
  readonly vanished: number;
  readonly kind: string;
};

const NO_PASS: Tally = { considered: 0, wrote: 0, vanished: 0, kind: '-' } as const;

type Step = { readonly outcome: TickOutcome; readonly tally: Tally; readonly last: boolean };

/** One pass and what it adds to the tally; `last` ends the tick's passes (a cold start, a bank refusal). */
const step = async (
  run: TickRun,
  pass: { readonly listing: OwnListing; readonly planned: Planned },
  tally: Tally,
): Promise<Step> => {
  const { listing, planned } = pass;
  const result = await runPass(run, listing, planned);
  const outcome = await settle(run, listing, result);
  const wrote = result.kind === 'wrote';
  return {
    outcome,
    tally: {
      considered: tally.considered + 1,
      wrote: tally.wrote + (wrote ? 1 : 0),
      vanished: tally.vanished + (wrote ? result.vanished : 0),
      kind: planned.kind === 'read-failed' ? tally.kind : planned.kind,
    },
    last: planned.kind === 'cold-start' || outcome === 'yielded',
  };
};

/**
 * What ends the tick before this pass, null when it runs. R2: a cold start past the first position, adding no outcome.
 * R18: a pass the bank has no room for, since one refused half-way pays searches for nothing; the listing stays first
 * and undeferred, so this job spends nothing until the room is there.
 */
const stopBefore = (
  planned: Planned,
  at: { readonly run: TickRun; readonly position: number },
): readonly TickOutcome[] | null => {
  if (planned.kind === 'cold-start' && at.position > 0) {
    return [];
  }
  const { replayFits, coldStartFits } = at.run.deps;
  const waits =
    (planned.kind === 'replay' && !replayFits()) ||
    (planned.kind === 'cold-start' && !coldStartFits());
  return waits ? ['yielded'] : null;
};

type Passed = { readonly outcomes: readonly TickOutcome[]; readonly tally: Tally };

/** The passes from `position` on, at most PASSES_PER_TICK in all, in queue order. */
const passes = async (
  run: TickRun & { readonly queue: readonly OwnListing[] },
  position: number,
  sofar: Passed,
): Promise<Passed> => {
  const listing = position < PASSES_PER_TICK ? run.queue[position] : undefined;
  if (listing === undefined) {
    return sofar;
  }
  const planned = planOf(run, listing);
  const stop = stopBefore(planned, { run, position });
  if (stop !== null) {
    return { ...sofar, outcomes: [...sofar.outcomes, ...stop] };
  }
  const done = await step(run, { listing, planned }, sofar.tally);
  const next = { outcomes: [...sofar.outcomes, done.outcome], tally: done.tally };
  return done.last ? next : passes(run, position + 1, next);
};

const lineOf = (league: LeagueId, t: Tally): string =>
  `market-watch tick league=${league} considered=${String(t.considered)} kind=${t.kind} wrote=${String(t.wrote)} vanished=${String(t.vanished)}`;

export const tick = async (deps: TickDeps): Promise<TickOutcome> => {
  const league = deps.league();
  if (league === null) {
    return 'unchanged';
  }
  const listings = deps.ports.listings(league);
  const sold = listings.ok ? deps.ports.soldMap(league) : null;
  const view = sold?.ok === true ? deps.ports.queueView(league) : null;
  if (!listings.ok || sold === null || !sold.ok || view === null || !view.ok) {
    deps.log.info(lineOf(league, NO_PASS));
    return 'failed';
  }
  // S12c R17: a sold listing never heads the queue, a relist after the sale reads unsold (soldMap).
  const unsold = listings.value.filter((l) => !sold.value.has(l.listingId));
  const reads = queueReadsOf(view.value, currentRunOf(view.value, deps.ports));
  const queue = queueOf(unsold, reads, deps.nowMs());
  const { outcomes, tally } = await passes({ deps, view: view.value, league, queue }, 0, {
    outcomes: [],
    tally: NO_PASS,
  });
  deps.log.info(lineOf(league, tally));
  return tickOutcomeOf(outcomes);
};
