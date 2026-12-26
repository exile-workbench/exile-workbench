// The shop-watch tick and its job spec per game (S12a R1-R3, R14, R16, R18, R33, S28 R3): one walk of the watched account's shop,
// the sweep when the walk fell short, describe and the account check, then one poll write and the peer's update.
import type { Game, LeagueId, ListingId } from '@exile-workbench/contracts';
import type { ShopPollView, ShopWatchStore } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import type { InProcessSpec, TickOutcome } from '@exile-workbench/workers';
import type { JobLog } from '../../job-log.ts';
import { describeAndCheck, type DescribeVerdict } from './describe.ts';
import { firstPageOutcome } from './outcome.ts';
import { writePoll } from './poll.ts';
import { needsSweep, sweepShop, type SweepResult } from './sweep.ts';
import { SHOP_ORIGIN, walkShop, type WalkResult } from './walk.ts';

/** S28 R3: the PoE1 job's name and bank origin. */
export const SHOP_ORIGIN_POE1 = 'shop-watch-poe1';

/** What a game's job differs by: PoE2's is R2 word for word, PoE1's pauses while PoE2 runs (S28 R7). */
const JOB_OF = {
  poe2: { name: SHOP_ORIGIN, presence: { policy: 'ignore', unknown: 'run' } },
  poe1: { name: SHOP_ORIGIN_POE1, presence: { policy: 'pause-while-other-game', unknown: 'run' } },
} as const satisfies Readonly<Record<Game, Pick<InProcessSpec, 'name' | 'presence'>>>;

/** R2's schedule, word for word. */
export const shopWatchJobSpec = (o: {
  /** Absent = poe2. */
  readonly game?: Game;
  readonly enabled: () => boolean;
  readonly tick: (signal: AbortSignal) => Promise<TickOutcome>;
}): InProcessSpec => ({
  kind: 'in-process',
  name: JOB_OF[o.game ?? 'poe2'].name,
  game: o.game ?? 'poe2',
  intervalMs: 3_600_000,
  ceilingMs: 10_800_000,
  jitter: 0.1,
  standDownMs: 3_600_000,
  degradedAfterMs: 32_400_000,
  presence: JOB_OF[o.game ?? 'poe2'].presence,
  enabled: o.enabled,
  tick: o.tick,
});

/** The two calls a tick sends (the peer's whole client passes). */
type ShopTrade2 = Pick<Trade2Client, 'ownShopSearch' | 'fetch'>;

export type ShopTickDeps = {
  /** S28 R3: the bank origin of every request, absent = PoE2's. */
  readonly origin?: string;
  readonly trade2: () => ShopTrade2 | undefined;
  readonly store: ShopWatchStore;
  readonly ownAccounts: () => readonly string[];
  readonly league: () => LeagueId | null;
  /** The daemon clock's sleep: rejects once the signal aborts (R33). */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly wallMs: () => number;
  readonly log: JobLog;
  /** After the poll's commit only (R18). */
  readonly onCommitted: (view: ShopPollView, account: string) => void;
};

type Walked = Extract<WalkResult, { kind: 'walked' }>;

type Target = { readonly league: LeagueId; readonly account: string };

type Run = Target & {
  readonly deps: ShopTickDeps;
  readonly origin: string;
  readonly trade2: ShopTrade2;
  readonly signal: AbortSignal;
};

type Targeted =
  | { readonly kind: 'skip'; readonly reason: 'no-account' | 'no-league' }
  | { readonly kind: 'target'; readonly target: Target };

/** R1: the first non-empty name, read once per tick, and the league; else the skip reason. */
const targetOf = (deps: ShopTickDeps): Targeted => {
  const account = deps.ownAccounts().find((name) => name !== '');
  if (account === undefined) {
    return { kind: 'skip', reason: 'no-account' };
  }
  const league = deps.league();
  return league === null
    ? { kind: 'skip', reason: 'no-league' }
    : { kind: 'target', target: { league, account } };
};

/** Read at each step: the signal may abort while any await runs (R33). */
const isStopped = (signal: AbortSignal): boolean => signal.aborted;

/** R16: the account's unstamped rows the walk did not enumerate, null on a read error. */
const sweepOf = async (run: Run, walk: Walked): Promise<SweepResult | null | 'read-failed'> => {
  if (!needsSweep(walk.total, walk.ids.length) || walk.firstQueryId === null) {
    return null;
  }
  const rows = run.deps.store.listings(run.league, run.account, { gone: false });
  if (!rows.ok) {
    return 'read-failed';
  }
  const walked = new Set<ListingId>(walk.ids);
  return sweepShop(
    { trade2: run.trade2, sleep: run.deps.sleep, origin: run.origin },
    {
      league: run.league,
      queryId: walk.firstQueryId,
      parentId: walk.firstRecordId,
      candidates: rows.value.map((row) => row.listingId).filter((id) => !walked.has(id)),
      signal: run.signal,
    },
  );
};

const describeOf = async (
  run: Run,
  walk: Walked,
  sweep: SweepResult | null,
): Promise<DescribeVerdict> =>
  describeAndCheck(
    { trade2: run.trade2, newestAsks: run.deps.store.newestAsks, origin: run.origin },
    {
      league: run.league,
      account: run.account,
      ids: walk.ids,
      queryId: walk.firstQueryId ?? '',
      parentId: walk.firstRecordId,
      boundary: [...walk.boundary, ...(sweep?.listings ?? [])],
      signal: run.signal,
    },
  );

/** R14: a verdict that ends the tick before any write, null when the poll may be written. */
const refusalOf = (
  run: Run,
  verdict: DescribeVerdict,
  earlier: { readonly refused: boolean },
): TickOutcome | null => {
  switch (verdict.kind) {
    case 'ok':
      return null;
    case 'foreign':
      run.deps.log.warn({ event: 'shop-watch.foreign', league: run.league, count: verdict.count });
      return 'failed';
    case 'empty':
      return verdict.refused || earlier.refused ? 'yielded' : 'failed';
    case 'read-failed':
      return 'failed';
  }
};

/** R17, R18: one poll write, the peer told after its commit. */
const written = async (
  run: Run,
  parts: {
    readonly walk: Walked;
    readonly sweep: SweepResult | null;
    readonly verdict: DescribeVerdict;
  },
): Promise<TickOutcome> => {
  const { verdict } = parts;
  const described =
    verdict.kind === 'ok' ? verdict : { kind: 'ok' as const, fetches: 0, described: 0 };
  const poll = await writePoll(
    { store: run.deps.store, wallMs: run.deps.wallMs, log: run.deps.log },
    {
      league: run.league,
      account: run.account,
      walk: parts.walk,
      sweep: parts.sweep,
      describe: described,
    },
  );
  if (!poll.ok) {
    return 'failed';
  }
  run.deps.onCommitted(poll.value.view, run.account);
  return poll.value.outcome;
};

/** The walk's poll: sweep, describe and check, write. An abort at any wait writes nothing (R33). */
const pollOf = async (run: Run, walk: Walked): Promise<TickOutcome> => {
  const sweep = await sweepOf(run, walk);
  if (sweep === 'read-failed') {
    return 'failed';
  }
  if (isStopped(run.signal)) {
    return 'yielded';
  }
  const verdict = await describeOf(run, walk, sweep);
  const refused = refusalOf(run, verdict, {
    refused: walk.fetchRefused || (sweep?.refused ?? false),
  });
  if (refused !== null) {
    return refused;
  }
  return isStopped(run.signal) ? 'yielded' : written(run, { walk, sweep, verdict });
};

const walkOf = async (run: Run): Promise<TickOutcome> => {
  const walk = await walkShop(
    { trade2: run.trade2, sleep: run.deps.sleep, origin: run.origin },
    { league: run.league, account: run.account, signal: run.signal },
  );
  if (walk.kind === 'refused') {
    return firstPageOutcome(walk.error);
  }
  return isStopped(run.signal) ? 'yielded' : pollOf(run, walk);
};

/** One tick (R1-R3): skip, yield with no client, else walk and poll. */
export const createShopTick = (
  deps: ShopTickDeps,
): ((signal: AbortSignal) => Promise<TickOutcome>) => {
  const origin = deps.origin ?? SHOP_ORIGIN;
  let skipped: string | null = null;
  return async (signal) => {
    const targeted = targetOf(deps);
    if (targeted.kind === 'skip') {
      if (skipped !== targeted.reason) {
        deps.log.info({ event: 'shop-watch.skipped', reason: targeted.reason });
      }
      skipped = targeted.reason;
      return 'unchanged';
    }
    skipped = null;
    const trade2 = deps.trade2();
    return trade2 === undefined
      ? 'yielded'
      : walkOf({ ...targeted.target, deps, origin, trade2, signal });
  };
};
