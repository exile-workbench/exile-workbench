// The port of the overlay's page server (S6 R46). The OS picks one, and it may pick a port Chromium refuses to open
// (`ERR_UNSAFE_PORT`: the page stays blank; Node's fetch refuses the same ones as "bad port"). Exports listenForPage (apt/0005) and REFUSED_PORTS.

/** The ports over 1023 of Chromium's and the fetch standard's block list. */
export const REFUSED_PORTS: readonly number[] = Object.freeze([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10_080,
]);

/** The members of Node's http server used here. */
export type PageServer = {
  readonly listen: (
    at: { readonly port: number; readonly host: string },
    listening: () => void,
  ) => unknown;
  readonly once: (event: 'error', failed: (error: Error) => void) => unknown;
  readonly off: (event: 'error', failed: (error: Error) => void) => unknown;
  readonly on: (event: 'error', told: (error: Error) => void) => unknown;
  readonly address: () => unknown;
  readonly close: (closed: () => void) => unknown;
};

const portOf = (server: PageServer): number => {
  const at = server.address();
  const port: unknown = typeof at === 'object' && at !== null ? Reflect.get(at, 'port') : undefined;
  if (typeof port !== 'number') {
    throw new TypeError('the page server has no TCP address');
  }
  return port;
};

const listenOnce = async (
  server: PageServer,
  at: { readonly port: number; readonly host: string },
): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(at, () => {
      server.off('error', reject);
      resolve(portOf(server));
    });
  });

/**
 * Listens and answers the port; a refused port the OS picked (`port` 0) is let go for another. `told` gets each later error of
 * the server: one with no listener would end the app.
 */
export const listenForPage = async (
  server: PageServer,
  at: { readonly port: number; readonly host: string },
  told: (error: Error) => void,
): Promise<number> => {
  const port = await listenOnce(server, at);
  if (at.port !== 0 || !REFUSED_PORTS.includes(port)) {
    server.on('error', told);
    return port;
  }
  await new Promise<void>((resolve) => {
    server.close(resolve);
  });
  return listenForPage(server, at, told);
};
