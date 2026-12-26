// The poll write (S12a R17, R20-R25): one tick's union judged once against the inputs read at its start, its stamps
// built from the account's unstamped rows, one recordPoll, then the relist, anomaly and tick logs after the commit.
import { createHash } from 'node:crypto';
import type { LeagueId, ListingId, Result } from '@exile-workbench/contracts';
import type {
  GoneKind,
  JudgeInputs,
  OwnListing,
  RecordedPoll,
  ShopPollView,
  ShopPollWrite,
  ShopWatchStore,
} from '@exile-workbench/store';
import { anomaliesOf, evidenceOf, judgeShopPoll, type JudgeDecision } from './judge.ts';
import { pollOutcome } from './outcome.ts';
import { STOPS, type WalkResult } from './walk.ts';

const FAILED_PAGE = 'a page failed: ';

/** D-S12aP-7: a walk that did not run to its end stamps nothing, whatever its union says. */
const isInterrupted = (stopped: string | null): boolean =>
  stopped === STOPS.budget ||
  stopped === STOPS.rateLimited ||
  stopped === STOPS.aborted ||
  (stopped?.startsWith(FAILED_PAGE) ?? false);

type PollLog = {
  readonly info: (fields: Readonly<Record<string, unknown>>) => void;
  readonly warn: (fields: Readonly<Record<string, unknown>>) => void;
};

type PollDeps = {
  readonly store: Pick<ShopWatchStore, 'recordPoll' | 'judgeInputs' | 'listings' | 'newestPolls'>;
  readonly wallMs: () => number;
  readonly log: PollLog;
};

export type PollInput = {
  readonly league: LeagueId;
  readonly account: string;
  readonly walk: Extract<WalkResult, { kind: 'walked' }>;
  readonly sweep: { readonly resolved: readonly ListingId[]; readonly fetches: number } | null;
  readonly describe: { readonly fetches: number; readonly described: number };
};

export type WrittenPoll = {
  readonly pollId: number;
  readonly outcome: 'changed' | 'unchanged';
  readonly view: ShopPollView;
};

type Reads = {
  readonly inputs: JudgeInputs;
  readonly rows: readonly OwnListing[];
  readonly previousHash: string | null;
};

const readAll = (deps: PollDeps, input: PollInput): Reads | null => {
  const inputs = deps.store.judgeInputs(input.league, input.account);
  const rows = deps.store.listings(input.league, input.account, { gone: true });
  const newest = deps.store.newestPolls(input.league, input.account, 1);
  if (!inputs.ok || !rows.ok || !newest.ok) {
    return null;
  }
  return {
    inputs: inputs.value,
    rows: rows.value,
    previousHash: newest.value[0]?.stockHash ?? null,
  };
};

/** The walk's ids, then the sweep's ids it did not enumerate (`SW:305-308`: disjoint by construction). */
const unionOf = (input: PollInput): readonly ListingId[] => {
  const walked = new Set(input.walk.ids);
  const resolved = (input.sweep?.resolved ?? []).filter((id) => !walked.has(id));
  return [...input.walk.ids, ...resolved];
};

const stockHashOf = (ids: readonly ListingId[]): string =>
  createHash('sha256')
    .update(ids.toSorted((a, b) => (a < b ? -1 : Number(a > b))).join('\n'), 'utf8')
    .digest('hex');

type Counts = {
  readonly searched: number;
  readonly resolved: number;
  readonly seen: number;
};

/** One poll's facts before its decision: the input, the start reads, the wall time and the union. */
type PollCtx = {
  readonly input: PollInput;
  readonly reads: Reads;
  readonly ts: number;
  readonly union: readonly ListingId[];
  readonly counts: Counts;
};

const contextOf = (input: PollInput, reads: Reads, ts: number): PollCtx => {
  const union = unionOf(input);
  const searched = input.walk.ids.length;
  return {
    input,
    reads,
    ts,
    union,
    counts: { searched, resolved: union.length - searched, seen: union.length },
  };
};

/** R17, D-S12aP-7: an interrupted walk refuses with the judge's text or its stop, carrying the count. */
const decide = (ctx: PollCtx): JudgeDecision => {
  const { inputs } = ctx.reads;
  const judged = judgeShopPoll({
    seen: ctx.counts.seen,
    total: ctx.input.walk.total,
    baseline: inputs.baseline,
    lastObserved: inputs.lastObserved,
    collapse: inputs.collapse,
    nowMs: ctx.ts,
  });
  const { stopped } = ctx.input.walk;
  if (!isInterrupted(stopped)) {
    return judged;
  }
  return {
    refusal: judged.refusal ?? `the walk did not finish: ${String(stopped)}`,
    baseline: false,
    collapse: inputs.collapse,
    delist: false,
  };
};

type Stamp = ShopPollWrite['stamps'][number];

/** R20: on delist every unstamped absent row, else the vanished window of a chain with two baselines. */
const stampsOf = (ctx: PollCtx, decision: JudgeDecision): readonly Stamp[] => {
  if (decision.refusal !== null) {
    return [];
  }
  const union = new Set(ctx.union);
  const absent = ctx.reads.rows.filter((row) => row.goneAtMs === null && !union.has(row.listingId));
  const stamp =
    (kind: GoneKind) =>
    (row: OwnListing): Stamp => ({ listingId: row.listingId, kind });
  if (decision.delist) {
    return absent.map(stamp('delisted'));
  }
  const { baseline } = ctx.reads.inputs;
  const prev = baseline?.prevBaselineTs ?? null;
  if (baseline === null || prev === null) {
    return [];
  }
  return absent
    .filter((row) => prev <= row.lastSeenMs && row.lastSeenMs < baseline.ts)
    .map(stamp('vanished'));
};

/** R25: a stamping poll's audit line against the baseline it was judged by, '' when none. */
const evidence = (ctx: PollCtx, stamped: number): string => {
  const { baseline } = ctx.reads.inputs;
  const { total } = ctx.input.walk;
  if (stamped === 0 || baseline === null || total === null) {
    return '';
  }
  return evidenceOf({
    ...ctx.counts,
    total,
    baseline: {
      pollId: baseline.pollId,
      ts: baseline.ts,
      total: baseline.total,
      prevTs: baseline.prevBaselineTs,
    },
  });
};

type Built = {
  readonly write: ShopPollWrite;
  readonly decision: JudgeDecision;
  readonly lastObserved: number | null;
};

const buildWrite = (ctx: PollCtx): Built => {
  const { input, reads, ts, union } = ctx;
  const decision = decide(ctx);
  const stamps = stampsOf(ctx, decision);
  const known = new Set(reads.rows.map((row) => row.listingId));
  return {
    decision,
    lastObserved: reads.inputs.lastObserved,
    write: {
      poll: {
        ts,
        league: input.league,
        account: input.account,
        total: input.walk.total,
        ...ctx.counts,
        searches: input.walk.searches,
        fetches: input.walk.fetches + (input.sweep?.fetches ?? 0) + input.describe.fetches,
        stopped: input.walk.stopped,
        baseline: decision.baseline,
        delisted: decision.delist,
        refusal: decision.refusal,
        collapseTotal: decision.collapse?.total ?? null,
        collapsePolls: decision.collapse?.polls ?? null,
        stamped: stamps.length,
        added: union.filter((id) => !known.has(id)).length,
        stockHash: stockHashOf(union),
        evidence: evidence(ctx, stamps.length),
      },
      seenIds: union,
      stamps,
    },
  };
};

type Committed = { readonly built: Built; readonly relisted: RecordedPoll['relisted'] };

/** R21, R23, R24: every line after the commit (R18). */
const logCommitted = (deps: PollDeps, input: PollInput, committed: Committed): void => {
  const { league } = input;
  const { built, relisted } = committed;
  const { poll } = built.write;
  for (const row of relisted) {
    deps.log.info({
      event: 'shop-watch.relisted',
      league,
      listingId: row.listingId,
      pollId: row.goneAtPollId,
    });
  }
  const anomalies = anomaliesOf({
    seen: poll.seen,
    total: poll.total,
    stamped: poll.stamped,
    lastObserved: built.lastObserved,
    delist: built.decision.delist,
  });
  for (const what of anomalies) {
    deps.log.warn(
      what === 'mass-delist'
        ? { event: 'shop-watch.mass-delist', league, stamped: poll.stamped, seen: poll.seen }
        : { event: 'shop-watch.anomaly', league, what },
    );
  }
  deps.log.info({
    event: 'shop-watch.tick',
    league,
    total: poll.total ?? -1,
    searched: poll.searched,
    resolved: poll.resolved,
    described: input.describe.described,
    added: poll.added,
    stamped: poll.stamped,
    pages: input.walk.pages,
    stopped: poll.stopped,
  });
};

const viewOf = (pollId: number, poll: ShopPollWrite['poll']): ShopPollView => ({
  id: pollId,
  ts: poll.ts,
  league: poll.league,
  account: poll.account,
  total: poll.total,
  seen: poll.seen,
  baseline: poll.baseline,
  refusal: poll.refusal,
  stamped: poll.stamped,
  added: poll.added,
});

/** One poll: three reads at the start (R22), one op (R17), the logs after its commit. */
export const writePoll = async (
  deps: PollDeps,
  input: PollInput,
): Promise<Result<WrittenPoll, 'read-failed' | 'write-failed'>> => {
  const reads = readAll(deps, input);
  if (reads === null) {
    return { ok: false, error: 'read-failed' };
  }
  const built = buildWrite(contextOf(input, reads, deps.wallMs()));
  const recorded = await deps.store.recordPoll(built.write);
  if (!recorded.ok) {
    return { ok: false, error: 'write-failed' };
  }
  logCommitted(deps, input, { built, relisted: recorded.value.relisted });
  const { poll } = built.write;
  return {
    ok: true,
    value: {
      pollId: recorded.value.pollId,
      outcome: pollOutcome(poll.stockHash, reads.previousHash),
      view: viewOf(recorded.value.pollId, poll),
    },
  };
};
