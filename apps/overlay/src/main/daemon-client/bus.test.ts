// @layer unit. S21 R16, AC14: main's one bus subscription over the Hub's core: the auth frame with the client's cached
// token first, the core's backoff reset by hello, 4401 clears the shared token cache, and only price.progress telemetry
// is handed on. Fake sockets and a hand-driven timer table: no socket, no real timer.
import { describe, expect, it } from 'vitest';
import { createDaemonBus, type WsLike } from './bus.ts';
import { createTokenCache } from './token-cache.ts';

const TOKEN = 'ab'.repeat(32);
const URL = 'ws://127.0.0.1:17860/bus';

type Listener = (...args: readonly unknown[]) => void;

type FakeWs = WsLike & {
  readonly sent: string[];
  readonly fire: (event: 'open' | 'message' | 'close' | 'error', ...args: unknown[]) => void;
  closed: boolean;
};

const fakeWs = (): FakeWs => {
  const listeners = new Map<string, Listener[]>();
  const ws: FakeWs = {
    sent: [],
    closed: false,
    send: (text) => {
      ws.sent.push(text);
    },
    close: () => {
      ws.closed = true;
    },
    on: (event, listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
    fire: (event, ...args) => {
      for (const listener of listeners.get(event) ?? []) {
        listener(...args);
      }
    },
  };
  return ws;
};

const rig = () => {
  const sockets: FakeWs[] = [];
  const urls: string[] = [];
  const timers = new Map<number, { readonly run: () => void; readonly ms: number }>();
  const reads: string[] = [];
  const lines: string[] = [];
  let next = 1;
  const tokens = createTokenCache({
    dataDir: 'C:\\data',
    readText: (path) => {
      reads.push(path);
      return { ok: true, value: TOKEN };
    },
  });
  const bus = createDaemonBus({
    url: () => URL,
    tokens,
    random: () => 1,
    setTimer: (run, ms) => {
      const id = next;
      next += 1;
      timers.set(id, { run, ms });
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    log: (line) => {
      lines.push(line);
    },
    socket: (url) => {
      urls.push(url);
      const ws = fakeWs();
      sockets.push(ws);
      return ws;
    },
  });
  /** Runs the one pending timer and answers its delay. */
  const fireTimer = (): number => {
    const [entry] = [...timers.entries()];
    if (entry === undefined) {
      throw new Error('no timer pending');
    }
    timers.delete(entry[0]);
    entry[1].run();
    return entry[1].ms;
  };
  const last = (): FakeWs => {
    const ws = sockets.at(-1);
    if (ws === undefined) {
      throw new Error('no socket');
    }
    return ws;
  };
  return { bus, sockets, urls, timers, reads, lines, tokens, fireTimer, last };
};

const hello = JSON.stringify({
  type: 'hello',
  protocol: 1,
  version: '0.0.0',
  revision: 'r',
  seq: 4,
});
const frame = (seq: number, over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    type: 'telemetry',
    seq,
    at: 1,
    kind: 'price.progress',
    data: { ask: '0123456789abcdef' },
    ...over,
  });

const AUTH = JSON.stringify({ type: 'auth', token: TOKEN });

/** Five closes in a row, each timer fired and the socket opened again: the delays the core waited. */
const closeFiveTimes = (r: ReturnType<typeof rig>): number[] => {
  const delays: number[] = [];
  for (let close = 0; close < 5; close += 1) {
    r.last().fire('close', 1006);
    delays.push(r.fireTimer());
    r.last().fire('open');
  }
  return delays;
};

describe('daemon bus client', () => {
  it('opens the bus URL and sends the auth frame with the cached token first at open, before any timer', () => {
    const r = rig();
    r.bus.start();

    r.last().fire('open');

    expect(r.urls).toEqual([URL]);
    expect(r.last().sent).toEqual([AUTH]);
    expect(r.timers.size).toBe(0);
  });

  it('reconnects after 1000, 2000, 4000, 8000 and 16000 ms on five closes in a row at random 1', () => {
    const r = rig();
    r.bus.start();
    r.last().fire('open');

    const delays = closeFiveTimes(r);

    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000]);
  });

  it('an authenticated hello resets the reconnect delay to 1000 ms with no second token read', () => {
    const r = rig();
    r.bus.start();
    r.last().fire('open');
    closeFiveTimes(r);

    r.last().fire('message', Buffer.from(hello), false);
    r.last().fire('close', 1006);

    expect(r.fireTimer()).toBe(1000);
    expect(r.reads).toHaveLength(1);
  });

  it('a 4401 close clears the shared cache, so the next open reads the token file once more and sends it', () => {
    const r = rig();
    r.bus.start();
    r.last().fire('open');
    r.last().fire('close', 4401);
    expect(r.reads).toHaveLength(1);

    r.fireTimer();
    r.last().fire('open');

    expect(r.reads).toHaveLength(2);
    expect(r.last().sent).toEqual([AUTH]);
  });

  it('hands on only price.progress telemetry: an event of the kind, another kind, a non-frame and a binary frame stop here', () => {
    const r = rig();
    const got: number[] = [];
    r.bus.onProgress((progress) => {
      got.push(progress.seq);
    });
    r.bus.start();
    r.last().fire('open');
    r.last().fire('message', Buffer.from(hello), false);

    r.last().fire('message', Buffer.from(frame(5, { type: 'event' })), false);
    r.last().fire('message', Buffer.from(frame(6, { kind: 'jobs.run' })), false);
    r.last().fire('message', Buffer.from('not json'), false);
    r.last().fire('message', Buffer.from(frame(7)), true);
    r.last().fire('message', Buffer.from(frame(8)), false);

    expect(got).toEqual([8]);
  });

  it('S48 R43: hands on the telemetry data of the kind a listener names only, until it stops listening', () => {
    const r = rig();
    const got: unknown[] = [];
    const kind = 'plugin.acme.sign-in';
    const stop = r.bus.onTelemetry(kind, (data) => got.push(data));
    r.bus.start();
    r.last().fire('open');
    r.last().fire('message', Buffer.from(hello), false);

    r.last().fire('message', Buffer.from(frame(5, { kind, data: { identity: 'a' } })), false);
    r.last().fire('message', Buffer.from(frame(6, { kind, type: 'event' })), false);
    r.last().fire('message', Buffer.from(frame(7, { data: { identity: 'b' } })), false);
    stop();
    r.last().fire('message', Buffer.from(frame(8, { kind, data: { identity: 'c' } })), false);

    expect(got).toEqual([{ identity: 'a' }]);
  });

  it('stop closes the open socket and leaves no timer', () => {
    const r = rig();
    r.bus.start();
    r.last().fire('open');

    r.bus.stop();

    expect(r.last().closed).toBe(true);
    expect(r.timers.size).toBe(0);
  });
});
