// @layer module. The renderer's /config and every /ew/* answer hold no token, and the day's main log holds none after 10 price calls.
import { EventEmitter } from 'node:events';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
// eslint-disable-next-line no-restricted-imports -- the guard test runs main's routes on a real loopback server: only node:http emits the response 'close' after end()
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from '@exile-workbench/config/testing';
import {
  aptServer,
  MAIN_PORT,
  requestOf,
  type AptServer,
  type Sent,
} from '../../test/apt-server.ts';
import { startFakeDaemon, type FakeDaemon, type FakeHandler } from '../../test/fake-daemon.ts';
import { createDaemonClient, type PriceFrom } from './daemon-client/client.ts';
import { attachEwRoutes, type EwDaemon, type EwResponse } from './ew-routes.ts';
import { createMainLog } from './log.ts';

const NOW_MS = Date.UTC(2026, 9, 28, 9, 30);
const DAY_FILE = 'main-2026-10-28.log';
const OWN = `http://127.0.0.1:${String(MAIN_PORT)}`;
const PRICE_ANSWER = '{"ok":true,"kind":"ok","shown":{"price":3,"unit":"exalted"}}';
const STATUS = '{"protocol":1,"ready":true,"paused":null}';
const PRICE_BODY = '{"game":"poe2","itemText":"Rarity: Rare","unit":"exalted"}';
const PRICE_ROUTE = 'POST /price';
const STATUS_ROUTE = 'GET /status';
const IDENTITIES = '{"modules":[],"identities":[]}';

type Rig = {
  readonly fake: FakeDaemon;
  readonly server: AptServer;
  readonly logs: string;
  readonly priceBodies: string[];
  /** The `x-ew-caller` each `/price` reached the daemon with, null for none. */
  readonly priceCallers: (string | null)[];
  readonly close: () => Promise<void>;
};

const startRig = async (rigs: Rig[]): Promise<Rig> => {
  const priceBodies: string[] = [];
  const priceCallers: (string | null)[] = [];
  const price: FakeHandler = (request) => {
    priceBodies.push(request.body);
    const caller = request.headers['x-ew-caller'];
    priceCallers.push(typeof caller === 'string' ? caller : null);
    return { status: 200, body: PRICE_ANSWER };
  };
  const status: FakeHandler = () => ({ status: 200, body: STATUS });
  const fake = await startFakeDaemon({
    [PRICE_ROUTE]: price,
    [STATUS_ROUTE]: status,
    ['GET /bank/identities']: () => ({ status: 200, body: IDENTITIES }),
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'ew-routes-'));
  writeFileSync(join(dataDir, 'daemon-token'), fake.token);
  const logs = join(dataDir, 'logs');
  const log = createMainLog({
    dir: logs,
    nowMs: () => NOW_MS,
    append: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, text, 'utf8');
    },
  });
  const client = createDaemonClient({
    dataDir,
    port: fake.port,
    log,
    readText: (path) => ({ ok: true, value: readFileSync(path, 'utf8') }),
  });
  const server = aptServer();
  const running: EwDaemon = { kind: 'running', client };
  attachEwRoutes(server, { daemon: async () => Promise.resolve(running), log });
  const rig: Rig = {
    fake,
    server,
    logs,
    priceBodies,
    priceCallers,
    close: async () => {
      await fake.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  rigs.push(rig);
  return rig;
};

describe('ew routes', () => {
  const rigs: Rig[] = [];
  afterEach(async () => {
    await Promise.all(rigs.splice(0).map(async (rig) => rig.close()));
  });

  it("/config and every /ew answer hold no token and the day's main log holds none after 10 price calls", async () => {
    const rig = await startRig(rigs);
    const config = await rig.server.ask({ method: 'GET', url: '/config' });
    const status = await rig.server.ask({ method: 'GET', url: '/ew/status' });
    const lines = await rig.server.ask({ method: 'GET', url: '/ew/bank/identities' });
    expect([lines.status, lines.body]).toEqual([200, IDENTITIES]);
    const prices: Sent[] = [];
    for (let i = 0; i < 10; i += 1) {
      prices.push(
        await rig.server.ask({
          method: 'POST',
          url: '/ew/price',
          body: PRICE_BODY,
          headers: { 'content-type': 'application/json', origin: OWN },
        }),
      );
    }
    expect(status).toEqual({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: STATUS,
    });
    expect(prices.map((p) => [p.status, p.body])).toEqual(
      Array.from({ length: 10 }, () => [200, PRICE_ANSWER]),
    );
    // The token reached the daemon (the fake answers 401 without it) and the body passed unchanged.
    expect(rig.priceBodies).toEqual(Array.from({ length: 10 }, () => PRICE_BODY));
    for (const sent of [config, status, lines, ...prices]) {
      expect(JSON.stringify(sent)).not.toContain(rig.fake.token);
    }
    const log = readFileSync(join(rig.logs, DAY_FILE), 'utf8');
    expect(log.match(/ew: POST \/ew\/price -> 200/gu)).toHaveLength(10);
    // The Rate limiting popup reads both once a second: an answered read logs nothing.
    expect(log).not.toContain('ew: GET /ew/status');
    expect(log).not.toContain('ew: GET /ew/bank/identities');
    expect(log).not.toContain(rig.fake.token);
    // APT's own listener never sees /ew/ (its static handler would open the path as a file).
    expect(rig.server.saw).toEqual(['/config']);
  });

  it('refuses a foreign page origin and a rebound host with 403, never reaching the daemon', async () => {
    const rig = await startRig(rigs);
    const foreign = await rig.server.ask({
      method: 'POST',
      url: '/ew/price',
      body: PRICE_BODY,
      headers: { origin: 'http://evil.example' },
    });
    const rebound = await rig.server.ask({
      method: 'GET',
      url: '/ew/status',
      headers: { host: 'evil.example' },
    });
    expect([foreign.status, rebound.status]).toEqual([403, 403]);
    expect(rig.priceBodies).toEqual([]);
  });

  it('refuses a request with no origin whose sec-fetch-site is cross-site or same-site with 403, and serves same-origin, none and an absent one', async () => {
    const rig = await startRig(rigs);
    const askWith = async (site: string | null): Promise<number> =>
      (
        await rig.server.ask({
          method: 'GET',
          url: '/ew/status',
          headers: site === null ? {} : { 'sec-fetch-site': site },
        })
      ).status;
    const statuses = [];
    for (const site of ['cross-site', 'same-site', 'same-origin', 'none', null]) {
      statuses.push(await askWith(site));
    }
    expect(statuses).toEqual([403, 403, 200, 200, 200]);
  });

  it('logs each /ew/price on arrival with its caller and the item class and name, never the rest of the item text', async () => {
    const rig = await startRig(rigs);
    const itemText =
      'Item Class: Helmets\nRarity: Normal\nSuperior Sandsworn Tiara\n--------\nQuality: +6%';
    const ask = async (headers: Record<string, string>): Promise<Sent> =>
      rig.server.ask({
        method: 'POST',
        url: '/ew/price',
        body: JSON.stringify({ game: 'poe2', itemText, unit: 'exalted' }),
        headers: { origin: OWN, ...headers },
      });
    await ask({ 'x-ew-caller': 'quick' });
    await ask({ 'x-ew-caller': 'panel\nforged' });
    await ask({});
    const lines = readFileSync(join(rig.logs, DAY_FILE), 'utf8').split('\n');
    const asks = lines.filter((line) => line.includes('ew: price ask'));
    expect(asks.map((line) => line.slice(line.indexOf('ew: ')))).toEqual([
      'ew: price ask caller=quick item=Helmets | Superior Sandsworn Tiara',
      'ew: price ask caller=? item=Helmets | Superior Sandsworn Tiara',
      'ew: price ask caller=? item=Helmets | Superior Sandsworn Tiara',
    ]);
    expect(lines.join('\n')).not.toContain('Quality');
    // The daemon stores the caller: only a known one is passed on, a forged one never.
    expect(rig.priceCallers).toEqual(['quick', null, null]);
  });

  it('a renderer that aborts its /ew/price ask hangs up on the daemon (S6 R23a), and an ask left alone still completes', async () => {
    // The fake daemon holds the first /price until its caller hangs up, and answers every later one at once.
    const held = { first: true };
    const reached: (() => void)[] = [];
    const arrived = new Promise<void>((resolve) => {
      reached.push(resolve);
    });
    const hungUp: string[] = [];
    const fake = await startFakeDaemon({
      [PRICE_ROUTE]: async (request) => {
        if (!held.first) {
          return { status: 200, body: PRICE_ANSWER };
        }
        held.first = false;
        reached.forEach((resolve) => {
          resolve();
        });
        await request.hungUp;
        hungUp.push(request.body);
        return { status: 200, body: PRICE_ANSWER };
      },
    });
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-routes-'));
    writeFileSync(join(dataDir, 'daemon-token'), fake.token);
    const lines: string[] = [];
    const log = (line: string): void => {
      lines.push(line);
    };
    const client = createDaemonClient({
      dataDir,
      port: fake.port,
      log,
      readText: (path) => ({ ok: true, value: readFileSync(path, 'utf8') }),
    });
    const server = aptServer();
    attachEwRoutes(server, {
      daemon: async () => Promise.resolve({ kind: 'running', client }),
      log,
    });
    // The renderer's abort closes main's response before it is written: node:http emits 'close' unfinished.
    const closed = new EventEmitter();
    const written: number[] = [];
    const res: EwResponse = {
      writeHead: (status) => {
        written.push(status);
      },
      end: () => undefined,
      on: (event, listener) => {
        closed.on(event, listener);
      },
      writableFinished: false,
    };
    try {
      server.emit(
        requestOf({ method: 'POST', url: '/ew/price', body: PRICE_BODY, headers: { origin: OWN } }),
        res,
      );
      await arrived;
      closed.emit('close');
      await vi.waitFor(() => {
        expect(hungUp).toEqual([PRICE_BODY]);
        expect(lines.filter((line) => line.includes('hung up'))).toHaveLength(1);
      });
      // A hang-up is no outage: no unreachable line, no 502 logged or written to the closed response.
      expect(lines.filter((line) => /unreachable|-> 502/u.test(line))).toEqual([]);
      expect(written).toEqual([]);

      const left = await server.ask({
        method: 'POST',
        url: '/ew/price',
        body: PRICE_BODY,
        headers: { origin: OWN },
      });
      expect([left.status, left.body]).toEqual([200, PRICE_ANSWER]);
    } finally {
      await fake.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("on a real loopback server the response's close after end() is no hang-up: the answer arrives and the daemon hop's signal never aborts", async () => {
    const seen: AbortSignal[] = [];
    const client = {
      price: async (_body: string, from?: PriceFrom) => {
        if (from?.gone !== undefined) {
          seen.push(from.gone);
        }
        return Promise.resolve({
          kind: 'answer' as const,
          status: 200,
          body: PRICE_ANSWER,
          contentType: 'application/json',
          retryAfter: null,
          rateHeaders: {},
        });
      },
      status: async () => Promise.reject(new Error('not used')),
    };
    const server = createHttpServer();
    attachEwRoutes(server, {
      daemon: async () => Promise.resolve({ kind: 'running', client }),
      log: () => undefined,
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : -1;
    try {
      const response = await loopbackFetch(port, `/ew/price`, {
        signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: PRICE_BODY,
      });
      expect([response.status, await response.text()]).toEqual([200, PRICE_ANSWER]);
      // node:http emits the response's 'close' after end(): the guard reads it as finished, never as a hang-up.
      await vi.waitFor(() => {
        expect(seen).toHaveLength(1);
      });
      await new Promise((resolve) => {
        // eslint-disable-next-line no-restricted-globals -- a real 50 ms lets a late 'close' land before the read
        setTimeout(resolve, 50);
      });
      expect(seen.map((signal) => signal.aborted)).toEqual([false]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });

  it('answers 502 daemon unavailable with the launcher reason when the daemon could not start', async () => {
    const server = aptServer();
    const failed: EwDaemon = { kind: 'failed', reason: 'daemon.port-in-use: 127.0.0.1:17860' };
    attachEwRoutes(server, { daemon: async () => Promise.resolve(failed), log: () => undefined });
    const sent = await server.ask({ method: 'POST', url: '/ew/price', body: PRICE_BODY });
    expect(sent.status).toBe(502);
    expect(sent.body).toBe(
      '{"ok":false,"error":"daemon unavailable: daemon.port-in-use: 127.0.0.1:17860"}',
    );
  });

  it('S16 R34: a price ask on a failed daemon is the retry and answers the typed starting state, a status read only reports the failure', async () => {
    const server = aptServer();
    const retried: string[] = [];
    const failed: EwDaemon = {
      kind: 'failed',
      reason:
        'The daemon stopped 4 times in a row and was not restarted. Press the price key again to start it.',
      detail: 'last: exit code 1',
      daemon: { state: 'failed', elapsedSec: 0, attempt: null, of: null },
      retry: () => {
        retried.push('retry');
        return {
          kind: 'failed',
          reason: 'the daemon is starting (0 s so far)',
          daemon: { state: 'starting', elapsedSec: 0, attempt: null, of: null },
        };
      },
    };
    attachEwRoutes(server, { daemon: async () => Promise.resolve(failed), log: () => undefined });

    const status = await server.ask({ method: 'GET', url: '/ew/status' });
    expect(retried).toEqual([]);
    expect(status.body).toBe(
      JSON.stringify({
        ok: false,
        error:
          'The daemon stopped 4 times in a row and was not restarted. Press the price key again to start it.',
        detail: 'last: exit code 1',
        daemon: { state: 'failed', elapsedSec: 0, attempt: null, of: null },
      }),
    );
    const price = await server.ask({ method: 'POST', url: '/ew/price', body: PRICE_BODY });
    expect(retried).toEqual(['retry']);
    expect(price.status).toBe(502);
    expect(price.body).toBe(
      JSON.stringify({
        ok: false,
        error: 'the daemon is starting (0 s so far)',
        detail: null,
        daemon: { state: 'starting', elapsedSec: 0, attempt: null, of: null },
      }),
    );
  });
});
