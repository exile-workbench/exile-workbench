// The page's scroll position per history entry (S14 R22). Factory: createScrollMemory(page) over a small port; useScrollMemory wires it to the window. A step Back or a reload returns to where the entry was left once the screen's data made the page tall enough again, a new entry starts at the top.
import { nextTick, onMounted, onUnmounted } from 'vue';

/** What the memory needs of the page. */
export type ScrollPage = {
  /** The current history entry's key. */
  readonly entry: () => string;
  readonly top: () => number;
  /** The furthest top the content allows now. */
  readonly maxTop: () => number;
  readonly scrollTo: (top: number) => void;
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>;
};

export type ScrollMemory = {
  /** The page scrolled: kept for the current entry, unless a return to a saved place is under way. */
  readonly scrolled: () => void;
  /** The page moved to another entry: names the place to return to, reached by `settle`. */
  readonly moved: () => void;
  /** The content changed its height: goes to the awaited place once it exists. */
  readonly settle: () => void;
  /** The user took over: nothing is awaited any more. */
  readonly release: () => void;
};

const keyOf = (entry: string): string => `hub-scroll:${entry}`;

export const createScrollMemory = (page: ScrollPage): ScrollMemory => {
  const awaited: { top: number | null } = { top: null };
  return {
    scrolled: () => {
      if (awaited.top === null) {
        page.storage.setItem(keyOf(page.entry()), String(Math.round(page.top())));
      }
    },
    moved: () => {
      awaited.top = Number(page.storage.getItem(keyOf(page.entry())) ?? '0');
    },
    settle: () => {
      const top = awaited.top;
      if (top === null) {
        return;
      }
      page.scrollTo(Math.min(top, page.maxTop()));
      if (top <= page.maxTop()) {
        awaited.top = null;
      }
    },
    release: () => {
      awaited.top = null;
    },
  };
};

// A screen whose data no longer fills the page stops waiting here.
const GIVE_UP_MS = 5000;

const browserPage = (): ScrollPage => ({
  // The Navigation API's key is one per history entry; a browser without it remembers per address.
  entry: () =>
    'navigation' in window
      ? (window.navigation.currentEntry?.key ?? window.location.hash)
      : location.hash,
  top: () => window.scrollY,
  maxTop: () => document.documentElement.scrollHeight - window.innerHeight,
  scrollTo: (top) => {
    window.scrollTo(0, top);
  },
  storage: window.sessionStorage,
});

const TAKE_OVER = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/** Wires the memory to the window while the shell is mounted. */
export const useScrollMemory = (): void => {
  const memory = createScrollMemory(browserPage());
  const timer: { id: number | undefined } = { id: undefined };
  const move = (): void => {
    memory.moved();
    window.clearTimeout(timer.id);
    timer.id = window.setTimeout(memory.release, GIVE_UP_MS);
    // The next screen is in the page only after Vue's flush.
    nextTick(memory.settle).catch(memory.release);
  };
  const growth = new ResizeObserver(memory.settle);
  onMounted(() => {
    window.history.scrollRestoration = 'manual';
    window.addEventListener('scroll', memory.scrolled, { passive: true });
    window.addEventListener('popstate', move);
    window.addEventListener('hashchange', move);
    for (const name of TAKE_OVER) {
      window.addEventListener(name, memory.release, { passive: true });
    }
    growth.observe(document.body);
    move();
  });
  onUnmounted(() => {
    window.clearTimeout(timer.id);
    window.removeEventListener('scroll', memory.scrolled);
    window.removeEventListener('popstate', move);
    window.removeEventListener('hashchange', move);
    for (const name of TAKE_OVER) {
      window.removeEventListener(name, memory.release);
    }
    growth.disconnect();
  });
};
