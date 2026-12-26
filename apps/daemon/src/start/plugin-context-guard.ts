// The guard of one issued plugin context (S48 D-S48-11): the register window, the switch-off every member asks, and the refusal logged once.
import type { FastifyBaseLogger } from 'fastify';

export const CONTEXT_CLOSED = 'plugin context closed';

/** The log fields that name the plugin. */
export type At = { readonly plugin: string };

// D-S48-11: the window (routes) and the switch (every member); the first refusal logs once.
export const guardOf = (logger: FastifyBaseLogger, at: At) => {
  const state = { window: true, on: true, failed: false, logged: false };
  const refuse = (): Error => {
    if (!state.logged) {
      state.logged = true;
      logger.warn(at, 'plugin.context-closed');
    }
    return new Error(CONTEXT_CLOSED);
  };
  const live =
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      if (!state.on) {
        throw refuse();
      }
      return fn(...args);
    };
  return { state, refuse, live, ending: new AbortController() };
};

export type Guard = ReturnType<typeof guardOf>;
