// Stub for EE2's @/web/background/IPC in the core bundle (S6 R14): the daemon has no host process, and no request may leave it through EE2.
/** EE2's Host: proxy refuses, events go nowhere. */
export const Host = {
  proxy: async (): Promise<never> =>
    Promise.reject(new Error('ee2 core: no request may leave the daemon through EE2')),
  sendEvent: (): void => undefined,
  onEvent: (): void => undefined,
} as const;
