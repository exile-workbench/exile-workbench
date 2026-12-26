// @layer unit. S34 R4, R7, R8, R11-R17, AC7, AC11-AC15, AC17 (door half): the search door over a fake trade client,
// an in-memory row port and a fake clock; no request leaves the process.
import type { Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { toAgentAnswer } from '../refusal.ts';
import {
  answerOf,
  CANARY,
  entriesOf,
  harness as harnessOf,
  online,
  parseRequest,
  refusedBudget,
  reversed,
  searchFixture,
  withoutComment,
  type Harness,
} from './search.testing.ts';

const fx = searchFixture();
const REQUEST = parseRequest(fx.request);
const ENTRIES = entriesOf(fx);
const harness = (game?: Game, opts?: { readonly league?: string | null }): Harness =>
  harnessOf(fx, game, opts);

describe('securable only', () => {
  it('PoE1 and PoE2 bodies with status online answer 400 before any grant', async () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const h = harness(game);
      const outcome = await h.run(online(fx.request, game === 'poe2' ? 'poe2' : undefined));
      expect(outcome.ok ? null : toAgentAnswer(outcome.failure)).toMatchObject({
        status: 400,
        body: { ok: false, error: 'bad agent search: query.status.option must be "securable"' },
      });
      expect(h.sent).toMatchObject({ search: 0, fetch: 0 });
      expect(h.rows).toHaveLength(0);
      expect(h.lines).toHaveLength(1);
    }
  });
});

describe('fresh and exact replay', () => {
  it('a fresh call answers the fixture response, then key order replays at spend 0, offset 1 spends one fetch, again a pure replay, past the ids an empty page, maxAgeMinutes 0 a fresh search', async () => {
    const h = harness();
    const fresh = await answerOf(h.run(REQUEST));
    expect(fresh).toEqual(withoutComment(fx.response));
    expect(h.sent).toMatchObject({ search: 1, fetch: 1 });
    expect(h.deps.counters.search.count()).toBe(1);

    const reordered = parseRequest(reversed({ ...fx.request, purpose: 'p' }));
    const replay = await answerOf(h.run({ ...reordered, top: 2 }));
    expect(replay).toMatchObject({
      cached: true,
      match: 'exact',
      replayOf: 1,
      spend: { searches: 0, fetches: 0 },
    });
    expect(replay.listings).toEqual(fresh.listings);

    const page = await answerOf(h.run({ ...REQUEST, offset: 1 }));
    expect(page).toMatchObject({
      cached: true,
      match: 'exact',
      replayOf: 1,
      offset: 1,
      spend: { searches: 0, fetches: 1 },
    });
    expect(page.listings.map((l) => l.id)).toEqual(ENTRIES.slice(1, 3).map((e) => e.id));
    const again = await answerOf(h.run({ ...REQUEST, offset: 1 }));
    expect(again).toMatchObject({ replayOf: 3, spend: { searches: 0, fetches: 0 } });
    expect(again.listings).toEqual(page.listings);

    const empty = await answerOf(h.run({ ...REQUEST, offset: 3 }));
    expect(empty).toMatchObject({
      listings: [],
      idsAvailable: 3,
      spend: { searches: 0, fetches: 0 },
    });
    expect(h.sent).toMatchObject({ search: 1, fetch: 2 });

    const zero = await answerOf(h.run({ ...REQUEST, maxAgeMinutes: 0 }));
    expect(zero).toMatchObject({ cached: false, spend: { searches: 1, fetches: 1 } });
    expect(h.sent.search).toBe(2);
  });

  it('a fresh call, a page fetch and a pure replay write rows with R17 replay_of and NULLs', async () => {
    const h = harness();
    await h.run(REQUEST);
    await h.run({ ...REQUEST, offset: 1 });
    await h.run({ ...REQUEST, offset: 1 });
    expect(
      h.rows.map((r) => [
        r.replayOf,
        r.resultIds === null,
        r.listings === null,
        r.searches,
        r.fetches,
      ]),
    ).toEqual([
      [null, false, false, 1, 1],
      [1, true, false, 0, 1],
      [2, true, true, 0, 0],
    ]);
  });

  it('the near body after the weighted body answers match near from its row at no spend', async () => {
    const h = harness();
    await h.run(parseRequest(fx.weightedRequest));
    const near = await answerOf(h.run(parseRequest(fx.nearRequest)));
    expect(near).toMatchObject({
      match: 'near',
      replayOf: 1,
      cached: true,
      spend: { searches: 0, fetches: 0 },
    });
    expect(h.sent.search).toBe(1);
  });

  it('a weighted search, then the same without one weight-16 stat within maxAgeMinutes 5, sends a fresh search and carries no match (the 19.12.2026 staff search)', async () => {
    const staff = [
      { id: 'explicit.stat_2886964002', value: { weight: 0.62 } },
      { id: 'explicit.stat_2891184298', value: { weight: 0.6 } },
      { id: 'explicit.stat_124131830', value: { weight: 16 } },
      { id: 'explicit.stat_591105508', value: { weight: 16 } },
      { id: 'explicit.stat_extra_damage_a', value: { weight: 0.75 } },
      { id: 'explicit.stat_extra_damage_b', value: { weight: 0.75 } },
      { id: 'explicit.stat_extra_damage_c', value: { weight: 0.75 } },
    ];
    const requestOf = (filters: readonly unknown[]): ReturnType<typeof parseRequest> =>
      parseRequest({
        ...fx.weightedRequest,
        maxAgeMinutes: 5,
        query: {
          query: {
            status: { option: 'securable' },
            stats: [{ type: 'weight', value: { min: 90 }, filters }],
          },
          sort: { price: 'asc' },
        },
      });
    const h = harness();
    await answerOf(h.run(requestOf(staff)));
    const second = await answerOf(
      h.run(requestOf(staff.filter((f) => f.id !== 'explicit.stat_591105508'))),
    );
    expect(second).toMatchObject({ cached: false, spend: { searches: 1, fetches: 1 } });
    expect(second.match).toBeUndefined();
    expect(second.replayOf).toBeUndefined();
    expect(h.sent.search).toBe(2);
  });
});

describe('partial', () => {
  it('a bank-refused fetch with retryAfterMs 4200 answers partial Retry after 5 seconds and spend 1 search, the next call fetches without a search', async () => {
    const h = harness();
    h.script.fetch.push(refusedBudget(4200));
    const partial = await answerOf(h.run(REQUEST));
    expect(partial).toEqual({
      ...withoutComment(fx.partialResponse),
      fetchError: 'Retry after 5 seconds',
    });
    const next = await answerOf(h.run(REQUEST));
    expect(next).toMatchObject({
      cached: true,
      partial: false,
      spend: { searches: 0, fetches: 1 },
    });
    expect(h.sent).toMatchObject({ search: 1, fetch: 1 });
  });
});

describe('single flight', () => {
  it('two calls of one key send one search and the second answers from the first row', async () => {
    const h = harness();
    const [a, b] = await Promise.all([answerOf(h.run(REQUEST)), answerOf(h.run(REQUEST))]);
    expect(h.sent.search).toBe(1);
    expect(a.cached).toBe(false);
    expect(b).toMatchObject({ cached: true, replayOf: 1, spend: { searches: 0, fetches: 0 } });
  });
});

describe('search deadline', () => {
  it('a grant held past 85000 ms answers the deadline row and is withdrawn unsent', async () => {
    const h = harness();
    h.script.search.push('hold');
    const pending = h.run(REQUEST);
    await h.clock.advanceSettled(85_000);
    const outcome = await pending;
    expect(outcome.ok ? null : toAgentAnswer(outcome.failure, outcome.spend)).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: 'deadline: /v1/agent/trade/search held past 85 s' },
    });
    expect(h.sent).toMatchObject({ search: 0, withdrawn: 1 });
  });

  it('a caller gone withdraws its queued grant', async () => {
    const h = harness();
    h.script.search.push('hold');
    const caller = new AbortController();
    const pending = h.run(REQUEST, caller.signal);
    await h.clock.advanceSettled(10);
    caller.abort();
    await pending;
    expect(h.sent).toMatchObject({ search: 0, withdrawn: 1 });
  });

  it('a deadline after the search was sent answers partial 200 with the deadline fetchError and spend 1 search', async () => {
    const h = harness();
    h.script.fetch.push('hold');
    const pending = h.run(REQUEST);
    await h.clock.advanceSettled(85_000);
    const answer = await answerOf(pending);
    expect(answer).toMatchObject({
      partial: true,
      cached: false,
      fetchError: 'deadline: /v1/agent/trade/search held past 85 s',
      spend: { searches: 1, fetches: 0 },
      listings: [],
    });
    expect(h.sent.withdrawn).toBe(1);
  });
});

describe('search refusals', () => {
  it('no league, an unwritable store per game and an unreadable archive answer before any grant', async () => {
    const none = harness('poe2', { league: null });
    const noLeague = await none.run({ ...REQUEST, game: 'poe2' });
    expect(noLeague.ok ? null : toAgentAnswer(noLeague.failure).body.error).toBe(
      'no poe2 league configured',
    );
    for (const [game, text] of [
      ['poe1', 'archive unreachable'],
      ['poe2', 'the poe2 archive is unavailable: disk full'],
    ] as const) {
      const h = harness(game);
      h.state.unwritable = 'disk full';
      const outcome = await h.run(REQUEST);
      expect(outcome.ok ? null : toAgentAnswer(outcome.failure).body.error).toBe(text);
      expect(h.sent.search).toBe(0);
    }
    const closed = harness();
    closed.state.failReads = true;
    const unread = await closed.run(REQUEST);
    expect(unread.ok ? null : toAgentAnswer(unread.failure).body.error).toBe('archive unreachable');
  });

  it('a trade error echoing the cookie canary is scrubbed from the answer, the line and the rows', async () => {
    const h = harness();
    h.script.search.push({
      refused: {
        kind: 'trade-error',
        status: 400,
        code: 2,
        message: `bad query ${CANARY}`,
        class: 'query',
      },
    });
    const outcome = await h.run(REQUEST);
    const body = outcome.ok ? null : toAgentAnswer(outcome.failure).body;
    expect(body?.error).toBe('egress: search refused by the trade API: bad query <redacted>');
    expect(JSON.stringify([h.lines, h.rows, body])).not.toContain(CANARY);
    expect(h.lines[0]?.line.status).toBe(400);
  });
});
