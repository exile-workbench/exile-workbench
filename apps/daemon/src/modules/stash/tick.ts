// The stash-watch tick (S29 R8, R12): the skips of a scheduled tick, which the user's Run now passes, then one walk.
import { CurrencyIdSchema, type LeagueId } from '@exile-workbench/contracts';
import type { StashStore } from '@exile-workbench/store';
import type { Poe1TradeClient } from '@exile-workbench/trade';
import type { TickOutcome, Trigger } from '@exile-workbench/workers';
import type { GameView, StoredDense } from '../../define-module.ts';
import { stashPricesOf, type StashPass } from './price.ts';
import { walkStash, type StashWalk } from './walk.ts';

/** R8: half the interval. */
const YOUNG_MS = 300_000;

export type StashTickDeps = {
  readonly store: StashWalk['store'] & Pick<StashStore, 'newestComplete'>;
  /** Undefined while there is no PoE1 client. */
  readonly stashTabs: () => Poe1TradeClient['stashTabs'] | undefined;
  readonly ninja: (league: LeagueId) => StoredDense | null;
  /** Read again by the tick: a forced Run now never sends for a disabled worker. */
  readonly enabled: () => boolean;
  readonly onlyWhilePoe1Runs: () => boolean;
  readonly league: () => LeagueId | null;
  readonly account: () => string | null;
  readonly presence: () => GameView;
  readonly clock: { readonly nowMs: () => number };
  readonly log: StashWalk['log'];
  readonly publish: StashWalk['publish'];
};

type Target = Pick<StashWalk, 'league' | 'account' | 'stashTabs'>;

/** What the tick walks, read once: a league or account changed in settings applies to the next tick. */
const targetOf = (deps: StashTickDeps): Target | null => {
  const league = deps.league();
  const account = deps.account();
  const stashTabs = deps.stashTabs();
  return league === null || account === null || stashTabs === undefined
    ? null
    : { league, account, stashTabs };
};

/** The pass of the whole walk; a body with no readable block prices nothing, as no pass. */
const passOf = (dense: StoredDense | null): StashPass | null => {
  const prices = dense === null ? null : stashPricesOf(dense.body);
  return dense === null || prices === null
    ? null
    : {
        prices,
        divine: dense.pass.rates?.rateOf(CurrencyIdSchema.parse('divine')) ?? null,
        atMs: dense.ts,
      };
};

/** R8: a report that no game runs, or that PoE1 does not. No report walks. */
const poe1KnownClosed = ({ running, game }: GameView): boolean =>
  running === false && game !== 'poe2';

/** A snapshot of the future (the wall clock stepped back) is not young: the walk goes on. */
const isYoung = (ageMs: number): boolean => ageMs >= 0 && ageMs < YOUNG_MS;

/** The outcome of a skipped scheduled tick, null when it walks. A skip yields: it never stretches the interval. */
const skipOf = (deps: StashTickDeps, league: LeagueId): TickOutcome | null => {
  const newest = deps.store.newestComplete(league);
  if (!newest.ok) {
    deps.log.warn({ event: 'stash-watch.read-failed', detail: newest.error.detail });
    return 'failed';
  }
  if (newest.value !== null && isYoung(deps.clock.nowMs() - newest.value.takenAtMs)) {
    return 'yielded';
  }
  return deps.onlyWhilePoe1Runs() && poe1KnownClosed(deps.presence()) ? 'yielded' : null;
};

const walkOf = (deps: StashTickDeps, target: Target, signal: AbortSignal): StashWalk => ({
  ...target,
  store: deps.store,
  // Read once per walk: every tab is priced by one pass.
  pass: passOf(deps.ninja(target.league)),
  signal,
  nowMs: deps.clock.nowMs,
  log: deps.log,
  publish: deps.publish,
});

/** One tick. */
export const stashTick =
  (deps: StashTickDeps): ((signal: AbortSignal, trigger?: Trigger) => Promise<TickOutcome>) =>
  async (signal, trigger) => {
    const target = deps.enabled() ? targetOf(deps) : null;
    if (target === null) {
      return 'yielded';
    }
    const skipped = trigger === 'run-now' ? null : skipOf(deps, target.league);
    return skipped ?? walkStash(walkOf(deps, target, signal));
  };
