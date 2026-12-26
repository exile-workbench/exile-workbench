// Stub for APT's @/web/background/IPC in the core bundle (S23 R4): the daemon has no host process, and no request
// may leave it through APT.
type AptHost = {
  readonly proxy: () => Promise<never>;
  readonly getConfig: () => Promise<never>;
  readonly sendEvent: () => void;
  readonly onEvent: () => void;
};

/** APT's Host: proxy and getConfig refuse, events go nowhere. */
export const Host: AptHost = {
  proxy: async (): Promise<never> =>
    Promise.reject(new Error('apt core: no request may leave the daemon through APT')),
  getConfig: async (): Promise<never> =>
    Promise.reject(new Error('apt core: the daemon keeps no APT config')),
  sendEvent: (): void => undefined,
  onEvent: (): void => undefined,
} as const;
