// The shop-watch peer (S12a R26, R27): S12b and S12c read the user's shop through it. `lastBaseline` and `account`
// answer from memory, updated only by a committed poll (R18), `listings` reads the store for the watched account.
import type { LeagueId } from '@exile-workbench/contracts';
import type { ShopPollView, ShopWatchPeer, ShopWatchStore } from '@exile-workbench/store';

export type ShopWatchPeerDeps = {
  readonly store: Pick<ShopWatchStore, 'listings'>;
  /** The watched account at define (R1), null when none. */
  readonly account: () => string | null;
  /** The newest baseline row at define, null when none or unread. */
  readonly initial: ShopPollView | null;
};

export type ShopWatchPeerHandle = ShopWatchPeer & {
  /** The tick's hook, after recordPoll resolved: a baseline poll replaces its league's `lastBaseline`. */
  readonly committed: (view: ShopPollView, account: string) => void;
};

export const createShopWatchPeer = (deps: ShopWatchPeerDeps): ShopWatchPeerHandle => {
  const baselines = new Map<LeagueId, ShopPollView>();
  if (deps.initial !== null) {
    baselines.set(deps.initial.league, deps.initial);
  }
  let watched = deps.account();
  return {
    account: () => watched,
    listings: (league, o) =>
      watched === null ? { ok: true, value: [] } : deps.store.listings(league, watched, o),
    lastBaseline: (league) => baselines.get(league) ?? null,
    committed: (view, account) => {
      watched = account;
      if (view.baseline) {
        baselines.set(view.league, view);
      }
    },
  };
};
