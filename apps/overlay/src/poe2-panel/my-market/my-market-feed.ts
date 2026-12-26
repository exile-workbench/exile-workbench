// The My Market widget's reads (S20 R30, R31): the Hub's loader over main's `/ew/` routes, read when the widget opens, every 3 min while it is on screen, sooner after a failure, never while it is closed. Stored rows only: no path here sends a trade request.
import {
  createMyMarketLoader,
  type MarketRead,
  type MyMarketState,
} from '@exile-workbench/contracts/my-market-load';
import type { DoorFetch } from '@exile-workbench/price-panel/adapter';
import { onUnmounted, ref, shallowRef, watch, type Ref } from 'vue';
import type { Clock } from '../../adapters/clock.ts';
import { readOver } from '../../adapters/my-market-read.ts';

const REFRESH_MS = 180_000;
export const RETRY_MS = 15_000;

/** One sentence per failure, in the player's words. */
const readErrorText = (r: MarketRead<unknown>): string => {
  switch (r.kind) {
    case 'ok':
      return '';
    case 'down':
      return r.cause;
    case 'refused':
      return `Your listings could not be read: ${r.error?.message ?? String(r.status)}.`;
    case 'unparsed':
      return 'Your listings came in a form this overlay cannot read: restart Exile Workbench.';
  }
};

export type MyMarketFeed = {
  readonly state: Readonly<Ref<MyMarketState>>;
  /** A read is on its way. */
  readonly busy: Readonly<Ref<boolean>>;
  readonly refresh: () => void;
};

type FeedDeps = {
  readonly fetch: DoorFetch;
  readonly clock: Pick<Clock, 'nowMs' | 'monoMs' | 'after'>;
};

// The loader and the one timer of its next read; `isSeen` is asked before a read is armed.
const createFeed = (isSeen: () => boolean, { fetch, clock }: FeedDeps) => {
  const loader = createMyMarketLoader({
    read: readOver(fetch),
    readErrorText,
    nowMs: clock.nowMs,
    game: 'poe2',
  });
  const state = shallowRef<MyMarketState>(loader.state());
  const busy = ref(false);
  let cancel: (() => void) | null = null;
  let askedAt: number | null = null;

  const disarm = (): void => {
    cancel?.();
    cancel = null;
  };
  // Every read re-reads the league too: the user may have switched it since.
  const refresh = (): void => {
    disarm();
    askedAt = clock.monoMs();
    busy.value = true;
    loader.resync();
  };
  const arm = (): void => {
    disarm();
    const every = state.value.kind === 'error' ? RETRY_MS : REFRESH_MS;
    const age = askedAt === null ? every : clock.monoMs() - askedAt;
    if (age >= every) {
      refresh();
    } else {
      cancel = clock.after(every - age, refresh);
    }
  };
  loader.onChange(() => {
    state.value = loader.state();
    busy.value = false;
    if (isSeen()) {
      arm();
    }
  });
  return {
    state,
    busy,
    refresh,
    arm,
    disarm,
    /** The next `arm` reads at once. */
    forget: (): void => {
      askedAt = null;
    },
    dispose: (): void => {
      disarm();
      loader.dispose();
    },
  };
};

/**
 * `open` = the user wants the widget shown, `seen` = it is on screen too. A widget opened again reads at once; one that
 * only came back with the overlay's focus reads when its answer is old. Called in a component's setup.
 */
export const useMyMarket = (
  shown: { readonly open: () => boolean; readonly seen: () => boolean },
  deps: FeedDeps,
): MyMarketFeed => {
  const feed = createFeed(shown.seen, deps);
  watch(shown.open, (isOpen) => {
    if (!isOpen) {
      feed.forget();
    }
  });
  watch(
    shown.seen,
    (isSeen) => {
      if (isSeen) {
        feed.arm();
      } else {
        feed.disarm();
      }
    },
    { immediate: true },
  );
  onUnmounted(feed.dispose);
  return { state: feed.state, busy: feed.busy, refresh: feed.refresh };
};
