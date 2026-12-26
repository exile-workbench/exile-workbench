// @layer module. S34 AC7: a door's run gets one per-request signal, the caller's hang-up combined with the module's
// stop, so a caller who leaves withdraws its queued grant (the door's acquire signal) while a send runs on.
import { loopbackFetch } from '@exile-workbench/config/testing';
import { pino } from 'pino';
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { createServer } from '../../http/server.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { TOKEN } from './agent.testing.ts';
import { registerAgentScope, serveBodyDoor, serveQueryDoor } from './plugin.ts';

type Seen = { entered: boolean; aborted: boolean; reason: string };
type Held = {
  readonly seen: Seen;
  readonly run: (request: unknown, signal: AbortSignal) => Promise<never>;
};

/** A door whose run waits until its signal aborts, then records why. */
const held = (): Held => {
  const seen: Seen = { entered: false, aborted: false, reason: '' };
  const run = async (_request: unknown, signal: AbortSignal): Promise<never> =>
    new Promise<never>((_resolve, reject) => {
      seen.entered = true;
      signal.addEventListener('abort', () => {
        seen.aborted = true;
        seen.reason = String(signal.reason);
        reject(new Error('withdrawn'));
      });
    });
  return { seen, run };
};

const serveHeld = async (stop: AbortController) => {
  const app = createServer({ port: 0, token: TOKEN, logger: pino({ level: 'silent' }) });
  onTestFinished(async () => {
    await app.close();
  });
  const body = held();
  const query = held();
  const base = testModuleContext('agent');
  await registerAgentScope(
    app,
    {
      searches: { add: () => undefined, count: () => 0 },
      fetches: { add: () => undefined, count: () => 0 },
      peers: basePeers(),
      leagueOf: () => null,
      storeFor: (game) => ({ ok: false, error: { code: 'store.unavailable', game } }),
      archive: () => undefined,
      clock: base.clock,
      sessionSecrets: async () => Promise.resolve([]),
      gameDataOf: () => ({ ok: false, error: 'none' }),
      view: base.daemon.view,
      logger: { error: () => undefined },
      signal: stop.signal,
    },
    (scoped) => {
      const door = { schema: z.strictObject({}), answer: z.never(), peer: null } as const;
      serveBodyDoor(scoped, { ...door, url: '/agent/held', door: 'search', run: body.run });
      serveQueryDoor(scoped, { ...door, url: '/agent/held-q', door: 'rates', run: query.run });
    },
  );
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { body: body.seen, query: query.seen, port };
};

/** One request on a real loopback socket (the bound port names the Host), withdrawn by the returned abort. */
const open = (port: number, method: 'GET' | 'POST', path: string): AbortController => {
  const caller = new AbortController();
  loopbackFetch(port, path, {
    signal: caller.signal,
    method,
    headers: { 'x-apt-token': TOKEN, 'content-type': 'application/json' },
    ...(method === 'POST' ? { body: '{}' } : {}),
  }).catch(() => undefined);
  return caller;
};

describe('agent door signal (AC7)', () => {
  it('a caller who hangs up aborts its door run, POST and GET alike, while the module still runs', async () => {
    const stop = new AbortController();
    const served = await serveHeld(stop);
    const post = open(served.port, 'POST', '/v1/agent/held');
    const get = open(served.port, 'GET', '/v1/agent/held-q');
    await expect.poll(() => [served.body.entered, served.query.entered]).toEqual([true, true]);
    post.abort();
    get.abort();
    await expect.poll(() => [served.body.aborted, served.query.aborted]).toEqual([true, true]);
    expect(stop.signal.aborted).toBe(false);
  });

  it("the module's stop aborts a run whose caller is still connected", async () => {
    const stop = new AbortController();
    const served = await serveHeld(stop);
    const post = open(served.port, 'POST', '/v1/agent/held');
    await expect.poll(() => served.body.entered).toBe(true);
    stop.abort(new Error('module stopped'));
    await expect.poll(() => served.body.reason).toContain('module stopped');
    post.abort();
  });
});
