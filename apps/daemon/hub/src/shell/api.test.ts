// @layer unit. S14 AC23, AC33, R20, R31: hubFetch sends with the token and answers each outcome, hubRead parses by its schema, readErrorText answers one line per kind.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createHubApi,
  readErrorText,
  STALE_TEXT,
  staleToken,
  type HubApiDeps,
  type HubRead,
} from './api.ts';

const TOKEN = 'cd'.repeat(32);

type Sent = { url: string; init: RequestInit };

// A fake fetch answering `reply`, a manual timer list, and the requests it saw.
const harness = (
  reply: (sent: Sent) => Promise<Response>,
): { deps: HubApiDeps; sent: Sent[]; fire: () => void; stale: { count: number } } => {
  const sent: Sent[] = [];
  const timers = new Map<number, () => void>();
  const stale = { count: 0 };
  const deps: HubApiDeps = {
    fetch: async (url, init) => {
      sent.push({ url, init });
      return reply({ url, init });
    },
    token: () => TOKEN,
    setTimer: (run) => {
      const id = timers.size + 1;
      timers.set(id, run);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    onStale: () => {
      stale.count += 1;
      staleToken.value = true;
    },
  };
  const fire = (): void => {
    for (const run of [...timers.values()]) {
      run();
    }
  };
  return { deps, sent, fire, stale };
};

const json = async (status: number, body: unknown): Promise<Response> =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const headerOf = (init: RequestInit | undefined, name: string): string | undefined => {
  const headers = init?.headers;
  return headers !== undefined && !Array.isArray(headers) && !(headers instanceof Headers)
    ? headers[name]
    : undefined;
};

describe('hubFetch', () => {
  it('sends the token and accept, a body as JSON with content-type application/json and none without a body, a 401 sets the stale banner, a rejected fetch and 10000 ms answer down, and an absolute or protocol-relative path throws before any request', async () => {
    const plain = harness(async () => json(200, { ok: true }));
    const api = createHubApi(plain.deps);

    expect(await api.hubFetch('/status')).toEqual({ kind: 'ok', status: 200, body: { ok: true } });
    const first = plain.sent[0];
    expect(headerOf(first?.init, 'x-apt-token')).toBe(TOKEN);
    expect(headerOf(first?.init, 'accept')).toBe('application/json');
    expect(headerOf(first?.init, 'content-type')).toBeUndefined();
    expect(first?.init.body).toBeUndefined();
    expect(first?.init.method).toBe('GET');

    await api.hubFetch('/shutdown', { method: 'POST', body: { a: 1 } });
    expect(plain.sent[1]?.init.body).toBe('{"a":1}');
    expect(headerOf(plain.sent[1]?.init, 'content-type')).toBe('application/json');
    expect(plain.sent[1]?.init.method).toBe('POST');

    const stale = harness(async () => json(401, { ok: false }));
    staleToken.value = false;
    const refused = await createHubApi(stale.deps).hubFetch('/jobs');
    expect(refused).toEqual({ kind: 'refused', status: 401, error: null });
    expect(stale.stale.count).toBe(1);
    expect(staleToken.value).toBe(true);
    expect(STALE_TEXT).toBe("the page's token is stale: reload the page");

    const rejected = harness(async () => Promise.reject(new Error('connection refused')));
    expect(await createHubApi(rejected.deps).hubFetch('/status')).toEqual({
      kind: 'down',
      cause: 'connection refused',
    });

    const silent = harness(async () => new Promise<Response>(() => undefined));
    const pending = createHubApi(silent.deps).hubFetch('/status');
    silent.fire();
    expect(await pending).toEqual({ kind: 'down', cause: 'no answer in 10000 ms' });
    expect(silent.sent[0]?.init.signal?.aborted).toBe(true);

    const none = harness(async () => json(200, {}));
    const guarded = createHubApi(none.deps);
    await expect(guarded.hubFetch('http://evil.example/x')).rejects.toThrow('same-origin path');
    await expect(guarded.hubFetch('//evil.example')).rejects.toThrow('same-origin path');
    expect(none.sent).toEqual([]);
  });
});

describe('hubRead', () => {
  it('a body the schema accepts is ok with the value, a refused or non-JSON body unparsed, a 409 ApiError refused with the error, a plain 409 refused with null, a rejected fetch down, and readErrorText answers each line', async () => {
    const Schema = z.strictObject({ n: z.number() });
    const read = async (reply: () => Promise<Response>): Promise<HubRead<{ n: number }>> =>
      createHubApi(harness(reply).deps).hubRead('/x', Schema);

    const ok = await read(async () => json(200, { n: 2 }));
    expect(ok).toEqual({ kind: 'ok', status: 200, value: { n: 2 } });
    expect(readErrorText(ok)).toBe('');

    const shape = await read(async () => json(200, { n: 'two' }));
    expect(shape.kind).toBe('unparsed');
    expect(shape.kind === 'unparsed' ? shape.detail : '').toMatch(/^n: /u);

    const text = await read(async () => Promise.resolve(new Response('<html>', { status: 200 })));
    expect(text.kind).toBe('unparsed');
    expect(readErrorText(text)).toMatch(/^the daemon's answer did not parse: not JSON/u);

    const conflict = { code: 'conflict', message: 'a run is already going' };
    const refused = await read(async () => json(409, conflict));
    expect(refused).toEqual({ kind: 'refused', status: 409, error: conflict });
    expect(readErrorText(refused)).toBe('a run is already going');

    const plainRefusal = await read(async () => json(409, { ok: false }));
    expect(plainRefusal).toEqual({ kind: 'refused', status: 409, error: null });
    expect(readErrorText(plainRefusal)).toBe('HTTP 409');

    const down = await read(async () => Promise.reject(new Error('reset')));
    expect(down).toEqual({ kind: 'down', cause: 'reset' });
    expect(readErrorText(down)).toBe('the daemon does not answer');
  });
});
