// The stash searches that follow his build in the stash-search widget (S6 R53, ee2/0016): asked for while the widget is on the screen and again until they are measured on the character he plays, for a hotkey once at load and at each focus of the overlay, never on a click; the widget's button and EE2's hotkey take the same text. Exports useDeadlySearch, shownSearch, deadlySlot.
import { WaystoneDangersSchema, type WaystoneDangers } from '@exile-workbench/contracts/pob';
import type { DoorFetch } from '@exile-workbench/price-panel/adapter';
import { onUnmounted, shallowRef, watch, type ShallowRef } from 'vue';
import { createClock, type Clock } from '../../adapters/clock.ts';
import { readReply } from '../../adapters/my-market-read.ts';
import { mainOriginFetch } from '../poe2-adapter.ts';
import { panelHost } from '../quick/quick-config.ts';
import { isFollowed } from '../quick/waystone-view.ts';
import {
  buildSearchesOf,
  FIXED_SEARCHES,
  readySideOf,
  type BuildSearches,
  type ShownSearch,
} from './deadly-search.ts';
import type { StashSearch } from './searches.ts';

const PATH = '/ew/waystone/dangers';
/** Over main's own hop of 10 s to the daemon. */
const READ_TIMEOUT_MS = 15_000;
/** Until the next read while the widget is on the screen: a modifier takes about a second, a failure may last. */
const AGAIN_MS = { measuring: 3000, failed: 15_000, ok: null, 'no-build': null } as const;

const againMsOf = (dangers: WaystoneDangers): number | null =>
  dangers.status === 'ok' && isFollowed(dangers.build)
    ? AGAIN_MS.measuring
    : AGAIN_MS[dangers.status];

/** One for the page, on the registered host: EE2 builds the hotkeys' texts outside of any component. It is never stored in his config. */
export const deadlySlot = (): ShallowRef<BuildSearches> => shallowRef(FIXED_SEARCHES);

/** An entry as it is shown and sent: the two ready ones follow his build, any other stands as he has it. */
export const shownSearch = (entry: StashSearch): ShownSearch => {
  const side = readySideOf(entry);
  return side === null
    ? { name: entry.name === '' ? entry.text : entry.name, text: entry.text, notes: [] }
    : (panelHost()?.deadly?.value ?? FIXED_SEARCHES)[side];
};
type Deps = {
  readonly fetch: DoorFetch;
  readonly clock: Pick<Clock, 'nowMs' | 'after'>;
};

const dangersFrom = async (fetch: DoorFetch, gone: AbortSignal): Promise<WaystoneDangers> => {
  const signal = AbortSignal.any([gone, AbortSignal.timeout(READ_TIMEOUT_MS)]);
  const read = await readReply(
    async () => fetch(PATH, { method: 'GET', signal }),
    PATH,
    WaystoneDangersSchema,
  );
  return read.kind === 'ok' ? read.value : { status: 'failed' };
};

type Entry = StashSearch & { readonly hotkey: string | null };

type StashWidget = {
  readonly isShown: () => boolean;
  /** The overlay has the focus. */
  readonly isFocused: () => boolean;
  /** His switch for the hotkeys of this widget. */
  readonly hasHotkeys: () => boolean;
  readonly entries: () => readonly Entry[];
  /** The text of an entry with a hotkey has changed. */
  readonly onHotkeyText: () => void;
};

const tell = (searches: BuildSearches): void => {
  const slot = panelHost()?.deadly;
  if (slot !== undefined) {
    slot.value = searches;
  }
};

/** One read at a time, the newest. It repeats itself only while `isShown`. */
const createReader = ({ fetch, clock }: Deps, isShown: () => boolean) => {
  let gone = new AbortController();
  let cancel = (): void => undefined;
  const rest = (): void => {
    cancel();
  };
  const stop = (): void => {
    gone.abort();
    rest();
  };
  const read = (): void => {
    stop();
    gone = new AbortController();
    const { signal } = gone;
    dangersFrom(fetch, signal)
      .then((dangers) => {
        if (signal.aborted) {
          return;
        }
        tell(buildSearchesOf(dangers, clock.nowMs()));
        const againMs = againMsOf(dangers);
        if (againMs !== null && isShown()) {
          cancel = clock.after(againMs, read);
        }
      })
      // readReply answers its failures; this one keeps a defect from claiming his build.
      .catch(() => {
        tell(FIXED_SEARCHES);
      });
  };
  return { read, rest, stop };
};

/** Called in the widget's setup. */
export const useDeadlySearch = (
  widget: StashWidget,
  deps: Deps = { fetch: mainOriginFetch, clock: createClock() },
): typeof shownSearch => {
  const ready = (): readonly Entry[] =>
    widget.entries().filter((entry) => readySideOf(entry) !== null);
  const isShown = (): boolean => widget.isShown() && ready().length > 0;
  const { read, rest, stop } = createReader(deps, isShown);
  // The hotkey works with the widget never opened, so its text follows the build without it.
  const readForHotkey = (): void => {
    if (widget.hasHotkeys() && ready().some(({ hotkey }) => hotkey !== null)) {
      read();
    }
  };

  watch(isShown, (is) => {
    rest();
    if (is) {
      read();
    }
  });
  watch(widget.isFocused, (is) => {
    if (is && !isShown()) {
      readForHotkey();
    }
  });
  if (isShown()) {
    read();
  } else {
    readForHotkey();
  }
  const stopReady = panelHost()?.onDaemonReady?.(readForHotkey);
  watch(
    () =>
      widget
        .entries()
        .filter(({ hotkey }) => hotkey !== null)
        .map((entry) => shownSearch(entry).text)
        .join('\n'),
    widget.onHotkeyText,
  );
  onUnmounted(() => {
    stop();
    stopReady?.();
  });
  return shownSearch;
};
