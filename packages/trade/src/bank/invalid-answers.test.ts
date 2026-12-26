// @layer unit. The bank's stop on invalid answers (S2 R35, R36, AC70, AC71), as the daemon composes it over the core.
import type { Family, Priority } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { accountRead } from '../client/account-read.ts';
import {
  acquireNow,
  advance,
  makeBank,
  request as homeRequest,
  type Harness,
} from '../testing/fake-bank.ts';
import { withInvalidAnswers } from './invalid-answers.ts';
import type { BankRequest, Grant, TransportIdentity } from './types.ts';

const OWN: TransportIdentity = { id: 'own', account: 'acc', exit: 'direct' } as const;

const request = (identity: string, family: Family, priority: Priority = 'click'): BankRequest => ({
  ...homeRequest(family, priority),
  identity,
});

// R35, R36: GGG restricts an address that sends many 4xx in a short time.
describe('bank invalid answers', () => {
  const SECOND: TransportIdentity = { id: 'second', account: 'second#1111', exit: 'proxied' };
  const ACCOUNT = accountRead().family;
  // The bank as the daemon composes it.
  const checked = async (identities: readonly TransportIdentity[]) => {
    const h = await makeBank({ identities });
    return { ...h, bank: withInvalidAnswers(h.bank, { mono: h.clock.mono, log: h.log }) };
  };

  // One timer tick of a caller that asks every 60 s and sends when granted, GGG answering `status`.
  const tick = async (h: Harness, req: BankRequest, status: number): Promise<Grant | null> => {
    const pending = await acquireNow(h, req);
    if (pending.grant?.kind === 'granted') {
      h.bank.observe({ ...req, spender: 'own', status, headers: {} }, { origin: req.origin });
    }
    await advance(h, 60_000);
    return pending.grant;
  };
  type Ticks = { readonly req: BankRequest; readonly n: number; readonly status: number };
  const ticks = async (h: Harness, { req, n, status }: Ticks) => {
    const grants: (Grant | null)[] = [];
    for (let i = 0; i < n; i += 1) {
      grants.push(await tick(h, req, status));
    }
    return grants;
  };
  const granted = (grants: readonly (Grant | null)[]): number =>
    grants.filter((g) => g?.kind === 'granted').length;

  it.each([
    ['home', 403, OWN],
    ['a second identity', 401, SECOND],
  ])(
    'on %s an account read answered %i lets exactly one request out in 30 ticks; the rest are refused identity-refused; a changed session lets one more out',
    async (_who, status, identity) => {
      const h = await checked([OWN, SECOND]);
      const req = request(identity.id, ACCOUNT, 'background');
      const grants = await ticks(h, { req, n: 30, status });
      expect(granted(grants)).toBe(1);
      expect(grants.at(-1)).toEqual({
        kind: 'refused',
        reason: 'identity-refused',
        retryAfterMs: 3_600_000,
      });
      expect(h.log.lines.map((line) => line.fields)).toContainEqual({
        event: 'bank.identity-refused',
        identity: identity.id,
        family: ACCOUNT,
        origin: 'test',
        status,
      });
      h.bank.credentialChanged(identity.id);
      expect(granted(await ticks(h, { req, n: 30, status }))).toBe(1);
    },
  );

  it('W5: a restart with the same stored session keeps an origin a 401 closed and reopens one a 403 closed (a bot check is not a credential); a new session value reopens it; an identity with no known session saves nothing', async () => {
    const rows = new Map<string, string>();
    const sessions = new Map([['own', 'hash-1']]);
    const started = async () => {
      const h = await makeBank({ identities: [OWN, SECOND] });
      const keep = {
        identities: ['own', 'second'],
        sessionOf: (id: string) => sessions.get(id) ?? null,
        read: (id: string) => rows.get(id) ?? null,
        write: (id: string, json: string) => {
          rows.set(id, json);
        },
      };
      return { ...h, bank: withInvalidAnswers(h.bank, { mono: h.clock.mono, log: h.log, keep }) };
    };
    const own = request('own', ACCOUNT, 'background');
    const second = request('second', ACCOUNT, 'background');
    const first = await started();
    expect(granted(await ticks(first, { req: own, n: 3, status: 401 }))).toBe(1);
    expect(granted(await ticks(first, { req: second, n: 3, status: 401 }))).toBe(1);
    const probe = { ...request('own', 'cdn', 'background'), origin: 'local-module-probe' };
    expect(granted(await ticks(first, { req: probe, n: 3, status: 403 }))).toBe(1);
    expect([...rows.keys()]).toEqual(['own']);

    const restarted = await started();
    expect((await acquireNow(restarted, own)).grant).toMatchObject({ reason: 'identity-refused' });
    expect((await acquireNow(restarted, { ...own, origin: 'other' })).grant).toEqual({
      kind: 'granted',
    });
    expect((await acquireNow(restarted, probe)).grant).toEqual({ kind: 'granted' });

    sessions.set('own', 'hash-2');
    expect((await acquireNow(await started(), own)).grant).toEqual({ kind: 'granted' });
  });

  it('five invalid answers in ten minutes pause that identity, family and track 60 s, the next five 120 s; the background track and another identity send on', async () => {
    const h = await checked([OWN, SECOND]);
    const fetch = request('own', 'fetch', 'click');
    for (let i = 0; i < 5; i += 1) {
      expect((await acquireNow(h, fetch)).grant).toEqual({ kind: 'granted' });
      h.bank.observe({ ...fetch, spender: 'own', status: i % 2 === 0 ? 400 : 429, headers: {} });
      await advance(h, 10_000);
    }
    expect((await acquireNow(h, fetch)).grant).toEqual({
      kind: 'refused',
      reason: 'invalid-answers',
      retryAfterMs: 50_000,
    });
    expect((await acquireNow(h, request('second', 'fetch', 'click'))).grant?.kind).toBe('granted');
    expect((await acquireNow(h, request('own', 'fetch', 'background'))).grant?.kind).toBe(
      'granted',
    );
    h.bank.observe({ ...fetch, spender: 'own', status: 200, headers: {} });
    await advance(h, 50_000);
    for (let i = 0; i < 5; i += 1) {
      expect((await acquireNow(h, fetch)).grant).toEqual({ kind: 'granted' });
      h.bank.observe({ ...fetch, spender: 'own', status: 400, headers: {} });
      await advance(h, 10_000);
    }
    expect((await acquireNow(h, fetch)).grant).toMatchObject({ retryAfterMs: 110_000 });
  });

  it('C1: a digest cycle of four CDN 404s in the background plus one search 400 still grants a click', async () => {
    const h = await checked([OWN]);
    const digest = request('own', 'cdn', 'background');
    for (let i = 0; i < 4; i += 1) {
      expect((await acquireNow(h, digest)).grant).toEqual({ kind: 'granted' });
      h.bank.observe({ ...digest, spender: 'own', status: 404, headers: {} });
      await advance(h, 6000);
    }
    const search = request('own', 'search', 'click');
    expect((await acquireNow(h, search)).grant).toEqual({ kind: 'granted' });
    h.bank.observe({ ...search, spender: 'own', status: 400, headers: {} });
    await advance(h, 10_000);
    expect((await acquireNow(h, search)).grant).toEqual({ kind: 'granted' });
  });

  it('W2: a 403 on one origin of a family does not close another origin of it, the account read included', async () => {
    const h = await checked([OWN]);
    const leagues = { ...request('own', ACCOUNT, 'agent'), origin: 'daemon-start' };
    expect((await acquireNow(h, leagues)).grant).toEqual({ kind: 'granted' });
    h.bank.observe({ ...leagues, spender: 'own', status: 403, headers: {} });
    await advance(h, 60_000);
    expect((await acquireNow(h, leagues)).grant).toMatchObject({ reason: 'identity-refused' });
    const account = { ...request('own', ACCOUNT, 'background'), origin: 'local-module-account' };
    expect((await acquireNow(h, account)).grant).toEqual({ kind: 'granted' });
  });

  it('W4: a request queued before a 401 does not leave after it', async () => {
    const h = await checked([OWN]);
    const search = request('own', 'search', 'click');
    const first = await acquireNow(h, search);
    const queued = await acquireNow(h, search);
    expect([first.grant, queued.grant]).toEqual([{ kind: 'granted' }, null]);
    h.bank.observe({ ...search, spender: 'own', status: 401, headers: {} });
    await advance(h, 30_000);
    expect(queued.grant).toMatchObject({ kind: 'refused', reason: 'identity-refused' });
  });

  it('a person restored access to one family: its refused key alone sends again, a second 403 closes it anew', async () => {
    const h = await checked([OWN]);
    const feed = { ...request('own', 'cdn', 'background'), origin: 'one' };
    const other = { ...feed, origin: 'two' };
    for (const req of [feed, other]) {
      expect(granted(await ticks(h, { req, n: 2, status: 403 }))).toBe(1);
    }
    h.bank.accessRestored(feed);
    expect((await acquireNow(h, other)).grant).toMatchObject({ reason: 'identity-refused' });
    expect(h.log.lines.map((line) => line.fields)).toContainEqual({
      ...{ event: 'bank.access-restored', identity: 'own', family: 'cdn', origin: 'one' },
    });
    expect(granted(await ticks(h, { req: feed, n: 5, status: 403 }))).toBe(1);
  });

  it("restored access opens no pause of invalid answers and no 429's gate", async () => {
    const h = await checked([OWN]);
    const feed = request('own', 'fetch', 'background');
    for (let i = 0; i < 5; i += 1) {
      expect((await acquireNow(h, feed)).grant).toEqual({ kind: 'granted' });
      h.bank.observe({ ...feed, spender: 'own', status: 400, headers: {} });
      await advance(h, 10_000);
    }
    h.bank.accessRestored(feed);
    expect((await acquireNow(h, feed)).grant).toMatchObject({ reason: 'invalid-answers' });

    const gated = await checked([OWN]);
    expect((await acquireNow(gated, feed)).grant).toEqual({ kind: 'granted' });
    const headers = { 'retry-after': '600' };
    gated.bank.observe({ ...feed, spender: 'own', status: 429, headers });
    const before = (await acquireNow(gated, feed)).grant;
    gated.bank.accessRestored(feed);
    expect(before).toMatchObject({ kind: 'refused' });
    expect((await acquireNow(gated, feed)).grant).toEqual(before);
  });

  it('2xx answers never refuse: 30 answered ticks let 30 requests out', async () => {
    const h = await checked([OWN]);
    const grants = await ticks(h, {
      req: request('own', ACCOUNT, 'background'),
      n: 30,
      status: 200,
    });
    expect(granted(grants)).toBe(30);
  });

  // C2: an answer names its own request; grants answered outside, out of order or never leave nothing to pair with.
  const outside = (h: Harness, family: Family, status: number): void => {
    h.bank.observe(
      { identity: 'own', family, spender: 'outside', status, headers: {} },
      { origin: 'browser-ext' },
    );
  };

  it('C2: five extension grants answered outside, then five background 400s, pause the background track and still grant a click', async () => {
    const h = await checked([OWN]);
    const ext = { ...request('own', 'fetch', 'click'), origin: 'browser-ext' };
    for (let i = 0; i < 5; i += 1) {
      expect((await acquireNow(h, ext)).grant).toEqual({ kind: 'granted' });
      outside(h, 'fetch', 200);
      await advance(h, 10_000);
    }
    const background = request('own', 'fetch', 'background');
    for (let i = 0; i < 5; i += 1) {
      expect((await acquireNow(h, background)).grant).toEqual({ kind: 'granted' });
      h.bank.observe({ ...background, spender: 'own', status: 400, headers: {} });
      await advance(h, 10_000);
    }
    expect((await acquireNow(h, background)).grant).toMatchObject({ reason: 'invalid-answers' });
    expect((await acquireNow(h, request('own', 'fetch', 'click'))).grant).toEqual({
      kind: 'granted',
    });
  });

  it("C2: a background 401 after an extension grant closes the timer's own origin and not the extension's", async () => {
    const h = await checked([OWN]);
    const ext = { ...request('own', ACCOUNT, 'click'), origin: 'browser-ext' };
    expect((await acquireNow(h, ext)).grant).toEqual({ kind: 'granted' });
    outside(h, ACCOUNT, 200);
    await advance(h, 10_000);
    const timer = { ...request('own', ACCOUNT, 'background'), origin: 'local-module-account' };
    expect((await acquireNow(h, timer)).grant).toEqual({ kind: 'granted' });
    h.bank.observe({ ...timer, spender: 'own', status: 401, headers: {} });
    await advance(h, 60_000);
    expect((await acquireNow(h, timer)).grant).toMatchObject({ reason: 'identity-refused' });
    expect((await acquireNow(h, ext)).grant).toEqual({ kind: 'granted' });
  });

  it.each([
    ['answered after it', 200],
    ['aborted and never answered', null],
  ])(
    'C2: a click granted first and %s leaves the 401 of a later background grant on the background origin',
    async (_how, clickStatus) => {
      const h = await checked([OWN]);
      const click = { ...request('own', 'fetch', 'click'), origin: 'price-click' };
      const timer = { ...request('own', 'fetch', 'background'), origin: 'sales-watch' };
      const first = await acquireNow(h, click);
      await advance(h, 30_000);
      const second = await acquireNow(h, timer);
      await advance(h, 30_000);
      expect([first.grant, second.grant]).toEqual([{ kind: 'granted' }, { kind: 'granted' }]);
      h.bank.observe({ ...timer, spender: 'own', status: 401, headers: {} });
      if (clickStatus !== null) {
        h.bank.observe({ ...click, spender: 'own', status: clickStatus, headers: {} });
      }
      await advance(h, 30_000);
      expect((await acquireNow(h, timer)).grant).toMatchObject({ reason: 'identity-refused' });
      expect((await acquireNow(h, click)).grant).toEqual({ kind: 'granted' });
    },
  );

  it('W3: the status names a closed origin and a pause with its time left, statusOf another identity names none, and a session save clears both', async () => {
    const h = await checked([OWN, SECOND]);
    const timer = { ...request('own', ACCOUNT, 'background'), origin: 'local-module-account' };
    expect(granted(await ticks(h, { req: timer, n: 1, status: 401 }))).toBe(1);
    const agent = request('own', 'fetch', 'agent');
    for (let i = 0; i < 5; i += 1) {
      await acquireNow(h, agent);
      h.bank.observe({ ...agent, spender: 'own', status: 400, headers: {} });
    }
    await advance(h, 20_000);
    expect(h.bank.status().stops).toEqual({
      refused: [{ family: ACCOUNT, origin: 'local-module-account' }],
      paused: [{ family: 'fetch', priority: 'agent', leftMs: 40_000 }],
    });
    expect(h.bank.statusOf('second')).not.toHaveProperty('stops');
    h.bank.credentialChanged('own');
    expect(h.bank.status()).not.toHaveProperty('stops');
  });

  it("W10: five agent 400s pause the agent's track and leave the user's click open", async () => {
    const h = await checked([OWN]);
    const agent = request('own', 'fetch', 'agent');
    for (let i = 0; i < 5; i += 1) {
      expect((await acquireNow(h, agent)).grant).toEqual({ kind: 'granted' });
      h.bank.observe({ ...agent, spender: 'own', status: 400, headers: {} });
      await advance(h, 10_000);
    }
    expect((await acquireNow(h, agent)).grant).toMatchObject({ reason: 'invalid-answers' });
    expect((await acquireNow(h, request('own', 'fetch', 'click'))).grant).toEqual({
      kind: 'granted',
    });
  });
});
