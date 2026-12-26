// @layer module. S14 AC13-AC17, AC20, R11-R14, R17: GET /bus on a real listen (port 0) with a ws client and a fake clock: upgrade only, the auth frame first, push only, 8 + 8 slots, the hello, the ping.
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { WebSocket } from 'ws';
import { createClock, type Clock } from '../../adapters/clock.ts';
import { createBus } from '../../bus.ts';
import { createServer } from '../../http/server.ts';
import { registerBusRoute } from './bus-route.ts';

const TOKEN = '7e'.repeat(32);

type FakeClock = Pick<Clock, 'setTimer' | 'sleep'> & { advance: (ms: number) => void };

const fakeClock = (): FakeClock => {
  const state = { now: 0 };
  const timers = new Set<{ at: number; fn: () => void }>();
  const setTimer = (ms: number, fn: () => void): (() => void) => {
    const timer = { at: state.now + ms, fn };
    timers.add(timer);
    return () => {
      timers.delete(timer);
    };
  };
  return {
    setTimer,
    sleep: async (ms) =>
      new Promise<void>((resolve) => {
        setTimer(ms, resolve);
      }),
    advance: (ms) => {
      state.now += ms;
      for (const timer of [...timers].sort((a, b) => a.at - b.at)) {
        if (timer.at <= state.now && timers.delete(timer)) {
          timer.fn();
        }
      }
    },
  };
};

type Started = {
  app: FastifyInstance;
  url: string;
  port: number;
  clock: FakeClock;
  bus: ReturnType<typeof createBus>;
  closeAll: () => Promise<void>;
};

// Values a test made, handed back once to the afterEach that disposes of them.
const createHeld = <T>(): { readonly add: (item: T) => void; readonly take: () => T[] } => {
  const items: T[] = [];
  return {
    add: (item) => {
      items.push(item);
    },
    take: () => items.splice(0),
  };
};
const opened = createHeld<FastifyInstance>();
const clients = createHeld<WebSocket>();
afterEach(async () => {
  for (const client of clients.take()) {
    if (client.readyState === WebSocket.OPEN) {
      client.terminate();
    }
  }
  await Promise.all(opened.take().map(async (app) => app.close()));
});

const start = async (): Promise<Started> => {
  const logger = pino({ level: 'silent' });
  const app = createServer({
    port: 0,
    token: TOKEN,
    logger,
    open: (method, url) => method === 'GET' && url === '/bus',
  });
  const clock = fakeClock();
  const bus = createBus({ nowMs: () => 5, log: logger });
  const { closeAll } = registerBusRoute(app, {
    bus,
    token: TOKEN,
    view: () => ({ version: '0.1.0', revision: 'abc1234' }),
    clock,
  });
  opened.add(app);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { app, url: `ws://127.0.0.1:${String(port)}/bus`, port, clock, bus, closeAll };
};

type Client = {
  socket: WebSocket;
  frames: unknown[];
  closed: Promise<{ code: number; reason: string }>;
};

const connect = async (url: string, origin?: string): Promise<Client> => {
  const socket = new WebSocket(url, {
    autoPong: false,
    ...(origin === undefined ? {} : { origin }),
  });
  clients.add(socket);
  const frames: unknown[] = [];
  socket.on('message', (data: Buffer) => {
    const parsed = parseJsonText(data.toString('utf8'));
    if (!parsed.ok) {
      throw new Error(`a /bus frame is not JSON: ${parsed.error}`);
    }
    frames.push(parsed.value);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.on('close', (code, reason) => {
      resolve({ code, reason: reason.toString('utf8') });
    });
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => {
      resolve();
    });
    socket.once('error', reject);
  });
  return { socket, frames, closed };
};

const realClock = createClock();

// A hang guard on a loopback event, scaled by the gate's load factor: an event that never comes fails by name.
const EVENT_BOUND_MS = loadScaledMs(2000);

const within = async <T>(what: string, event: Promise<T>): Promise<T> => {
  const timer = { cancel: (): void => undefined };
  const late = new Promise<never>((_resolve, reject) => {
    timer.cancel = realClock.setTimer(EVENT_BOUND_MS, () => {
      reject(new Error(`no ${what} within ${String(EVENT_BOUND_MS)} ms`));
    });
  });
  try {
    return await Promise.race([event, late]);
  } finally {
    timer.cancel();
  }
};

/** Resolves once the client holds `count` frames; a close before that fails. */
const framesArrived = async (client: Client, count: number): Promise<void> =>
  within(
    `frame ${String(count)}`,
    new Promise<void>((resolve, reject) => {
      const check = (): void => {
        if (client.frames.length >= count) {
          resolve();
        }
      };
      client.socket.on('message', check);
      client.socket.once('close', () => {
        reject(new Error(`the socket closed before frame ${String(count)}`));
      });
      check();
    }),
  );

/**
 * The server has acted on everything before this call: the pong to a client ping comes back on the same stream after
 * any frame or close the server sent first (the server answers pings itself), so a close in the window fails here.
 */
const caughtUp = async (client: Client): Promise<void> =>
  within(
    'pong',
    new Promise<void>((resolve, reject) => {
      client.socket.once('pong', () => {
        resolve();
      });
      client.socket.once('close', (code) => {
        reject(new Error(`the server closed ${String(code)} before the pong`));
      });
      client.socket.ping();
    }),
  );

const authed = async (url: string): Promise<Client> => {
  const client = await connect(url);
  client.socket.send(JSON.stringify({ type: 'auth', token: TOKEN }));
  await framesArrived(client, 1);
  return client;
};

describe('bus route', () => {
  it('a plain GET answers 400, a foreign Origin upgrade 403 with no socket, and a 1025-byte frame closes 1009', async () => {
    const { app, url, port } = await start();
    const plain = await app.inject({
      method: 'GET',
      url: '/bus',
      headers: { host: `127.0.0.1:${String(port)}` },
    });
    expect(plain.statusCode).toBe(400);

    const refused = await new Promise<number>((resolve) => {
      const socket = new WebSocket(url, { origin: 'http://evil.example' });
      clients.add(socket);
      socket.on('unexpected-response', (request, response) => {
        request.destroy();
        resolve(response.statusCode ?? 0);
      });
      socket.on('open', () => {
        resolve(-1);
      });
    });
    expect(refused).toBe(403);

    const client = await authed(url);
    client.socket.send('x'.repeat(1025));
    expect((await client.closed).code).toBe(1009);
  });
});

describe('bus auth', () => {
  it('silence for 2000 ms, a wrong token, a binary frame, a frame with no token and one with an extra key close 4401 with zero frames received, the right token gets hello', async () => {
    const { url, clock } = await start();
    const silent = await connect(url);
    clock.advance(1999);
    await caughtUp(silent);
    expect(silent.frames).toEqual([]);
    clock.advance(1);
    expect(await within('close 4401', silent.closed)).toEqual({
      code: 4401,
      reason: 'unauthorized',
    });
    expect(silent.frames).toEqual([]);

    const bad = [
      JSON.stringify({ type: 'auth', token: 'ab'.repeat(32) }),
      Buffer.from(JSON.stringify({ type: 'auth', token: TOKEN })),
      JSON.stringify({ type: 'auth' }),
      JSON.stringify({ type: 'auth', token: TOKEN, extra: 1 }),
      'not json',
    ];
    for (const frame of bad) {
      const client = await connect(url);
      client.socket.send(frame);
      expect((await client.closed).code).toBe(4401);
      expect(client.frames).toEqual([]);
    }

    const good = await authed(url);
    expect(good.frames[0]).toMatchObject({ type: 'hello', protocol: 1 });
  });

  it('any frame after auth closes 4400', async () => {
    const { url } = await start();
    const client = await authed(url);
    client.socket.send(JSON.stringify({ type: 'auth', token: TOKEN }));
    expect(await client.closed).toEqual({ code: 4400, reason: 'push only' });
  });
});

describe('bus limits', () => {
  it('the 9th authenticated socket and the 9th pending socket close 4429', async () => {
    const live = await start();
    for (let i = 0; i < 8; i += 1) {
      await authed(live.url);
    }
    const ninth = await connect(live.url);
    ninth.socket.send(JSON.stringify({ type: 'auth', token: TOKEN }));
    expect(await ninth.closed).toEqual({ code: 4429, reason: 'too many Hub connections' });

    const pending = await start();
    for (let i = 0; i < 8; i += 1) {
      await connect(pending.url);
    }
    const extra = await connect(pending.url);
    expect((await extra.closed).code).toBe(4429);
  });
});

describe('bus hello', () => {
  it('after 3 frames the hello carries protocol 1, version, revision and seq 3', async () => {
    const { url, bus } = await start();
    const hub = bus.contextFor('hub');
    hub.publish('hub.a', {});
    hub.telemetry('hub.b', {});
    hub.publish('hub.c', { n: 1 });
    const client = await authed(url);
    expect(client.frames[0]).toEqual({
      type: 'hello',
      protocol: 1,
      version: '0.1.0',
      revision: 'abc1234',
      seq: 3,
    });
    hub.publish('hub.d', {});
    await framesArrived(client, 2);
    expect(client.frames[1]).toMatchObject({ type: 'event', seq: 4, kind: 'hub.d' });
  });
});

describe('bus liveness', () => {
  it('a socket with no pong is terminated at the second ping, 60000 ms after the first', async () => {
    const { url, clock } = await start();
    const client = await authed(url);
    const pings = { count: 0 };
    client.socket.on('ping', () => {
      pings.count += 1;
    });
    const pinged = new Promise<void>((resolve) => {
      client.socket.once('ping', () => {
        resolve();
      });
    });
    clock.advance(30000);
    await within('first ping', pinged);
    expect(pings.count).toBe(1);
    clock.advance(29999);
    await caughtUp(client);
    expect(client.socket.readyState).toBe(WebSocket.OPEN);
    clock.advance(1);
    expect((await within('termination', client.closed)).code).toBe(1006);
  });

  it('the stop holds a socket that never answers its 1001 close for exactly 1000 ms on the clock, then terminates it (S14 R18, AC21)', async () => {
    const { url, clock, closeAll } = await start();
    const client = await authed(url);
    // The client reads nothing: the 1001 close frame is never answered.
    client.socket.pause();
    const stop = { done: false };
    const stopping = closeAll().then(() => {
      stop.done = true;
    });

    // A few real turns for the close frame's write: the full `until` window (200 timer turns) would outlast the test.
    const turns = async (): Promise<void> => {
      for (let i = 0; i < 5; i += 1) {
        await realClock.sleep(0);
      }
    };
    await turns();
    clock.advance(999);
    await turns();
    expect(stop.done).toBe(false);
    clock.advance(1);
    await stopping;

    expect(stop.done).toBe(true);
    // Read now: the close frame the stop sent before it cut the socket.
    client.socket.resume();
    expect(await client.closed).toEqual({ code: 1001, reason: 'daemon stopping' });
  });
});
