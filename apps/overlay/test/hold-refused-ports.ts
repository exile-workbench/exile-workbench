// The vitest globalSetup that holds, for the whole run, every port fetch and Chromium refuse ("bad port", ERR_UNSAFE_PORT). Where the OS hands
// out ports from 1024 up, a daemon, a stub or a hidden browser's DevTools started on port 0 met one now and then (24.12.2026: two of four full runs).
import { createServer, type Server } from 'node:net';
import { createClock } from '../src/adapters/clock.ts';
import { REFUSED_PORTS } from '../src/main/page-port.ts';

const RETRY_MS = 500;

/** The server on the port; null when it is taken, or Windows keeps it for itself. */
const hold = async (port: number): Promise<Server | null> =>
  new Promise((resolve) => {
    const server = createServer((socket) => {
      socket.destroy();
    });
    server.once('error', () => {
      resolve(null);
    });
    // Unreferenced: a held port never keeps vitest from ending.
    server.unref().listen(port, '127.0.0.1', () => {
      resolve(server);
    });
  });

/** Holds what is free and keeps asking for the rest: another run on this machine lets its ports go when it ends. */
export const setup = async (): Promise<() => void> => {
  const held = new Map<number, Server | null>();
  const holdRest = async (): Promise<void> => {
    await Promise.all(
      REFUSED_PORTS.filter((port) => !held.has(port)).map(async (port) => {
        held.set(port, null);
        const server = await hold(port);
        if (server === null) {
          held.delete(port);
        } else {
          held.set(port, server);
        }
      }),
    );
  };
  await holdRest();
  const stop = createClock().every(RETRY_MS, () => {
    // hold() never rejects: a port it cannot have is null.
    holdRest().catch(() => undefined);
  });
  return () => {
    stop();
    for (const server of held.values()) {
      server?.close();
    }
  };
};
