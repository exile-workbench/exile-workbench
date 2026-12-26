// @layer unit. S35 R3, AC3: the OAuth transport's request through a fake http: path, headers, the one call's token.
import { describe, expect, it } from 'vitest';
import type { TransportIdentity } from '../bank/types.ts';
import { POE2_CHARACTER_FAMILY, poe2CharacterRequest } from './oauth-requests.ts';
import { createOAuthTransport, OAUTH_HOST } from './oauth-transport.ts';
import type { HttpFn, HttpInit } from './shared.ts';

const identity = { id: 'own', account: null, exit: 'direct' } as const satisfies TransportIdentity;
const CONTACT = 'user@example.com';
const TOKEN = 'TOKEN-CANARY-55c1';

type Call = { readonly url: string; readonly init: HttpInit };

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

const live = (): AbortSignal => new AbortController().signal;

describe('OAuth transport', () => {
  it('a PoE2 character request carries Accept, the bearer and User-Agent OAuth pob/<manifest version> (contact), version 2 without a manifest, family character-poe2', async () => {
    const fake = fakeHttp(() => new Response('{"character":{}}', { status: 200 }));
    const forCall = createOAuthTransport({ identity, contact: CONTACT, http: fake.http });

    const one = await forCall({ token: TOKEN, version: '0.23.1' }).send(
      poe2CharacterRequest('Character 1?x#y'),
      live(),
    );
    const list = forCall({ token: TOKEN, version: '2' });
    await list.send(poe2CharacterRequest(null), live());

    expect(one.ok).toBe(true);
    expect(POE2_CHARACTER_FAMILY).toBe('character-poe2');
    expect(fake.calls.map((c) => c.url)).toEqual([
      `${OAUTH_HOST}/character/poe2/Character%201%3Fx%23y`,
      `${OAUTH_HOST}/character/poe2`,
    ]);
    expect(OAUTH_HOST).toBe('https://' + 'api.pathofexile' + '.com');
    expect(fake.calls[0]?.init).toMatchObject({
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${TOKEN}`,
        'User-Agent': `OAuth pob/0.23.1 (contact: ${CONTACT})`,
      },
    });
    expect(fake.calls[1]?.init.headers?.['User-Agent']).toBe(`OAuth pob/2 (contact: ${CONTACT})`);
    expect(list.userAgent).toBe(`OAuth pob/2 (contact: ${CONTACT})`);
    expect(JSON.stringify(list)).not.toContain(TOKEN);
  });

  it('a path off the character routes, a POST and an aborted signal send nothing; a thrown error carries no header text', async () => {
    const fake = fakeHttp(() => new Response('{}', { status: 200 }));
    const transport = createOAuthTransport({ identity, contact: CONTACT, http: fake.http })({
      token: TOKEN,
      version: '2',
    });
    const aborted = new AbortController();
    aborted.abort();

    const off = await transport.send(
      { method: 'GET', path: '//evil.example/x', body: null },
      live(),
    );
    const post = await transport.send(
      { method: 'POST', path: '/character/poe2', body: '{}' },
      live(),
    );
    const gone = await transport.send(poe2CharacterRequest(null), aborted.signal);
    const thrower = createOAuthTransport({
      identity,
      contact: CONTACT,
      http: async () =>
        await Promise.reject(Object.assign(new Error(`bad header Bearer ${TOKEN}`), { code: 'E' })),
    })({ token: TOKEN, version: '2' });
    const thrown = await thrower.send(poe2CharacterRequest(null), live());

    expect(fake.calls).toEqual([]);
    expect([off, post, gone].map((r) => (r.ok ? 'ok' : r.error.cause))).toEqual([
      'shape',
      'shape',
      'aborted',
    ]);
    expect(thrown).toMatchObject({ ok: false, error: { cause: 'network', detail: 'Error E' } });
    expect(JSON.stringify(thrown)).not.toContain(TOKEN);
  });

  it("S46 D-S46-1: the renewal is one POST of PoB2's form to the trade host's /oauth/token with the PoB User-Agent and no bearer; an echo of the refresh token is scrubbed; a GET there or a POST elsewhere sends nothing", async () => {
    const REFRESH = 'REFRESH-CANARY-0b7e';
    const fake = fakeHttp(
      () => new Response(`{"access_token":"A-new","echo":"${REFRESH}"}`, { status: 200 }),
    );
    const transport = createOAuthTransport({ identity, contact: CONTACT, http: fake.http })({
      token: REFRESH,
      version: '0.26.0',
    });

    const sent = await transport.send({ method: 'POST', path: '/oauth/token', body: null }, live());
    const get = await transport.send({ method: 'GET', path: '/oauth/token', body: null }, live());
    const other = await transport.send(
      { method: 'POST', path: '/oauth/tokens', body: null },
      live(),
    );

    expect(fake.calls.map((c) => c.url)).toEqual([
      'https://www.' + 'pathofexile' + '.com/oauth/token',
    ]);
    // The whole init but its signal: no Authorization header may ride along.
    expect({ ...fake.calls[0]?.init, signal: null }).toEqual({
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': `OAuth pob/0.26.0 (contact: ${CONTACT})`,
      },
      body: `client_id=pob&grant_type=refresh_token&refresh_token=${REFRESH}`,
      signal: null,
      redirect: 'manual',
    });
    expect(sent.ok && new TextDecoder().decode(sent.value.body)).toBe(
      '{"access_token":"A-new","echo":"<redacted>"}',
    );
    expect([get, other].map((r) => (r.ok ? 'ok' : r.error.cause))).toEqual(['shape', 'shape']);
  });

  it('a request whose resolved path leaves /character/poe2 or carries an encoded slash sends nothing: ., .., %2e%2e, a/../b and an empty segment', async () => {
    const fake = fakeHttp(() => new Response('{}', { status: 200 }));
    const transport = createOAuthTransport({ identity, contact: CONTACT, http: fake.http })({
      token: TOKEN,
      version: '2',
    });
    const paths = [
      poe2CharacterRequest('.').path,
      poe2CharacterRequest('..').path,
      poe2CharacterRequest('a/../b').path,
      '/character/poe2/%2e%2e',
      '/character/poe2/../poe2',
      '/character/poe2//x',
      '/character/poe2/a%5cb',
    ];

    const sent = [];
    for (const path of paths) {
      sent.push(await transport.send({ method: 'GET', path, body: null }, live()));
    }

    expect(fake.calls.map((c) => c.url)).toEqual([]);
    expect(sent.map((r) => (r.ok ? 'ok' : r.error.cause))).toEqual(paths.map(() => 'shape'));
  });
});
