// @layer unit. S3 R2, R3, R19: the own transport's headers, contact check, redirect and body limit through a fake http.
import { describe, expect, it } from 'vitest';
import type { TransportIdentity, TransportRequest } from '../bank/types.ts';
import { createOwnTransport, MAX_BODY_BYTES, TRADE_HOST, type OwnTransportOptions } from './own.ts';
import type { HttpFn, HttpInit } from './shared.ts';

const identity = { id: 'own', account: null, exit: 'direct' } as const satisfies TransportIdentity;
const CONTACT = 'user@example.com';
const SESSION = 'abc123def456';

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

const options = (http: HttpFn, extra: Partial<OwnTransportOptions> = {}): OwnTransportOptions => ({
  identity,
  session: async () => await Promise.resolve({ ok: true, value: SESSION } as const),
  contact: CONTACT,
  version: '0.1.0',
  http,
  ...extra,
});

const search = {
  method: 'POST',
  path: '/api/trade2/search/poe2/Standard',
  body: '{"query":{}}',
} as const satisfies TransportRequest;

const live = (): AbortSignal => new AbortController().signal;

describe('own transport', () => {
  it('a POST carries exactly the four headers with the contact and version, redirect is manual and a 302 is an http failure with status 302', async () => {
    const fake = fakeHttp(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: '/login', 'x-rate-limit-policy': 'trade-search' },
        }),
    );
    const result = await createOwnTransport(options(fake.http)).send(search, live());
    expect(fake.calls).toHaveLength(1);
    const [call] = fake.calls;
    expect(call?.url).toBe(`${TRADE_HOST}/api/trade2/search/poe2/Standard`);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('manual');
    expect(call?.init.body).toBe('{"query":{}}');
    expect(call?.init.headers).toEqual({
      Accept: 'application/json',
      'User-Agent': 'ExileWorkbench/0.1.0 (contact: user@example.com)',
      Cookie: 'POESESSID=abc123def456',
      'Content-Type': 'application/json',
    });
    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: 'transport',
        cause: 'http',
        status: 302,
        headers: { location: '/login', 'x-rate-limit-policy': 'trade-search' },
      },
    });
  });

  it('a GET carries the three headers without a content type and no body', async () => {
    const fake = fakeHttp(() => new Response('{}', { status: 200 }));
    const get: TransportRequest = { method: 'GET', path: '/api/trade2/data/leagues', body: null };
    await createOwnTransport(options(fake.http)).send(get, live());
    const [call] = fake.calls;
    expect(call?.init.method).toBe('GET');
    expect(call?.init.body).toBeUndefined();
    expect(call?.init.headers).toEqual({
      Accept: 'application/json',
      'User-Agent': 'ExileWorkbench/0.1.0 (contact: user@example.com)',
      Cookie: 'POESESSID=abc123def456',
    });
  });

  it('eleven bad contacts throw and user@example.com returns a transport exposing the given identity', () => {
    const bad = [
      '',
      'a@',
      '@b',
      'a@b@c',
      'a b@c',
      'a\tb@c',
      'a\r\n@c',
      'a(b)@c',
      "a'b@c",
      'é@c',
      `${'a'.repeat(250)}@b.cd`,
    ];
    expect(bad[10]).toHaveLength(255);
    for (const contact of bad) {
      expect(() =>
        createOwnTransport(options(fakeHttp(() => new Response()).http, { contact })),
      ).toThrow('not a plain e-mail');
    }
    const transport = createOwnTransport(options(fakeHttp(() => new Response()).http));
    expect(transport.identity).toBe(identity);
    const longest = createOwnTransport(
      options(fakeHttp(() => new Response()).http, { contact: `${'a'.repeat(249)}@b.cd` }),
    );
    expect(longest.identity).toBe(identity);
  });

  it('a body that breaks off after a 429 is a network failure with its status and headers, and one broken by the abort is aborted with none', async () => {
    const broken = (onPull: () => void): Response =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: (controller) => {
            onPull();
            controller.error(new TypeError(SESSION));
          },
        }),
        { status: 429, headers: { 'retry-after': '60' } },
      );
    const lost = createOwnTransport(options(fakeHttp(() => broken(() => undefined)).http));
    expect(await lost.send(search, live())).toEqual({
      ok: false,
      error: {
        kind: 'transport',
        cause: 'network',
        status: 429,
        detail: 'TypeError',
        retryAfterMs: null,
        headers: { 'retry-after': '60' },
      },
    });

    const caller = new AbortController();
    const aborting = createOwnTransport(
      options(
        fakeHttp(() =>
          broken(() => {
            caller.abort();
          }),
        ).http,
      ),
    );
    expect(await aborting.send(search, caller.signal)).toMatchObject({
      ok: false,
      error: { cause: 'aborted', status: null },
    });
  });

  it('a body streamed to 33554433 bytes is a too-large failure', async () => {
    const megabyte = new Uint8Array(1_048_576);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (sent === MAX_BODY_BYTES) {
          controller.enqueue(new Uint8Array(1));
          sent += 1;
        } else if (sent > MAX_BODY_BYTES) {
          controller.close();
        } else {
          controller.enqueue(megabyte);
          sent += megabyte.byteLength;
        }
      },
    });
    const fake = fakeHttp(
      () => new Response(body, { status: 200, headers: { 'X-Rate-Limit-Policy': 'trade-fetch' } }),
    );
    const result = await createOwnTransport(options(fake.http)).send(search, live());
    expect(MAX_BODY_BYTES).toBe(33_554_432);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({
        kind: 'transport',
        cause: 'too-large',
        status: 200,
        bytesRead: 33_554_433,
      });
      expect(result.error.headers?.['x-rate-limit-policy']).toBe('trade-fetch');
      expect(result.error.detail.startsWith('bytes=33554433')).toBe(true);
    }
  });

  it('a 200 answers its status, lower-cased headers and exact body bytes', async () => {
    const fake = fakeHttp(
      () =>
        new Response('{"id":"x"}', {
          status: 200,
          headers: { 'X-Rate-Limit-Policy': 'trade-search' },
        }),
    );
    const result = await createOwnTransport(options(fake.http)).send(search, live());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.status).toBe(200);
      expect(result.value.headers['x-rate-limit-policy']).toBe('trade-search');
      expect(new TextDecoder().decode(result.value.body)).toBe('{"id":"x"}');
    }
  });

  it('a 429 is a response for the client to classify, not a failure', async () => {
    const fake = fakeHttp(() => new Response('{}', { status: 429 }));
    const result = await createOwnTransport(options(fake.http)).send(search, live());
    expect(result).toMatchObject({ ok: true, value: { status: 429 } });
  });

  it('a thrown http is a network failure whose detail never holds the session', async () => {
    const http: HttpFn = async () =>
      await Promise.reject(new TypeError(`bad header POESESSID=${SESSION}`));
    const result = await createOwnTransport(options(http)).send(search, live());
    expect(result).toMatchObject({ ok: false, error: { cause: 'network', status: null } });
    expect(JSON.stringify(result)).not.toContain(SESSION);
  });

  it('an aborted signal sends nothing and a throw after abort is an aborted failure', async () => {
    const fake = fakeHttp(() => new Response('{}'));
    const controller = new AbortController();
    controller.abort();
    const before = await createOwnTransport(options(fake.http)).send(search, controller.signal);
    expect(before).toMatchObject({ ok: false, error: { cause: 'aborted' } });
    expect(fake.calls).toHaveLength(0);

    const inFlight = new AbortController();
    const http: HttpFn = async () => {
      inFlight.abort();
      return await Promise.reject(new DOMException('aborted', 'AbortError'));
    };
    const during = await createOwnTransport(options(http)).send(search, inFlight.signal);
    expect(during).toMatchObject({ ok: false, error: { cause: 'aborted', status: null } });
  });

  it('a missing session or a path off the host sends nothing', async () => {
    const fake = fakeHttp(() => new Response('{}'));
    const missing = createOwnTransport(
      options(fake.http, {
        session: async () => await Promise.resolve({ ok: false, error: 'missing' } as const),
      }),
    );
    expect((await missing.send(search, live())).ok).toBe(false);
    const own = createOwnTransport(options(fake.http));
    const off = await own.send({ method: 'GET', path: '//evil.example/x', body: null }, live());
    expect(off).toMatchObject({ ok: false, error: { cause: 'shape' } });
    expect(fake.calls).toHaveLength(0);
  });

  it('ADR-0009: the answer names the cookie value it sent, unlisted, and its body echo of it is replaced', async () => {
    const fake = fakeHttp(() => new Response(`{"error":"${SESSION}"}`, { status: 400 }));
    const sent = await createOwnTransport(options(fake.http)).send(search, live());

    expect(fake.calls[0]?.init.headers?.['Cookie']).toBe(`POESESSID=${SESSION}`);
    expect(sent.ok && sent.value.sentSecrets).toEqual([SESSION]);
    expect(sent.ok && Object.keys(sent.value)).toEqual(['status', 'headers', 'body']);
    expect(sent.ok && new TextDecoder().decode(sent.value.body)).toBe('{"error":"<redacted>"}');
  });
});
