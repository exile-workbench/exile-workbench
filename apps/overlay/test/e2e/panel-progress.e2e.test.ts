// @layer e2e. S21 R36, AC28: the built overlay, every window hidden on a fake daemon, draws a paid ask's progress from
// the daemon's bus: the provisional headline with its chip, the search line and the trade-limit countdown, then the
// final headline without the chip, then the quick widget's compact block, and the host stays untouched. The /bus is a
// ws server in this file: a loopback front on the port the overlay is given answers the upgrade, checks the auth frame
// and pushes the frames of each ask's x-ew-ask, holds the first /price until the provisional is captured, and hands
// every HTTP request on to scenario-support's priceDaemon as it is.
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import {
  BusAuthFrameSchema,
  parseJson,
  PRICE_PROGRESS_KIND,
  type PriceProgress,
} from '@exile-workbench/contracts';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import type { FakeDaemon } from '../fake-daemon.ts';
import { copyItemEvent, deliver } from './cdp-client.ts';
import { e2ePaths, START_MS } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  priceDaemon,
  overlayBuilt,
  overlayFor,
} from './scenario-support.ts';

const TEST_MS = loadScaledMs(240_000);
const PATHS = e2ePaths();
const RING = readFileSync(
  join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'ring-rare.txt'),
  'utf8',
);
const WAIT_MS = 32_000;
const MAX_WAIT_S = 32;
const AUTH_REFUSED = 4401;
const HOP_HEADERS: readonly string[] = [
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
] as const;

/** The frames the bus pushes for one ask: search 2 of 5, a 32 s search-limit wait and a 3 exalted provisional. */
const progressOf = (ask: string): PriceProgress => ({
  ask,
  phase: 'searching',
  search: { n: 2, of: 5 },
  wait: { family: 'search', ms: WAIT_MS },
  provisional: { unit: 'exalted', price: 3, band: null, info: null },
});

type Front = {
  /** What the overlay is handed: the front's port, the daemon's token, a close that ends both. */
  readonly daemon: FakeDaemon;
  /** The x-ew-ask of every /price, in order. */
  readonly asks: string[];
  readonly authed: () => number;
  readonly refused: () => number;
  /** Lets the held /price go on; every later one goes on at once. */
  readonly release: () => void;
};

const bodyOf = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
};

const headersOf = (request: IncomingMessage): Record<string, string> =>
  Object.fromEntries(
    Object.entries(request.headers).flatMap(([name, value]) =>
      typeof value === 'string' && !HOP_HEADERS.includes(name) ? [[name, value]] : [],
    ),
  );

/** One request to the inner fake daemon on loopback, bounded by START_MS. */
const handOn = async (
  port: number,
  req: {
    readonly method: string;
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body: string;
  },
): Promise<{ readonly status: number; readonly text: string }> =>
  new Promise((resolve, reject) => {
    const out = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: req.method,
        path: req.url,
        headers: req.headers,
        timeout: START_MS,
      },
      (res) => {
        bodyOf(res).then((text) => {
          resolve({ status: res.statusCode ?? 502, text });
        }, reject);
      },
    );
    out.on('error', reject);
    out.on('timeout', () => {
      out.destroy(new Error('the inner fake daemon did not answer'));
    });
    out.end(req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body);
  });

/** The bus side: auth checked, a hello on success, a 4401 close otherwise; `push` sends one ask's frame to each. */
const busOf = (token: string) => {
  const wss = new WebSocketServer({ noServer: true });
  const live = new Set<WebSocket>();
  const counts = { authed: 0, refused: 0, seq: 0 };
  wss.on('connection', (socket) => {
    socket.on('error', () => undefined);
    socket.once('message', (data) => {
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : '';
      const auth = parseJson(text, BusAuthFrameSchema, 'BusAuthFrame');
      if (!auth.ok || auth.value.token !== token) {
        counts.refused += 1;
        socket.close(AUTH_REFUSED);
        return;
      }
      counts.authed += 1;
      live.add(socket);
      socket.on('close', () => live.delete(socket));
      socket.send(
        JSON.stringify({ type: 'hello', protocol: 1, version: 'e2e', revision: 'e2e', seq: 0 }),
      );
    });
  });
  const push = (progress: PriceProgress): void => {
    counts.seq += 1;
    const frame = { type: 'telemetry', seq: counts.seq, at: counts.seq, kind: PRICE_PROGRESS_KIND };
    for (const socket of live) {
      socket.send(JSON.stringify({ ...frame, data: progress }));
    }
  };
  return { wss, live, counts, push };
};

/** The loopback front over `inner`: /bus here, every HTTP request handed on, the first /price held. */
const startFront = async (inner: FakeDaemon): Promise<Front> => {
  const bus = busOf(inner.token);
  const asks: string[] = [];
  const held: (() => void)[] = [];
  const state = { holding: true };
  const hold = async (): Promise<void> => {
    if (state.holding) {
      await new Promise<void>((resolve) => {
        held.push(resolve);
      });
    }
  };
  const forward = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = await bodyOf(request);
    const url = request.url ?? '/';
    if (request.method === 'POST' && url === '/price') {
      const ask = request.headers['x-ew-ask'];
      if (typeof ask === 'string') {
        asks.push(ask);
        bus.push(progressOf(ask));
      }
      await hold();
    }
    const method = request.method ?? 'GET';
    const res = await handOn(inner.port, { method, url, headers: headersOf(request), body });
    response.writeHead(res.status, { 'content-type': 'application/json' });
    response.end(res.text);
  };
  const server = createServer((request, response) => {
    forward(request, response).catch(() => {
      response.destroy();
    });
  });
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/bus') {
      socket.destroy();
      return;
    }
    bus.wss.handleUpgrade(request, socket, head, (ws) => {
      bus.wss.emit('connection', ws, request);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the front has no TCP address');
  }
  const release = (): void => {
    state.holding = false;
    for (const go of held.splice(0)) {
      go();
    }
  };
  const close = async (): Promise<void> => {
    release();
    for (const socket of bus.live) {
      socket.terminate();
    }
    bus.wss.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    await inner.close();
  };
  return {
    daemon: { port: address.port, token: inner.token, close },
    asks,
    authed: () => bus.counts.authed,
    refused: () => bus.counts.refused,
    release,
  };
};

const Texts = z.object({
  provisional: z.boolean(),
  headline: z.string().nullable(),
  search: z.string().nullable(),
  wait: z.string().nullable(),
  compact: z.boolean(),
  steps: z.boolean(),
});

/** The block's progress texts inside `root` (the price window or the quick widget). */
const textsOf = (root: string): string => {
  const sel = JSON.stringify(`${root} .ew-price-panel`);
  return `(() => { const p = document.querySelector(${sel}); const t = (s) => p?.querySelector(s)?.textContent?.trim() ?? null; return { provisional: p?.querySelector('.ew-provisional') != null, headline: t('.ew-headline'), search: t('.ew-search'), wait: t('.ew-wait-trade'), compact: p?.querySelector('.ew-card')?.classList.contains('p-2') ?? false, steps: p?.querySelector('.ew-steps') != null }; })()`;
};

const COUNTDOWN = /^waiting for trade limit (\d+) s$/u;

// Kept at this level for frames of a real socket reaching the drawn panel in their order.
describe('panel progress, every window hidden', () => {
  overlayBuilt();

  it(
    'the provisional with its chip and search line, the final headline without it and the compact quick widget are drawn to panel-provisional.png, panel-final.png and quick-compact.png, the countdown reads at most 32 s, and the host stays untouched',
    async (test) => {
      const inner = await priceDaemon(JSON.stringify(okResponse()));
      const front = await startFront(inner.daemon);
      const run = await overlayFor(test, front.daemon);
      const cdp = run.cdp;
      const texts = async (root: string) => Texts.parse(await cdp.evaluate(textsOf(root)));
      const shots: string[] = [];
      const shoot = async (name: string): Promise<void> => {
        expectDrawn(await run.capture(name));
        shots.push(join(PATHS.out, `${name}.png`));
      };
      // Main subscribes once the launcher reported ready: the first press waits for its bus.
      await vi.waitFor(
        () => {
          expect(front.authed()).toBeGreaterThan(0);
        },
        { timeout: START_MS, interval: 25 },
      );

      await cdp.evaluate(deliver(copyItemEvent(RING)));
      const running = await vi.waitFor(
        async () => {
          const now = await texts('#price-window');
          expect(now.provisional).toBe(true);
          expect(now.headline).toBe('3');
          expect(now.search).toBe('step 2 of 5');
          expect(now.wait ?? '').toMatch(COUNTDOWN);
          return now;
        },
        { timeout: START_MS, interval: 25 },
      );
      const seconds = Number(COUNTDOWN.exec(running.wait ?? '')?.[1]);
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(MAX_WAIT_S);
      expect(front.asks).toHaveLength(1);
      expect(front.asks[0]).toMatch(/^[0-9a-f]{16}$/u);
      expect(inner.prices).toHaveLength(0);
      await shoot('panel-provisional');

      front.release();
      await vi.waitFor(
        async () => {
          const now = await texts('#price-window');
          expect(now.provisional).toBe(false);
          expect(now.headline).toBe('40');
          expect(now.search).toBeNull();
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(inner.prices).toHaveLength(1);
      await shoot('panel-final');

      const screenX = z.number().parse(await cdp.evaluate('window.screenX'));
      await cdp.evaluate(
        deliver(copyItemEvent(RING, { target: 'price-suggest-quick', x: screenX + 10, y: 300 })),
      );
      await vi.waitFor(
        async () => {
          const now = await texts('.ew-quick');
          expect(now.compact).toBe(true);
          expect(now.headline).toBe('40');
          expect(now.steps).toBe(false);
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(front.asks).toHaveLength(2);
      expect(new Set(front.asks).size).toBe(2);
      await shoot('quick-compact');

      expect(front.refused()).toBe(0);
      process.stderr.write(
        `e2e evidence panel-progress: ${shots.join(' ')} countdown ${String(seconds)} s, asks ${String(front.asks.length)}, bus auths ${String(front.authed())}\n`,
      );
      await expectNothingShown(run);
    },
    TEST_MS,
  );
});
