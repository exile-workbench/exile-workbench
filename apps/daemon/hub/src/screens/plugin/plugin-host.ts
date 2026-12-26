// The plugin page host (S48 R13, R31, R32, D-S48-5, ADR-0013): the Hub's one computed import, of a plugin page from its hashed URL on the Hub's own origin, and the hubApi the page gets: fetch held to `/hub/data/plugin-<name>/`, subscribe held to the bus kinds `plugin.<name>.`. A slot's view also gets its game and query, and is told when it is left.
import type { BusFrame } from '@exile-workbench/contracts';
import type { PluginView } from '@exile-workbench/contracts/plugins';
import { inject, onUnmounted, type InjectionKey } from 'vue';
import type { HubAnswer, HubInit } from '../../shell/api.ts';
import type { HubDeps } from '../../shell/deps.ts';

export type HubApi = {
  readonly fetch: (path: string, init?: HubInit) => Promise<HubAnswer>;
  readonly subscribe: (kind: string, handler: (frame: BusFrame) => void) => () => void;
};

/** Imports a page module by URL; a test provides a fake through PAGE_LOADER. */
export type PageLoader = (url: string) => Promise<unknown>;

// The one computed import of the Hub: Vite leaves a runtime URL alone, the CSP's script-src 'self' still applies.
const importPage: PageLoader = async (url) => import(/* @vite-ignore */ url);

export const PAGE_LOADER: InjectionKey<PageLoader> = Symbol('PAGE_LOADER');

/** The provided loader, else the real import. Taken once in setup. */
export const usePageLoader = (): PageLoader => inject(PAGE_LOADER, importPage);

/** R32: a signal per try of the calling component's page: it aborts when the next try starts and once the component is gone, where no other try starts. */
export const usePageTries = (): (() => AbortSignal) => {
  const current = { leaving: new AbortController() };
  onUnmounted(() => {
    current.leaving.abort();
  });
  return () => {
    if (!current.leaving.signal.aborted) {
      current.leaving.abort();
      current.leaving = new AbortController();
    }
    return current.leaving.signal;
  };
};

/** What a page's owner knows of its hashed URL: the URL, none served, or the read that could not tell. */
export type PageAnswer =
  | { readonly kind: 'page'; readonly url: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'unread'; readonly reason: string };

const ORIGIN = 'https://hub.invalid';

/** R13: a path that leaves the plugin's prefix (`..`, an absolute URL) is refused before any call. R32: its listeners end with the page's place. */
export const hubApiFor = (
  name: string,
  deps: Pick<HubDeps, 'fetch' | 'on'>,
  left: AbortSignal,
): HubApi => {
  const prefix = `/hub/data/plugin-${name}/`;
  const kinds = `plugin.${name}.`;
  return {
    fetch: async (path, init) => {
      const url = new URL(path, `${ORIGIN}${prefix}`);
      if (url.origin !== ORIGIN || !url.pathname.startsWith(prefix)) {
        throw new Error(`hubApi.fetch takes a path under ${prefix}, got ${path}`);
      }
      return deps.fetch(`${url.pathname}${url.search}`, init);
    },
    subscribe: (kind, handler) => {
      if (!kind.startsWith(kinds)) {
        throw new Error(`hubApi.subscribe takes a kind under ${kinds}, got ${kind}`);
      }
      if (left.aborted) {
        return () => undefined;
      }
      const off = deps.on(kind, handler);
      left.addEventListener('abort', off, { once: true });
      return () => {
        left.removeEventListener('abort', off);
        off();
      };
    },
  };
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** R13: the line a screen shows for a page that failed. */
export const failedLine = (why: unknown): string => `This plugin's page failed: ${messageOf(why)}`;

type PageTarget = {
  readonly element: HTMLElement;
  readonly api: HubApi;
  /** R31: handed to a slot's view only; a plugin's own page keeps its two arguments. */
  readonly view: PluginView | undefined;
  /** Aborts when the page's place is gone. */
  readonly left: AbortSignal;
};

const mountOf = (module: unknown): ((target: PageTarget) => unknown) | null => {
  const mount: unknown =
    typeof module === 'object' && module !== null ? Reflect.get(module, 'default') : undefined;
  return typeof mount === 'function'
    ? ({ element, api, view }) => {
        const given = view === undefined ? [element, api] : [element, api, view];
        const out: unknown = Reflect.apply(mount, undefined, given);
        return out;
      }
    : null;
};

// R31, R32: the function a view's mount answered, called once when the view is left, at once when it was left already.
const callWhenLeft = (leave: unknown, left: AbortSignal): void => {
  if (typeof leave !== 'function') {
    return;
  }
  const call = (): void => {
    const run = async (): Promise<void> => {
      await Reflect.apply(leave, undefined, []);
    };
    // The view is gone and its fault is its own: it has no place left to show a line in.
    run().catch(() => undefined);
  };
  if (left.aborted) {
    call();
  } else {
    left.addEventListener('abort', call, { once: true });
  }
};

/** R13: the imported page's default export `mount(element, hubApi)`, for a view `mount(element, hubApi, view)`, run; answers why its shape or mount failed, null when it stands. */
export const mountPluginPage = async (
  module: unknown,
  target: PageTarget,
): Promise<string | null> => {
  const run = async (): Promise<string | null> => {
    const mount = mountOf(module);
    if (mount === null) {
      return 'its default export is not mount(element, hubApi)';
    }
    const answered = await mount(target);
    if (target.view !== undefined) {
      callWhenLeft(answered, target.left);
    }
    return null;
  };
  // The page's failure is the screen's line, never the Hub's: the rest of the Hub keeps working.
  return run().then((why) => why, messageOf);
};
