// @layer unit. The client facade (R1, R12, R20, R22, R23, R25) over the recorded tapes, a fake bank, transport, archive and clock.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeClock } from '../testing/fake-clock.ts';
import type { TransportResponse } from '../bank/types.ts';
import { createTrade2Client, type Trade2Client } from './create.ts';
import { tapeToResponse } from './fixtures/tape.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
  type FakeBank,
  type FakeTransport,
  type MemoryArchive,
  type TransportScript,
} from './testing.ts';
import type { CallInput } from './types.ts';

const RECORDED = 'packages/contracts/fixtures/trade2/';
const LEAGUE = 'Forbidden Rites';
const SESSION = 'abc123def456';
const USER_AGENT = 'ExileWorkbench/0.0.0 (contact: user@example.com)';

const TapeSchema = z.looseObject({
  path: z.string(),
  requestBody: z.unknown().optional(),
});

const ExchangeTapeSchema = z.looseObject({
  requestBody: z.looseObject({
    query: z.looseObject({ status: z.looseObject({ option: z.string() }) }),
  }),
});

const ResultKeysSchema = z.looseObject({ result: z.record(z.string(), z.unknown()) });

type Tape = {
  readonly path: string;
  readonly requestBody: unknown;
  readonly response: TransportResponse;
  readonly raw: unknown;
};

const tape = (name: string): Tape => {
  const file = `${RECORDED}${name}`;
  const raw = parseJson(readFixture(file), z.unknown(), file);
  if (!raw.ok) {
    throw new Error(`fixture ${file} is not JSON`);
  }
  const parsed = TapeSchema.parse(raw.value);
  return {
    path: parsed.path,
    requestBody: parsed.requestBody,
    response: tapeToResponse(raw.value),
    raw: raw.value,
  };
};

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** The tape's answer with a `set-cookie` added, so the record's allow-list is exercised. */
const withSetCookie = (response: TransportResponse): TransportResponse => ({
  ...response,
  headers: { ...response.headers, 'set-cookie': `POESESSID=${SESSION}; path=/` },
});

const hexId = (n: number): string => n.toString(16).padStart(64, '0');

/** The ids and query id of the recorded fetch `r5.json` (10 ids). */
const recordedFetch = (path: string): { readonly ids: string[]; readonly queryId: string } => {
  const [idsPart = '', query = ''] = path.replace('/api/trade2/fetch/', '').split('?query=');
  return { ids: idsPart.split(','), queryId: decodeURIComponent(query) };
};

const call = (): CallInput => ({
  priority: 'click',
  origin: 'test',
  signal: new AbortController().signal,
});

type Harness = {
  readonly client: Trade2Client;
  readonly bank: FakeBank;
  readonly transport: FakeTransport;
  readonly archive: MemoryArchive;
};

const harness = (script: TransportScript): Harness => {
  const clock = createFakeClock({ wallMs: 1_792_000_000_000 });
  const bank = createFakeBank();
  const transport = createFakeTransport(script);
  const archive = createMemoryArchive();
  let sequence = 0;
  const client = createTrade2Client({
    acquire: bank.acquire,
    observe: bank.observe,
    transport,
    session: fakeSession(SESSION),
    appendRecord: archive.append,
    archiveWritable: async () => Promise.resolve(true),
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => {
      sequence += 1;
      return `record-${String(sequence)}`;
    },
    userAgent: USER_AGENT,
    log: { warn: () => undefined },
  });
  return { client, bank, transport, archive };
};

type Tapes = {
  readonly search: Tape;
  readonly fetch: Tape;
  readonly exchange: Tape;
  readonly leagues: Tape;
};

const tapes = (): Tapes => ({
  search: tape('r3.json'),
  fetch: tape('r5.json'),
  exchange: tape('r9-E2.json'),
  leagues: tape('r1.json'),
});

/** Answers each request from the tape of its endpoint, with a `set-cookie` header added. */
const replay =
  (t: Tapes): TransportScript =>
  async (req) => {
    const routes: readonly [string, Tape][] = [
      ['/api/trade2/search/', t.search],
      ['/api/trade2/fetch/', t.fetch],
      ['/api/trade2/exchange/', t.exchange],
      ['/api/trade2/data/leagues', t.leagues],
    ];
    const route = routes.find(([prefix]) => req.path.startsWith(prefix));
    if (route === undefined) {
      throw new Error(`no tape for ${req.path}`);
    }
    return Promise.resolve({ ok: true, value: withSetCookie(route[1].response) });
  };

/** The recorded exchange body (`online`), and its copy with `status.option` set to `securable`. */
const exchangeBodies = (t: Tape): { readonly online: string; readonly securable: string } => {
  const parsed = ExchangeTapeSchema.parse(t.raw);
  const body = parsed.requestBody;
  return {
    online: JSON.stringify(body),
    securable: JSON.stringify({
      ...body,
      query: { ...body.query, status: { ...body.query.status, option: 'securable' } },
    }),
  };
};

describe('client', () => {
  it('search, fetch, exchange and leagues for Forbidden Rites reach the transport as the four recorded paths and no other request', async () => {
    const t = tapes();
    const h = harness(replay(t));
    const fetched = recordedFetch(t.fetch.path);

    const search = await h.client.search({
      ...call(),
      league: LEAGUE,
      body: JSON.stringify(t.search.requestBody),
    });
    const fetch = await h.client.fetch({ ...call(), league: LEAGUE, ...fetched, parentId: null });
    const exchange = await h.client.exchange({
      ...call(),
      league: LEAGUE,
      body: exchangeBodies(t.exchange).securable,
    });
    const leagues = await h.client.leagues(call());

    expect([search.ok, fetch.ok, exchange.ok, leagues.ok]).toEqual([true, true, true, true]);
    expect(fetched.ids).toHaveLength(10);
    expect(h.transport.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `POST ${t.search.path}`,
      `GET ${t.fetch.path}`,
      `POST ${t.exchange.path}`,
      `GET ${t.leagues.path}`,
    ]);
    expect(t.search.path).toBe('/api/trade2/search/poe2/Forbidden%20Rites');
    expect(t.exchange.path).toBe('/api/trade2/exchange/Forbidden%20Rites');
    expect(t.leagues.path).toBe('/api/trade2/data/leagues');
    expect(h.bank.requests.map((r) => r.family)).toEqual([
      'search',
      'fetch',
      'exchange',
      'trade-data',
    ]);
  });

  it('a search, a 3-chunk fetch and an exchange append exactly 5 records before their calls resolve, bodies equal the bytes sent and received, and no record holds the session, cookie or set-cookie', async () => {
    const t = tapes();
    const h = harness(replay(t));
    const ids = [
      ...recordedFetch(t.fetch.path).ids,
      ...Array.from({ length: 15 }, (_, i) => hexId(i + 1)),
    ];

    const search = await h.client.search({
      ...call(),
      league: LEAGUE,
      body: JSON.stringify(t.search.requestBody),
    });
    expect(h.archive.records).toHaveLength(1);
    const fetch = await h.client.fetch({
      ...call(),
      league: LEAGUE,
      queryId: recordedFetch(t.fetch.path).queryId,
      ids,
      parentId: null,
    });
    expect(h.archive.records).toHaveLength(4);
    const exchange = await h.client.exchange({
      ...call(),
      league: LEAGUE,
      body: exchangeBodies(t.exchange).securable,
    });
    expect(h.archive.records).toHaveLength(5);

    expect([search.ok, fetch.ok, exchange.ok]).toEqual([true, true, true]);
    expect(search.archived).toEqual({ file: 'trade-test.jsonl', offset: 0, length: 1 });
    expect(fetch.archived).toEqual({ file: 'trade-test.jsonl', offset: 1, length: 1 });
    expect(exchange.archived).toEqual({ file: 'trade-test.jsonl', offset: 4, length: 1 });
    expect(h.archive.records.map((r) => r.kind)).toEqual([
      'search',
      'fetch',
      'fetch',
      'fetch',
      'exchange',
    ]);
    expect(h.archive.records.map((r) => r.requestBody)).toEqual(
      h.transport.calls.map((c) => c.body),
    );
    expect(h.archive.records.map((r) => r.body)).toEqual([
      text(t.search.response.body),
      text(t.fetch.response.body),
      text(t.fetch.response.body),
      text(t.fetch.response.body),
      text(t.exchange.response.body),
    ]);
    const stored = JSON.stringify(h.archive.records);
    expect(stored).not.toContain(SESSION);
    expect(stored.toLowerCase()).not.toContain('cookie');
  });

  it('r9-E2.json gives 5 offers keyed by their result keys, a null complexity parses, the securable copy is sent unchanged and the recorded online body is not-securable with zero grants', async () => {
    const t = tapes();
    const h = harness(replay(t));
    const bodies = exchangeBodies(t.exchange);
    const recorded = parseJson(text(t.exchange.response.body), ResultKeysSchema, 'r9-E2 body');
    if (!recorded.ok) {
      throw new Error('r9-E2 body is not an answer');
    }

    const online = await h.client.exchange({ ...call(), league: LEAGUE, body: bodies.online });
    expect(online).toEqual({
      ok: false,
      error: {
        kind: 'refused',
        reason: 'not-securable',
        retryAfterMs: null,
        detail: 'body: query.status.option is not securable',
      },
      archived: null,
    });
    expect(h.bank.requests).toHaveLength(0);
    expect(h.transport.calls).toHaveLength(0);

    const exchange = await h.client.exchange({
      ...call(),
      league: LEAGUE,
      body: bodies.securable,
    });
    expect(h.transport.calls.map((c) => c.body)).toEqual([bodies.securable]);
    expect(exchange.ok).toBe(true);
    const answer = exchange.ok ? exchange.value.answer : null;
    expect(Object.keys(answer?.result ?? {})).toEqual(Object.keys(recorded.value.result));
    expect(Object.keys(recorded.value.result)).toHaveLength(5);
    expect(answer?.complexity).toBeNull();
  });

  it('every URL names the given league and the client exposes no default league', async () => {
    const t = tapes();
    const h = harness(replay(t));
    const fetched = recordedFetch(t.fetch.path);

    expect(new Set(Object.keys(h.client))).toEqual(
      new Set([
        'account',
        'exchange',
        'fetch',
        'history',
        'leagues',
        'ownShopSearch',
        'search',
        'sessionSaved',
        'status',
        'tradeData',
      ]),
    );
    const unset = await h.client.search({
      ...call(),
      league: '',
      body: JSON.stringify(t.search.requestBody),
    });
    expect(unset).toMatchObject({ ok: false, error: { kind: 'refused', reason: 'invalid-input' } });
    expect(h.transport.calls).toHaveLength(0);

    await h.client.search({
      ...call(),
      league: LEAGUE,
      body: JSON.stringify(t.search.requestBody),
    });
    await h.client.fetch({ ...call(), league: LEAGUE, ...fetched, parentId: null });
    await h.client.exchange({
      ...call(),
      league: LEAGUE,
      body: exchangeBodies(t.exchange).securable,
    });
    await h.client.leagues(call());
    await h.client.search({
      ...call(),
      league: 'Standard',
      body: JSON.stringify(t.search.requestBody),
    });

    expect(h.archive.records.map((r) => [r.kind, r.league])).toEqual([
      ['search', LEAGUE],
      ['fetch', LEAGUE],
      ['exchange', LEAGUE],
      ['leagues', null],
      ['search', 'Standard'],
    ]);
    expect(h.transport.calls.map((c) => c.path.split('?')[0]?.split('/').at(-1))).toEqual([
      'Forbidden%20Rites',
      fetched.ids.join(','),
      'Forbidden%20Rites',
      'leagues',
      'Standard',
    ]);
  });

  it('a 25-id fetch, a search and a second 25-id fetch each start with an empty chunk table, 3 chunks and their own grants, and the counters add up', async () => {
    const t = tapes();
    const h = harness(replay(t));
    const { queryId } = recordedFetch(t.fetch.path);
    const ids = (from: number): string[] => Array.from({ length: 25 }, (_, i) => hexId(from + i));

    const first = await h.client.fetch({
      ...call(),
      league: LEAGUE,
      queryId,
      ids: ids(1),
      parentId: null,
    });
    const search = await h.client.search({
      ...call(),
      league: LEAGUE,
      body: JSON.stringify(t.search.requestBody),
    });
    const second = await h.client.fetch({
      ...call(),
      league: LEAGUE,
      queryId,
      ids: ids(101),
      parentId: search.ok ? search.value.recordId : null,
    });

    expect([first.ok, search.ok, second.ok]).toEqual([true, true, true]);
    expect(h.bank.requests.map((r) => r.family)).toEqual([
      'fetch',
      'fetch',
      'fetch',
      'search',
      'fetch',
      'fetch',
      'fetch',
    ]);
    expect(h.transport.calls).toHaveLength(7);
    expect(h.archive.records.map((r) => r.chunk)).toEqual([
      { index: 0, of: 3 },
      { index: 1, of: 3 },
      { index: 2, of: 3 },
      null,
      { index: 0, of: 3 },
      { index: 1, of: 3 },
      { index: 2, of: 3 },
    ]);
    // Every chunk's parent is the search record id the caller passed (S3 data), never chunk 0.
    expect(search.ok && search.value.recordId).toBe('record-4');
    expect(h.archive.records.map((r) => r.parentId)).toEqual([
      null,
      null,
      null,
      null,
      'record-4',
      'record-4',
      'record-4',
    ]);
    const status = h.client.status();
    expect(status.sent).toEqual({
      search: 1,
      fetch: 6,
      exchange: 0,
      leagues: 0,
      'trade-data': 0,
      history: 0,
      account: 0,
      stash: 0,
    });
    expect(status.outcomes.ok).toBe(7);
    expect(status.session).toBe('ok');
    expect(status.archiveDegraded).toBe(false);
  });
});
