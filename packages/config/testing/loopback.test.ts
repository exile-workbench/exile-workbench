// @layer module. loopbackFetch keeps every request on 127.0.0.1: a path that could name another host is refused before any fetch.
// lift-verified 2026-11-30 no-restricted-imports fires on node:http without it
// eslint-disable-next-line no-restricted-imports -- the test starts the loopback server the helper talks to
import { createServer } from 'node:http';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { loopbackFetch } from './loopback.ts';

describe('loopbackFetch', () => {
  it.each(['@www.example.com/x', '//www.example.com/x'])(
    'refuses the path %s with a RangeError before any request',
    async (path) => {
      await expect(
        loopbackFetch(1, path, { signal: AbortSignal.timeout(3000) }),
      ).rejects.toBeInstanceOf(RangeError);
    },
  );

  it('serves a path starting with one slash from the server on 127.0.0.1', async () => {
    const server = createServer((req, res) => {
      res.end(req.url);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;

      const response = await loopbackFetch(port, '/status?x=1', {
        signal: AbortSignal.timeout(3000),
      });

      expect(await response.text()).toBe('/status?x=1');
    } finally {
      server.close();
    }
  });
});
