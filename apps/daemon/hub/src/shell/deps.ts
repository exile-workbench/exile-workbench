// HUB_DEPS (S14 HS9, R32): the page's one test seam. App.vue provides the real reads and bus hooks, a test provides a fake. A component takes its deps once in setup and keeps the object.
import { inject, type InjectionKey } from 'vue';
import type { BusFrame } from '@exile-workbench/contracts';
import type { hubFetch, hubRead } from './api.ts';

export type HubDeps = {
  readonly read: typeof hubRead;
  readonly fetch: typeof hubFetch;
  readonly on: (kind: string, handler: (frame: BusFrame) => void) => () => void;
  readonly onResync: (read: () => void) => () => void;
};

export const HUB_DEPS: InjectionKey<HubDeps> = Symbol('HUB_DEPS');

/** The provided deps, taken once in setup: every later read uses the returned object. */
export const useHubDeps = (): HubDeps => {
  const deps = inject(HUB_DEPS, null);
  if (deps === null) {
    throw new Error('no HUB_DEPS provider');
  }
  return deps;
};
