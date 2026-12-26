// @layer unit. S14 AC27, R24: the bus client on a fake socket and clock: auth first, live after hello, bounded backoff, no socket while hidden, resyncs on gaps and hellos, a throwing handler never stops the next.
import { describe, expect, it } from 'vitest';
import { backoffMs, type SocketLike } from '@exile-workbench/contracts/hub/bus-client';
import { createBusClient } from './bus.ts';

const TOKEN = 'ef'.repeat(32);

type FakeSocket = SocketLike & { sent: string[]; closed: boolean };

const harness = (
  random = 0.5,
): {
  client: ReturnType<typeof createBusClient>;
  sockets: FakeSocket[];
  timers: Map<number, { run: () => void; ms: number }>;
  page: { hidden: boolean };
} => {
  const sockets: FakeSocket[] = [];
  const timers = new Map<number, { run: () => void; ms: number }>();
  const page = { hidden: false };
  const ids = { next: 1 };
  const client = createBusClient({
    url: 'ws://127.0.0.1:1/bus',
    token: () => TOKEN,
    open: () => {
      const socket: FakeSocket = {
        sent: [],
        closed: false,
        send(text) {
          socket.sent.push(text);
        },
        close() {
          socket.closed = true;
        },
        onopen: null,
        onmessage: null,
        onclose: null,
      };
      sockets.push(socket);
      return socket;
    },
    setTimer: (run, ms) => {
      const id = ids.next;
      ids.next += 1;
      timers.set(id, { run, ms });
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    hidden: () => page.hidden,
    random: () => random,
  });
  return { client, sockets, timers, page };
};

const frame = (socket: FakeSocket | undefined, value: unknown): void => {
  socket?.onmessage?.({ data: JSON.stringify(value) });
};
const hello = (seq: number): unknown => ({
  type: 'hello',
  protocol: 1,
  version: '0.1.0',
  revision: 'abc',
  seq,
});
const event = (seq: number, kind = 'ninja.passed'): unknown => ({
  type: 'event',
  seq,
  at: 1,
  kind,
  data: {},
});

describe('bus client', () => {
  it('auth first, live after hello, backoff within half to whole base capped 30000, no socket while hidden, connect when shown, resync once on a seq jump and on a reconnect hello, a throwing handler does not stop the next', () => {
    const { client, sockets, timers, page } = harness();
    const resyncs = { count: 0 };
    const seen: number[] = [];
    client.onResync(() => {
      resyncs.count += 1;
    });
    client.on('ninja.passed', () => {
      throw new Error('a broken screen');
    });
    client.on('ninja.passed', (f) => {
      if (f.type !== 'hello') {
        seen.push(f.seq);
      }
    });

    client.start();
    expect(sockets).toHaveLength(1);
    sockets[0]?.onopen?.();
    expect(sockets[0]?.sent).toEqual([JSON.stringify({ type: 'auth', token: TOKEN })]);
    expect(client.state.value).toBe('reconnecting');

    frame(sockets[0], hello(3));
    expect(client.state.value).toBe('live');
    expect(resyncs.count).toBe(1);

    frame(sockets[0], event(4));
    expect(resyncs.count).toBe(1);
    frame(sockets[0], event(6));
    expect(resyncs.count).toBe(2);
    expect(seen).toEqual([4, 6]);
    sockets[0]?.onmessage?.({ data: 'not json' });
    frame(sockets[0], { type: 'event', seq: 7 });
    frame(sockets[0], event(7, 'other.kind'));
    expect(seen).toEqual([4, 6]);

    sockets[0]?.onclose?.();
    expect(client.state.value).toBe('reconnecting');
    expect([...timers.values()].map((t) => t.ms)).toEqual([750]);
    const retry = [...timers.values()][0];
    timers.clear();
    retry?.run();
    expect(sockets).toHaveLength(2);
    sockets[1]?.onopen?.();
    frame(sockets[1], hello(0));
    expect(resyncs.count).toBe(3);
    expect(client.state.value).toBe('live');

    page.hidden = true;
    client.visibility();
    expect(sockets[1]?.closed).toBe(true);
    sockets[1]?.onclose?.();
    expect(timers.size).toBe(0);
    expect(sockets).toHaveLength(2);
    page.hidden = false;
    client.visibility();
    expect(sockets).toHaveLength(3);

    for (let attempt = 0; attempt <= 6; attempt += 1) {
      const base = Math.min(1000 * 2 ** attempt, 30000);
      for (const r of [0, 0.5, 0.999]) {
        const ms = backoffMs(attempt, r);
        expect(ms).toBeGreaterThanOrEqual(base / 2);
        expect(ms).toBeLessThanOrEqual(base);
      }
    }
    expect(backoffMs(6, 0.999)).toBeLessThanOrEqual(30000);
    expect(backoffMs(5, 0)).toBe(15000);

    client.stop();
    expect(sockets[2]?.closed).toBe(true);
  });

  it('a hidden document at start holds no socket and arms no retry', () => {
    const { client, sockets, timers, page } = harness();
    page.hidden = true;
    client.start();
    expect(sockets).toHaveLength(0);
    expect(timers.size).toBe(0);
  });
});
