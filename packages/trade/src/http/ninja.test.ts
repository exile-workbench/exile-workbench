// @layer unit. The poe.ninja transport's one GET, its byte cap and its stall timeout through a fake http and a fake clock.
import { describe, expect, it } from 'vitest';
import type { TransportIdentity, TransportRequest } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import {
  createNinjaTransport,
  keptNinjaHeaders,
  NINJA_MAX_BODY_BYTES,
  NINJA_TIMEOUT_MS,
} from './ninja.ts';
import type { HttpFn, HttpInit } from './shared.ts';

const identity = { id: 'own', account: null, exit: 'direct' } as const satisfies TransportIdentity;
const USER_AGENT = 'ExileWorkbench/0.1.0 (contact: user@example.com)';
const PATH = '/poe2/api/economy/exchange/current/overview?league=Standard&type=Currency';

type Call = { readonly url: string; readonly init: HttpInit };

/** A fake http answering every call with `respond()`, recording each call. */
const fakeHttp = (respond: () => Response): { readonly http: HttpFn; readonly calls: Call[] } => {
  const calls: Call[] = [];
  return {
    calls,
    http: async (url, init) => {
      calls.push({ url, init });
      return await Promise.resolve(respond());
    },
  };
};

const get = { method: 'GET', path: PATH, body: null } as const satisfies TransportRequest;

const live = (): AbortSignal => new AbortController().signal;

type Streamed = { readonly stream: ReadableStream<Uint8Array>; readonly pulls: () => number };

/** A body of `total` bytes streamed in megabyte chunks, counting the pulls. */
const streamOf = (total: number): Streamed => {
  const megabyte = 1_048_576;
  let sent = 0;
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        pulls += 1;
        if (sent >= total) {
          controller.close();
          return;
        }
        const size = Math.min(megabyte, total - sent);
        controller.enqueue(new Uint8Array(size));
        sent += size;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pulls: () => pulls };
};

/** One chunk, then nothing: the stream neither ends nor errors. */
const stalled = (): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({
    start: (controller) => {
      controller.enqueue(new Uint8Array(10));
    },
  });

const transportOf = (
  http: HttpFn,
  clock = createFakeClock(),
): ReturnType<typeof createNinjaTransport> =>
  createNinjaTransport({ http, userAgent: USER_AGENT, identity, clock: clock.mono });

describe('ninja transport', () => {
  it('one GET with the daemon User-Agent, a body streamed past 8388608 bytes aborts the read as too-large with the bytes read so far, and a stall past 30000 ms is a timeout', async () => {
    expect(NINJA_MAX_BODY_BYTES).toBe(8_388_608);
    expect(NINJA_TIMEOUT_MS).toBe(30_000);

    const ok = fakeHttp(() => new Response('{"lines":[]}', { status: 200 }));
    const answered = await transportOf(ok.http).send(get, live());
    expect(ok.calls).toHaveLength(1);
    const [call] = ok.calls;
    expect(call?.url).toBe(`https://poe.ninja${PATH}`);
    expect(call?.init.method).toBe('GET');
    expect(call?.init.redirect).toBe('manual');
    expect(call?.init.body).toBeUndefined();
    expect(call?.init.headers).toEqual({ Accept: 'application/json', 'User-Agent': USER_AGENT });
    expect(answered.ok).toBe(true);
    if (answered.ok) {
      expect(answered.value.status).toBe(200);
      expect(new TextDecoder().decode(answered.value.body)).toBe('{"lines":[]}');
    }

    const body = streamOf(16_777_216);
    const big = fakeHttp(() => new Response(body.stream, { status: 200 }));
    const tooLarge = await transportOf(big.http).send(get, live());
    expect(tooLarge).toMatchObject({
      ok: false,
      error: { kind: 'transport', cause: 'too-large', status: 200, bytesRead: 9_437_184 },
    });
    expect(body.pulls()).toBeLessThanOrEqual(9);

    const clock = createFakeClock();
    const slow = fakeHttp(() => new Response(stalled(), { status: 200 }));
    let settled = false;
    const pending = transportOf(slow.http, clock)
      .send(get, live())
      .finally(() => {
        settled = true;
      });
    await clock.advanceSettled(NINJA_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await clock.advanceSettled(1);
    expect(settled).toBe(true);
    expect(await pending).toMatchObject({
      ok: false,
      error: { kind: 'transport', cause: 'timeout', status: null },
    });
    expect(slow.calls).toHaveLength(1);
  });

  it('a body of exactly 8388608 bytes is read whole and the stall timer is cancelled', async () => {
    const clock = createFakeClock();
    const fake = fakeHttp(() => new Response(streamOf(8_388_608).stream, { status: 200 }));
    const result = await transportOf(fake.http, clock).send(get, live());
    expect(result.ok && result.value.body.byteLength).toBe(8_388_608);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('an answer that never arrives is a timeout after 30000 ms', async () => {
    const clock = createFakeClock();
    const http: HttpFn = async () => await new Promise<Response>(() => undefined);
    const pending = transportOf(http, clock).send(get, live());
    await clock.advanceSettled(NINJA_TIMEOUT_MS);
    expect(await pending).toMatchObject({ ok: false, error: { cause: 'timeout', status: null } });
  });

  it('the caller abort during a stalled read is aborted, and an aborted signal sends nothing', async () => {
    const clock = createFakeClock();
    const slow = fakeHttp(() => new Response(stalled(), { status: 200 }));
    const caller = new AbortController();
    const pending = transportOf(slow.http, clock).send(get, caller.signal);
    await clock.advanceSettled(10);
    caller.abort();
    expect(await pending).toMatchObject({ ok: false, error: { cause: 'aborted' } });
    expect(clock.pendingTimers()).toBe(0);

    const none = fakeHttp(() => new Response('{}'));
    const result = await transportOf(none.http).send(get, caller.signal);
    expect(result).toMatchObject({ ok: false, error: { cause: 'aborted' } });
    expect(none.calls).toHaveLength(0);
  });

  it('a path that leaves poe.ninja or a POST is a shape failure and sends nothing', async () => {
    const fake = fakeHttp(() => new Response('{}'));
    const transport = transportOf(fake.http);
    const away = await transport.send(
      { method: 'GET', path: '//evil.example/x', body: null },
      live(),
    );
    const post = await transport.send({ method: 'POST', path: PATH, body: '{}' }, live());
    expect(away).toMatchObject({ ok: false, error: { cause: 'shape' } });
    expect(post).toMatchObject({ ok: false, error: { cause: 'shape' } });
    expect(fake.calls).toHaveLength(0);
    expect(transport.identity).toBe(identity);
  });

  it('a thrown http is a network failure and a 302 is an http failure', async () => {
    const thrown: HttpFn = async () => await Promise.reject(new TypeError('fetch failed'));
    expect(await transportOf(thrown).send(get, live())).toMatchObject({
      ok: false,
      error: { cause: 'network', status: null, detail: 'TypeError' },
    });
    const moved = fakeHttp(() => new Response(null, { status: 302 }));
    expect(await transportOf(moved.http).send(get, live())).toMatchObject({
      ok: false,
      error: { cause: 'http', status: 302 },
    });
  });
});

describe('ninja transport on another host (S37 R2)', () => {
  it('sends to the host it names and refuses a path that leaves it', async () => {
    const ok = fakeHttp(() => new Response('{"markets":[]}', { status: 404 }));
    const cdn = createNinjaTransport({
      http: ok.http,
      userAgent: USER_AGENT,
      identity,
      clock: createFakeClock().mono,
      host: 'https://web.poecdn.com',
    });
    const path = '/api/currency-exchange/poe2/1796824800';
    const answered = await cdn.send({ method: 'GET', path, body: null }, live());
    expect(ok.calls.map((c) => c.url)).toEqual([`https://web.poecdn.com${path}`]);
    expect(answered.ok && answered.value.status).toBe(404);
    const away = await cdn.send({ method: 'GET', path: '//poe.ninja/x', body: null }, live());
    expect(away.ok ? 'sent' : away.error.cause).toBe('shape');
    expect(ok.calls).toHaveLength(1);
  });
});

describe('kept headers', () => {
  it('the archive keeps four headers, lower-cased, and drops set-cookie', () => {
    expect(
      keptNinjaHeaders({
        'Content-Type': 'application/json',
        Date: 'Sun, 29 Nov 2026 03:00:00 GMT',
        'Set-Cookie': 'a=b',
        'CF-Mitigated': 'challenge',
      }),
    ).toEqual({
      'content-type': 'application/json',
      date: 'Sun, 29 Nov 2026 03:00:00 GMT',
      'cf-mitigated': 'challenge',
    });
  });
});
