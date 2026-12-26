// @layer module. The build-site transport against a loopback server and a fake http: what it sends, where it never goes, where it stops. No request leaves the machine.
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { TransportIdentity, TransportRequest } from '../bank/types.ts';
import { readLink, sameTarget, type BuildSiteLink } from '../build-sites/read-link.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import {
  BUILD_SITE_MAX_BODY_BYTES,
  BUILD_SITE_TIMEOUT_MS,
  createBuildSiteTransport,
  type BuildSiteTransportOptions,
} from './build-site.ts';
import { createGlobalHttp, type HttpFn } from './shared.ts';

const identity = { id: 'own', account: null, exit: 'direct' } as const satisfies TransportIdentity;
const USER_AGENT = 'ExileWorkbench/0.1.0';
const HTTP = 'http:';

const linkOf = (text: string): BuildSiteLink => {
  const read = readLink(text);
  if (!read.ok) {
    throw new Error(`the test's own link is refused: ${read.code}`);
  }
  return read.link;
};

const transportTo = (
  http: HttpFn,
  over: Partial<BuildSiteTransportOptions> = {},
): ReturnType<typeof createBuildSiteTransport> => {
  const link = linkOf('https://pobb.in/abc');
  return createBuildSiteTransport({
    http,
    userAgent: USER_AGENT,
    identity,
    clock: createFakeClock().mono,
    host: link.host,
    follow: (location) => sameTarget(link, location),
    ...over,
  });
};

const get = { method: 'GET', path: '/pob/abc', body: null } as const satisfies TransportRequest;
const live = (): AbortSignal => new AbortController().signal;

/** Answers the n-th call with the n-th response, the last one again after that, and keeps the addresses. */
const fakeHttp = (
  ...answers: readonly (() => Response)[]
): { readonly http: HttpFn; readonly urls: string[] } => {
  const urls: string[] = [];
  return {
    urls,
    http: async (url) => {
      urls.push(url);
      const respond = answers[Math.min(urls.length, answers.length) - 1];
      return await Promise.resolve(respond?.() ?? new Response('none', { status: 500 }));
    },
  };
};

const redirect =
  (location: string, status = 302) =>
  (): Response =>
    new Response(null, { status, headers: { location } });
const code = (): Response => new Response('eNr', { status: 200 });

// Every form a `Location` header can hold (no line break, no character outside Latin-1).
const BAD_LOCATIONS: readonly (readonly [string, string])[] = [
  ['https://evil.example/abc', 'evil.example'],
  ['//evil.example/pob/abc', 'evil.example'],
  ['https://pobb.in.evil.example/pob/abc', 'pobb.in.evil.example'],
  ['https://evil-pobb.in/pob/abc', 'evil-pobb.in'],
  ['https://pobb.in./pob/abc', 'pobb.in.'],
  ['https://xn--pbb-sdc.in/pob/abc', 'xn--pbb-sdc.in'],
  ['https://user@pobb.in/pob/abc', 'pobb.in'],
  ['https://pobb.in@evil.example/pob/abc', 'evil.example'],
  [String.raw`https://evil.example\@pobb.in/pob/abc`, 'evil.example'],
  [String.raw`/\evil.example/pob/abc`, 'evil.example'],
  [String.raw`\\evil.example\pob\abc`, 'evil.example'],
  ['https://pobb.in%2eevil.example/pob/abc', 'pobb.in.evil.example'],
  ['https://po\tbb.in/pob/abc', 'pobb.in'],
  ['https://127.0.0.1/pob/abc', '127.0.0.1'],
  ['https://2130706433/pob/abc', '127.0.0.1'],
  ['https://[::1]/pob/abc', '[::1]'],
  ['https://192.0.2.1/latest/meta-data', '192.0.2.1'],
  ['https://pobb.in:443/pob/abc', 'pobb.in'],
  ['https://pobb.in:8443/pob/abc', 'pobb.in'],
  [`${HTTP}//pobb.in/pob/abc`, 'pobb.in'],
  [`${HTTP}//127.0.0.1:17860/v1/status`, '127.0.0.1'],
  ['file:///C:/Windows/win.ini', 'an address without a readable host'],
  ['https://pobb.in/pob/../abc', 'pobb.in'],
  ['https://pobb.in/pob/%2e%2e/abc', 'pobb.in'],
  ['https://pobb.in/pob//abc', 'pobb.in'],
  ['https://pobb.in/pob%2fabc', 'pobb.in'],
  ['/pob/other', 'pobb.in'],
  ['/login?next=/pob/abc', 'pobb.in'],
  ['', 'pobb.in'],
] as const;

describe('a redirect', () => {
  it('to another host, another shape, another id or a second one is refused and sends nothing there', async () => {
    for (const [location, host] of BAD_LOCATIONS) {
      const fake = fakeHttp(redirect(location), code);
      const sent = await transportTo(fake.http).send(get, live());
      expect(sent, location).toMatchObject({
        ok: false,
        error: {
          cause: 'http',
          status: 302,
          detail: `it redirects to ${host}, which is not followed`,
        },
      });
      expect(fake.urls, location).toEqual(['https://pobb.in/pob/abc']);
    }
    const twice = fakeHttp(redirect('/abc'), redirect('/pob/abc'), code);
    expect(await transportTo(twice.http).send(get, live())).toMatchObject({
      ok: false,
      error: { cause: 'http', detail: 'it redirects a second time, which is not followed' },
    });
    expect(twice.urls).toEqual(['https://pobb.in/pob/abc', 'https://pobb.in/abc']);
  });

  it.each([301, 302, 303, 307, 308])(
    'of status %i to the same id on the same host is followed once',
    async (status) => {
      const fake = fakeHttp(redirect('https://pobb.in/abc?from=raw', status), code);
      const sent = await transportTo(fake.http).send(get, live());
      expect(sent.ok && new TextDecoder().decode(sent.value.body)).toBe('eNr');
      expect(fake.urls).toEqual(['https://pobb.in/pob/abc', 'https://pobb.in/abc']);
    },
  );

  it('with no address is the failure it is', async () => {
    const fake = fakeHttp(() => new Response(null, { status: 302 }));
    expect(await transportTo(fake.http).send(get, live())).toMatchObject({
      ok: false,
      error: { cause: 'http', status: 302, detail: 'redirect status=302' },
    });
    expect(fake.urls).toHaveLength(1);
  });
});

type Seen = { readonly path: string; readonly headers: IncomingHttpHeaders };
type Loopback = { readonly http: HttpFn; readonly seen: Seen[]; close: () => Promise<void> };

const MEGABYTE = 1_048_576;

const ROUTES: Readonly<Record<string, (res: ServerResponse) => void>> = {
  moved: (res) => {
    res.writeHead(302, { location: '/moved', 'set-cookie': 'session=one; Path=/' });
    res.end();
  },
  movedPage: (res) => {
    res.writeHead(200, { 'set-cookie': 'session=two' });
    res.end('eNr');
  },
  whole: (res) => {
    res.end(Buffer.alloc(BUILD_SITE_MAX_BODY_BYTES, 'a'));
  },
  over: (res) => {
    res.end(Buffer.alloc(BUILD_SITE_MAX_BODY_BYTES + 1, 'a'));
  },
  endless: (res) => {
    const chunk = Buffer.alloc(MEGABYTE, 'a');
    // After the reader left, a write answers with an error at once: going on then would never yield.
    const more = (error?: Error | null): void => {
      if (error === undefined || error === null) {
        res.write(chunk, more);
      }
    };
    more();
  },
  packed: (res) => {
    res.writeHead(200, { 'content-encoding': 'gzip' });
    res.end(gzipSync(Buffer.alloc(64 * MEGABYTE)));
  },
} as const;

/** A server on 127.0.0.1 that stands for pobb.in: the http sends there every address of that host. */
const startSite = async (): Promise<Loopback> => {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? '';
    seen.push({ path, headers: req.headers });
    ROUTES[path === '/moved' ? 'movedPage' : path.replace('/pob/', '')]?.(res);
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { port } = z.object({ port: z.number() }).parse(server.address());
  const global = createGlobalHttp();
  return {
    seen,
    http: async (url, init) =>
      await global(url.replace('https://pobb.in/', `${HTTP}//127.0.0.1:${String(port)}/`), init),
    close: async () => {
      server.closeAllConnections();
      await once(server.close(), 'close');
    },
  };
};

describe('a request', () => {
  let site: Loopback;
  beforeAll(async () => {
    site = await startSite();
  });
  afterAll(async () => {
    await site.close();
  });

  const read = async (
    id: string,
  ): Promise<Awaited<ReturnType<ReturnType<typeof transportTo>['send']>>> => {
    const link = linkOf(`https://pobb.in/${id}`);
    const transport = transportTo(site.http, { follow: (to) => sameTarget(link, to) });
    return await transport.send({ ...get, path: link.path }, live());
  };

  it('carries no cookie, token or contact and ends at 5 MB and at 30 s', async () => {
    expect((await read('moved')).ok).toBe(true);
    expect(site.seen.map(({ path }) => path)).toEqual(['/pob/moved', '/moved']);
    for (const { headers } of site.seen) {
      expect(headers['user-agent']).toBe(USER_AGENT);
      expect(headers.accept).toBe('text/plain, */*;q=0.5');
      // The last four are what Node's own fetch adds.
      expect(Object.keys(headers).filter((name) => !KNOWN_HEADERS.includes(name))).toEqual([]);
      expect(JSON.stringify(headers)).not.toMatch(/cookie|authori[sz]ation|contact|from"|@/iu);
    }

    const whole = await read('whole');
    expect(whole.ok && whole.value.body.byteLength).toBe(5_242_880);
    for (const id of ['over', 'endless', 'packed']) {
      expect(await read(id), id).toMatchObject({
        ok: false,
        error: { cause: 'too-large', status: 200 },
      });
    }

    const clock = createFakeClock();
    const aborted: string[] = [];
    const silent: HttpFn = async (url, { signal }) =>
      await new Promise<Response>(() => {
        signal.addEventListener('abort', () => aborted.push(url));
      });
    const pending = transportTo(silent, { clock: clock.mono }).send(get, live());
    await clock.advanceSettled(BUILD_SITE_TIMEOUT_MS - 1);
    expect(aborted).toEqual([]);
    await clock.advanceSettled(1);
    expect(aborted).toEqual(['https://pobb.in/pob/abc']);
    expect(await pending).toMatchObject({ ok: false, error: { cause: 'timeout' } });
    expect(BUILD_SITE_TIMEOUT_MS).toBe(30_000);
  });

  it('has one 30 s over a body that stalls behind a redirect, and no timer after an answer', async () => {
    const clock = createFakeClock();
    const stalled = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new Uint8Array(10));
      },
    });
    const urls: string[] = [];
    const http: HttpFn = async (url) => {
      urls.push(url);
      if (urls.length > 1) {
        return new Response(stalled, { status: 200 });
      }
      await new Promise<void>((resolve) => {
        clock.mono.setTimer(20_000, resolve);
      });
      return redirect('/abc')();
    };
    const pending = transportTo(http, { clock: clock.mono }).send(get, live());
    await clock.advanceSettled(20_000);
    expect(urls).toHaveLength(2);
    await clock.advanceSettled(10_000);
    expect(await pending).toMatchObject({ ok: false, error: { cause: 'timeout' } });
    await transportTo(fakeHttp(code).http, { clock: clock.mono }).send(get, live());
    expect(clock.pendingTimers()).toBe(0);
  });

  it('to an address outside the site table, or with another method, is not sent', async () => {
    const paths = ['', 'pob/abc', '.evil.example/x', '@evil.example/', '/../x', '/a/%2e%2e/x'];
    const badPaths = [...paths, String.raw`/a\b`, '/a b', '/a\tb', ':8443/pob/abc'];
    const badHosts = ['evil.example', 'pobb.in.', 'pobb.in:8443', '127.0.0.1', 'a@pobb.in', ''];
    const fake = fakeHttp(code);
    const refused = { ok: false, error: { cause: 'shape', status: null } };
    for (const path of badPaths) {
      const sent = await transportTo(fake.http).send({ ...get, path }, live());
      expect(sent, path).toMatchObject(refused);
    }
    for (const host of badHosts) {
      const sent = await transportTo(fake.http, { host }).send(get, live());
      expect(sent, host).toMatchObject(refused);
    }
    const post = { method: 'POST', path: '/pob/abc', body: 'x' } as const;
    expect(await transportTo(fake.http).send(post, live())).toMatchObject(refused);
    expect(fake.urls).toEqual([]);
  });

  it('never carries the contact of the trade requests: the transport is not built with it', () => {
    const userAgent = 'ExileWorkbench/0.1.0 (contact: user@example.com)';
    expect(() => transportTo(fakeHttp(code).http, { userAgent })).toThrow(
      'the name and the version alone',
    );
  });

  it('of a caller that left is aborted, and one that had left is not sent', async () => {
    const caller = new AbortController();
    const silent: HttpFn = async () => await new Promise<Response>(() => undefined);
    const pending = transportTo(silent).send(get, caller.signal);
    caller.abort();
    expect(await pending).toMatchObject({ ok: false, error: { cause: 'aborted' } });
    const fake = fakeHttp(code);
    expect(await transportTo(fake.http).send(get, caller.signal)).toMatchObject({
      ok: false,
      error: { cause: 'aborted' },
    });
    expect(fake.urls).toEqual([]);
  });

  it('that breaks off is a network failure with the name of the error alone', async () => {
    const broken: HttpFn = async () =>
      await Promise.reject(new TypeError('connect failed to https://pobb.in/pob/abc'));
    expect(await transportTo(broken).send(get, live())).toMatchObject({
      ok: false,
      error: { cause: 'network', detail: 'TypeError' },
    });
  });
});

const KNOWN_HEADERS: readonly string[] = [
  'host',
  'connection',
  'accept',
  'user-agent',
  'accept-encoding',
  'accept-language',
  'sec-fetch-mode',
] as const;
