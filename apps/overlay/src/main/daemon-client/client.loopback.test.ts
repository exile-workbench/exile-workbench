// @layer module. A /price hop held past undici's default 300 s headers timeout, then past its 300 s body timeout, still gets its answer on a real loopback socket with fake timers; only the renderer's hang-up ends it.
import { createServer, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDaemonClient } from './client.ts';

const PRICE_BODY = '{"item":"Rarity: Rare"}';
const PRICE_ANSWER = '{"ok":true}';
/** Past undici's default `headersTimeout` and `bodyTimeout` of 300 000 ms. */
const PAST_DEFAULT_MS = 301_000;
const TOKEN = 'c'.repeat(64);

/** A promise and the function that settles it. */
const signalled = () => {
  const { promise: fired, resolve } = Promise.withResolvers<undefined>();
  const fire = (): void => {
    resolve(undefined);
  };
  return { fired, fire };
};

/** The daemon's moments: request in, headers out, then the body; each step waits for the test's go. */
const heldSteps = () => ({
  arrived: signalled(),
  sendHeaders: signalled(),
  headersSent: signalled(),
  sendBody: signalled(),
  hungUp: signalled(),
});

type Steps = ReturnType<typeof heldSteps>;

/** Headers once the test says so, the body once it says so again. */
const answerInSteps = async (response: ServerResponse, steps: Steps): Promise<void> => {
  await steps.sendHeaders.fired;
  response.writeHead(200, { 'content-type': 'application/json' });
  response.flushHeaders();
  steps.headersSent.fire();
  await steps.sendBody.fired;
  response.end(PRICE_ANSWER);
};

/** A daemon on 127.0.0.1 and an OS-chosen port that answers every request step by step. */
const startHeldDaemon = async (steps: Steps) => {
  const server = createServer((request, response) => {
    request.resume();
    response.on('close', () => {
      if (!response.writableFinished) {
        steps.hungUp.fire();
      }
    });
    steps.arrived.fire();
    answerInSteps(response, steps).catch(() => {
      response.destroy();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the held daemon has no TCP address');
  }
  return {
    port: address.port,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
};

const clientOn = (port: number) =>
  createDaemonClient({
    dataDir: 'C:\\ew-data',
    port,
    log: () => undefined,
    readText: () => ({ ok: true, value: TOKEN }),
  });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('daemon client /price hop on a loopback socket', () => {
  // One fake clock for both waits: undici keeps its low-resolution timer per process, so a second fake clock in the file would leave it orphaned.
  it('a /price answer whose headers come after 301 s and whose body comes 301 s later still arrives whole', async () => {
    const steps = heldSteps();
    const daemon = await startHeldDaemon(steps);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    try {
      const pending = clientOn(daemon.port).price(PRICE_BODY);
      await steps.arrived.fired;
      await vi.advanceTimersByTimeAsync(PAST_DEFAULT_MS);
      steps.sendHeaders.fire();
      await steps.headersSent.fired;
      await vi.advanceTimersByTimeAsync(PAST_DEFAULT_MS);
      steps.sendBody.fire();

      const answer = await pending;

      expect(answer).toMatchObject({ kind: 'answer', status: 200, body: PRICE_ANSWER });
    } finally {
      vi.useRealTimers();
      await daemon.close();
    }
  });

  // The Agent and the fetch are one undici: Electron's built-in fetch bundles another undici than the npm Agent's.
  it("a /price hop goes through undici's own fetch, never the runtime's built-in one", async () => {
    const steps = heldSteps();
    const daemon = await startHeldDaemon(steps);
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('the built-in fetch was called')));
    try {
      const pending = clientOn(daemon.port).price(PRICE_BODY);
      steps.sendHeaders.fire();
      steps.sendBody.fire();

      const answer = await pending;

      expect(answer).toMatchObject({ kind: 'answer', status: 200, body: PRICE_ANSWER });
    } finally {
      await daemon.close();
    }
  });

  it('the renderer hang-up still ends a held /price hop', async () => {
    const steps = heldSteps();
    const daemon = await startHeldDaemon(steps);
    const gone = new AbortController();
    try {
      const pending = clientOn(daemon.port).price(PRICE_BODY, {
        caller: 'panel',
        gone: gone.signal,
      });
      await steps.arrived.fired;
      gone.abort();

      const answer = await pending;
      await steps.hungUp.fired;

      expect(answer).toEqual({ kind: 'hung-up', cause: 'the renderer hung up' });
    } finally {
      await daemon.close();
    }
  });
});
