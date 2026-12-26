// @layer module. TS-TEST-3: with the setup-file guard installed, a fetch beyond loopback is refused before any DNS lookup or connect, and a loopback server is served.
// eslint-disable-next-line no-restricted-imports -- the test starts the loopback server the guard must let through
import { createServer } from 'node:http';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from './loopback.ts';

const causeOf = (error: unknown): string =>
  error instanceof Error && error.cause instanceof Error ? error.cause.message : String(error);

describe('network guard', () => {
  it('refuses a fetch to an outside host and serves one to 127.0.0.1', async () => {
    // 192.0.2.1 is TEST-NET-1: never routed, so a missing guard shows as a timeout, never as traffic.
    // eslint-disable-next-line no-restricted-globals -- the guard's subject is the global fetch a test might call
    const outside = await fetch('https://192.0.2.1/', { signal: AbortSignal.timeout(3000) }).then(
      () => 'served',
      causeOf,
    );

    const server = createServer((_req, res) => {
      res.end('ok');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      const body = await (
        await loopbackFetch(port, '/', { signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS) })
      ).text();

      expect(outside).toContain('network guard: a test tried to connect to 192.0.2.1');
      expect(body).toBe('ok');
    } finally {
      server.close();
    }
  });
});
