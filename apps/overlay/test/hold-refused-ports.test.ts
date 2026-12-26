// @layer module. ADR-0008: while the tests run, the OS can give no test a port that fetch and Chromium refuse.
import { createServer } from 'node:net';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { REFUSED_PORTS } from '../src/main/page-port.ts';

const isFree = async (port: number): Promise<boolean> => {
  const server = createServer();
  server.listen(port, '127.0.0.1');
  // once() rejects on the server's 'error': the port is taken.
  const got = await once(server, 'listening').then(
    () => true,
    () => false,
  );
  if (got) {
    server.close();
  }
  return got;
};

describe('the ports a browser refuses', () => {
  it('are held for the whole run, so a server on port 0 never gets one', async () => {
    // Polled: a run that shared this machine lets its ports go when it ends, and the setup takes them within its retry.
    await expect
      .poll(
        async () => {
          const free = await Promise.all(
            REFUSED_PORTS.map(async (port) => ((await isFree(port)) ? [port] : [])),
          );
          return free.flat();
        },
        { timeout: 4000, interval: 700 },
      )
      .toEqual([]);
  });
});
