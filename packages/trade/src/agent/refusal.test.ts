// @layer unit. S34 R6, AC6, AC8; S35 R5, R7, R8: one mapper turns every door failure into its status, headers and body; GGG text is scrubbed before it is cut.
import { describe, expect, it } from 'vitest';
import { AgentPriceRefusalSchema } from '@exile-workbench/contracts';
import { scrubCut, toAgentAnswer, type AgentFailure } from './refusal.ts';

const answer = (failure: AgentFailure): unknown => toAgentAnswer(failure);

describe('toAgentAnswer', () => {
  it("budget with retryAfterMs 1200 answers 429 retryAfterSec 2 and Retry-After 2, rate limited takes the gate's seconds, one-sender 503 Retry-After 5, trade session refused (none), egress texts, the store row per game, service stopping, deadline and agent cap", () => {
    expect(answer({ kind: 'bank-refused', retryAfterMs: 1200, detail: 'gated' })).toEqual({
      status: 429,
      headers: { 'Retry-After': '2' },
      body: { ok: false, error: 'budget', retryAfterSec: 2 },
    });
    expect(answer({ kind: 'bank-refused', retryAfterMs: 0, detail: 'gated' })).toEqual({
      status: 429,
      headers: { 'Retry-After': '1' },
      body: { ok: false, error: 'budget', retryAfterSec: 1 },
    });
    expect(answer({ kind: 'ggg-429', retryAfterSec: 60 })).toEqual({
      status: 429,
      headers: { 'Retry-After': '60' },
      body: { ok: false, error: 'rate limited', retryAfterSec: 60 },
    });
    const oneSender = {
      status: 503,
      headers: { 'Retry-After': '5' },
      body: {
        ok: false,
        error: 'the connection to the trade site is not ready: nothing was sent',
        retryAfterSec: 5,
      },
    };
    expect(answer({ kind: 'one-sender' })).toEqual(oneSender);
    expect(answer({ kind: 'no-session' })).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: 'trade session refused (none)' },
    });
    expect(answer({ kind: 'session-refused', status: 401 })).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: 'trade session refused (401)' },
    });
    expect(answer({ kind: 'trade-error', message: scrubCut('Invalid query', []) })).toEqual({
      status: 400,
      headers: {},
      body: { ok: false, error: 'egress: search refused by the trade API: Invalid query' },
    });
    expect(answer({ kind: 'egress', what: scrubCut('search answered 500', []) })).toEqual({
      status: 502,
      headers: {},
      body: { ok: false, error: 'egress: search answered 500' },
    });
    expect(answer({ kind: 'store-closed', game: 'poe1', reason: 'disk full' })).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: 'archive unreachable' },
    });
    expect(answer({ kind: 'store-closed', game: 'poe2', reason: 'not opened' })).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: 'the poe2 archive is unavailable: not opened' },
    });
    expect(answer({ kind: 'stopping' })).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: 'service stopping' },
    });
    expect(answer({ kind: 'deadline', path: '/v1/agent/trade/search', seconds: 85 })).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: 'deadline: /v1/agent/trade/search held past 85 s' },
    });
    expect(answer({ kind: 'agent-cap', retryAfterSec: 3600 })).toEqual({
      status: 429,
      headers: { 'Retry-After': '3600' },
      body: { ok: false, error: 'agent cap', retryAfterSec: 3600 },
    });
  });

  it('the R1, R4 and S35 R8 rows: not served, not built, no league, bad request, not found, private, a GGG 4xx', () => {
    expect(answer({ kind: 'not-served', path: '/v1/agent/price/item', peer: 'price' })).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: '/v1/agent/price/item is not served: price is off' },
    });
    expect(answer({ kind: 'no-league', game: 'poe1' })).toMatchObject({
      status: 503,
      body: { error: 'no league configured' },
    });
    expect(answer({ kind: 'no-league', game: 'poe2' })).toMatchObject({
      status: 503,
      body: { error: 'no poe2 league configured' },
    });
    expect(answer({ kind: 'bad-request', text: 'bad agent search: x' })).toMatchObject({
      status: 400,
      body: { error: 'bad agent search: x' },
    });
    expect(answer({ kind: 'not-found', text: 'character not found' })).toMatchObject({
      status: 404,
      body: { error: 'character not found' },
    });
    expect(answer({ kind: 'private', text: 'profile private' })).toMatchObject({
      status: 403,
      body: { error: 'profile private' },
    });
    expect(answer({ kind: 'unavailable', text: 'stash unavailable' })).toMatchObject({
      status: 503,
      body: { error: 'stash unavailable' },
    });
    expect(
      answer({ kind: 'upstream-refused', what: scrubCut('stash-items answered 418: teapot', []) }),
    ).toEqual({
      status: 400,
      headers: {},
      body: { ok: false, error: 'egress: stash-items answered 418: teapot' },
    });
  });

  it('spend rides a refusal only when the run paid, and every body parses as the price refusal', () => {
    const paid = toAgentAnswer({ kind: 'stopping' }, { searches: 2, fetches: 1 });
    expect(paid.body).toEqual({
      ok: false,
      error: 'service stopping',
      spend: { searches: 2, fetches: 1 },
    });
    expect(toAgentAnswer({ kind: 'stopping' }, { searches: 0, fetches: 0 }).body).toEqual({
      ok: false,
      error: 'service stopping',
    });
    expect(AgentPriceRefusalSchema.safeParse(paid.body).success).toBe(true);
    const budget = toAgentAnswer({ kind: 'bank-refused', retryAfterMs: 1, detail: 'gated' });
    expect(AgentPriceRefusalSchema.safeParse(budget.body).success).toBe(true);
  });
});

/**
 * The old PoB client's table, copied from pob: services/aptClient.ts:339-365, its comments dropped, one label reworded, and its `blocked` argument
 * fixed at false (the daemon sends no `blocked` member, D-S34-5): the consumer's classes.
 */
type RefusalCount = 'counted' | 'not sent' | 'unknown';
type PobRow = {
  readonly kind: string;
  readonly status: number;
  readonly is: (detail: string) => boolean;
  readonly count: RefusalCount;
};
const searchDoorRefusals = (): readonly PobRow[] => [
  { kind: 'bank refusal', status: 429, is: (d) => d === 'budget', count: 'not sent' },
  { kind: 'GGG rate limit', status: 429, is: (d) => d === 'rate limited', count: 'counted' },
  {
    kind: 'session refused',
    status: 503,
    is: (d) => d.startsWith('trade session refused ('),
    count: 'counted',
  },
  { kind: 'service stopping', status: 503, is: (d) => d === 'service stopping', count: 'not sent' },
  { kind: 'no league', status: 503, is: (d) => d === 'no league configured', count: 'not sent' },
  {
    kind: 'no PoE2 league',
    status: 503,
    is: (d) => d === 'no poe2 league configured',
    count: 'not sent',
  },
  {
    kind: 'PoE2 not served',
    status: 503,
    is: (d) => d === 'game poe2 is not served by this service',
    count: 'not sent',
  },
  {
    kind: 'PoE2 store down',
    status: 503,
    is: (d) => d.startsWith('the poe2 archive is unavailable: '),
    count: 'not sent',
  },
  {
    kind: 'archive unreachable',
    status: 503,
    is: (d) => d === 'archive unreachable',
    count: 'not sent',
  },
  {
    kind: 'bad request body',
    status: 400,
    is: (d) => d.startsWith('bad agent search:'),
    count: 'not sent',
  },
  {
    kind: 'query refused by the trade site',
    status: 400,
    is: (d) => d.startsWith('egress:'),
    count: 'counted',
  },
  {
    kind: 'upstream failure',
    status: 502,
    is: (d) => d.startsWith('egress:'),
    count: 'counted',
  },
];
const searchDoorCount = (status: number, detail: string): RefusalCount =>
  searchDoorRefusals().find((r) => r.status === status && r.is(detail))?.count ?? 'unknown';
const classOf = (failure: AgentFailure): RefusalCount => {
  const { status, body } = toAgentAnswer(failure);
  return searchDoorCount(status, body.error);
};

describe('the old PoB client classification', () => {
  it('each text sorts into the same searchDoorCount class as the old text', () => {
    // Each row: the failure, and the class the old PoB client gave the old service's text for the same state.
    const rows: readonly (readonly [AgentFailure, RefusalCount])[] = [
      [{ kind: 'bank-refused', retryAfterMs: 1200, detail: 'gated' }, 'not sent'],
      [{ kind: 'ggg-429', retryAfterSec: 60 }, 'counted'],
      [{ kind: 'session-refused', status: 401 }, 'counted'],
      [{ kind: 'session-refused', status: 403 }, 'counted'],
      // D-S34-2: no cookie sends nothing, but the old prefix counts it: over by one, never under.
      [{ kind: 'no-session' }, 'counted'],
      [{ kind: 'stopping' }, 'not sent'],
      [{ kind: 'no-league', game: 'poe1' }, 'not sent'],
      [{ kind: 'no-league', game: 'poe2' }, 'not sent'],
      [{ kind: 'store-closed', game: 'poe1', reason: 'x' }, 'not sent'],
      [{ kind: 'store-closed', game: 'poe2', reason: 'connection refused' }, 'not sent'],
      [{ kind: 'bad-request', text: 'bad agent search: unknown field "league"' }, 'not sent'],
      [{ kind: 'trade-error', message: scrubCut('Invalid query', []) }, 'counted'],
      [{ kind: 'egress', what: scrubCut('search answered 500', []) }, 'counted'],
      // New states with no old text: the old PoB client says it does not know, never a wrong class.
      [{ kind: 'one-sender' }, 'unknown'],
      [{ kind: 'deadline', path: '/v1/agent/trade/search', seconds: 85 }, 'unknown'],
    ];
    for (const [failure, expected] of rows) {
      expect(classOf(failure), failure.kind).toBe(expected);
    }
  });
});

const COOKIE = 'POESESSID-canary-0123456789abcdef0123456789abcdef';
const TOKEN = 'bearer-canary-fedcba9876543210';

describe('scrubCut', () => {
  it('a canary cookie and token echoed in a 400 and a 500 body, one across byte 200, never survive the cut', () => {
    const body400 = `{"error":{"code":2,"message":"Invalid query ${COOKIE} ${TOKEN}"}}`;
    const across = `${'x'.repeat(200 - 10)}${COOKIE}`;
    const body500 = `{"error":{"code":1,"message":"${TOKEN}"}} ${across}`;
    for (const body of [body400, body500, across]) {
      const cut = scrubCut(body, [COOKIE, TOKEN]);
      expect(cut).not.toContain(COOKIE.slice(0, 10));
      expect(cut).not.toContain(TOKEN.slice(0, 10));
      expect(new TextEncoder().encode(cut).byteLength).toBeLessThanOrEqual(200);
    }
    expect(scrubCut(across, [COOKIE])).toBe(`${'x'.repeat(190)}<redacted>`);
  });

  it('a JSON-escaped or URL-encoded echo is scrubbed too, an empty secret is ignored, a cut never splits a character', () => {
    const odd = 'a"b/c+d=e';
    expect(scrubCut(`x ${JSON.stringify(odd)} ${encodeURIComponent(odd)} y`, [odd, ''])).toBe(
      'x "<redacted>" <redacted> y',
    );
    expect(scrubCut('é'.repeat(150), [])).toBe('é'.repeat(100));
    expect(scrubCut('ab'.repeat(5), [], 4)).toBe('abab');
  });
});
