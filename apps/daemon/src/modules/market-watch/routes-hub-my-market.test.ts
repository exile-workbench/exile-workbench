// @layer module (createServer's guards and inject over fake ports). GET /hub/data/my-market/items.
import { readFixture } from '@exile-workbench/config/testing';
import {
  ApiErrorSchema,
  LeagueIdSchema,
  ListingIdSchema,
  MyMarketItemsAnswerSchema,
  parseJson,
  parseJsonText,
} from '@exile-workbench/contracts';
import type { ArchiveRef, OwnListing } from '@exile-workbench/store';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createServer } from '../../http/server.ts';
import { registerMyMarketItemsRoute, type MyMarketItemsRouteDeps } from './routes-hub-my-market.ts';

const PORT = 17862;
const TOKEN = 'c3'.repeat(32);
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const NOW = 1_793_016_000_000;
const FIXTURE = 'packages/contracts/fixtures/sell/my-market-items.json';

const leagueOf = (name: string) => LeagueIdSchema.parse(name);

const ref = (file: string): ArchiveRef => ({ file, offset: 0, length: 1 });

const listing = (
  id: string,
  league: string,
  at: { readonly ref: ArchiveRef; readonly index: number } | null,
): OwnListing => ({
  league: leagueOf(league),
  listingId: ListingIdSchema.parse(id),
  account: 'Owner#0001',
  firstSeenMs: NOW - 3_600_000,
  lastSeenMs: NOW,
  goneAtMs: null,
  goneKind: null,
  ask:
    at === null
      ? null
      : {
          atMs: NOW,
          amount: 9,
          currency: 'exalted',
          priceType: '~price',
          indexedAtMs: NOW,
          archive: at.ref,
          resultIndex: at.index,
        },
});

// An archived fetch record line: the trade client's record whose body is the fetch answer text.
const lineOf = (result: readonly unknown[]): string =>
  JSON.stringify({ body: JSON.stringify({ result }) });

// The contract's recorded securable fetch page: its result entries, as the archive holds them.
const recordedResult = (): readonly unknown[] => {
  const record = parseJson(
    readFixture('packages/contracts/fixtures/trade2/f/fetch-securable.json'),
    z.object({ body: z.string() }),
    'fetch-securable.json',
  );
  if (!record.ok) {
    throw new Error('fetch-securable.json does not parse');
  }
  const body = parseJsonText(record.value.body);
  const parsed = body.ok ? z.object({ result: z.array(z.unknown()) }).safeParse(body.value) : null;
  if (parsed?.success !== true) {
    throw new Error('fetch-securable.json body holds no result');
  }
  return parsed.data.result;
};

type Seed = {
  readonly listings: readonly OwnListing[] | 'failing';
  readonly lines: Readonly<Record<string, string | null>>;
};

const appOf = async (seed: Seed) => {
  const reads: string[] = [];
  const logs: string[] = [];
  const deps: MyMarketItemsRouteDeps = {
    listings: () =>
      seed.listings === 'failing'
        ? { ok: false, error: { code: 'store.read', detail: 'disk gone' } }
        : { ok: true, value: seed.listings },
    archiveRead: async (at) => {
      await Promise.resolve();
      reads.push(`${at.file}:${String(at.offset)}`);
      const line = seed.lines[at.file];
      return line === undefined || line === null
        ? { ok: false, error: { code: 'archive.missing', detail: 'line cut' } }
        : { ok: true, value: line };
    },
    log: (line) => {
      logs.push(line);
    },
  };
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  await registerMyMarketItemsRoute(app, deps);
  await app.ready();
  return { app, reads, logs };
};

const itemsOf = (body: string) => {
  const parsed = parseJson(body, MyMarketItemsAnswerSchema, 'MyMarketItemsAnswer');
  if (!parsed.ok) {
    throw new Error(`the answer does not parse: ${body}`);
  }
  return parsed.value;
};

describe('my market items route', () => {
  it('on /hub/data/my-market/items no token answers 401, league .. answers 400 bad_request, a listings Err answers 503 with an ApiError, and seeded ports match my-market-items.json', async () => {
    const fixture = itemsOf(readFixture(FIXTURE));
    const [first, second] = fixture.items;
    const { app } = await appOf({
      listings: [
        listing(first?.listingId ?? '', fixture.league, { ref: ref('a'), index: 0 }),
        listing(second?.listingId ?? '', fixture.league, null),
      ],
      lines: {
        a: lineOf([
          {
            id: first?.listingId,
            item: {
              name: 'Grim Bite',
              typeLine: 'Ultimate Leather',
              baseType: 'Ultimate Leather',
              explicitMods: ['+42 to maximum Life'],
            },
          },
        ]),
      },
    });
    const url = `/hub/data/my-market/items?league=${encodeURIComponent(fixture.league)}`;
    const noToken = await app.inject({ method: 'GET', url, headers: { host: AUTH.host } });
    expect(noToken.statusCode).toBe(401);
    const bad = await app.inject({
      method: 'GET',
      url: '/hub/data/my-market/items?league=..',
      headers: AUTH,
    });
    expect(bad.statusCode).toBe(400);
    expect(parseJson(bad.body, ApiErrorSchema, 'ApiError')).toMatchObject({
      ok: true,
      value: { code: 'bad_request' },
    });
    const answer = await app.inject({ method: 'GET', url, headers: AUTH });
    expect(answer.statusCode).toBe(200);
    expect(itemsOf(answer.body)).toEqual(fixture);
    await app.close();

    const down = await appOf({ listings: 'failing', lines: {} });
    const refused = await down.app.inject({ method: 'GET', url, headers: AUTH });
    expect(refused.statusCode).toBe(503);
    expect(parseJson(refused.body, ApiErrorSchema, 'ApiError').ok).toBe(true);
    await down.app.close();
  });

  it('three listings on two archive lines read each line once, and a failing line answers item null for its listings, the other listing its summary, with one unreadable log line', async () => {
    const result = recordedResult();
    const league = 'Standard';
    const { app, reads, logs } = await appOf({
      listings: [
        listing('one1', league, { ref: ref('good'), index: 0 }),
        listing('two2', league, { ref: ref('good'), index: 1 }),
        listing('three3', league, { ref: ref('gone'), index: 0 }),
      ],
      lines: { good: lineOf(result), gone: null },
    });
    const res = await app.inject({
      method: 'GET',
      url: `/hub/data/my-market/items?league=${league}`,
      headers: AUTH,
    });
    expect(res.statusCode).toBe(200);
    const items = itemsOf(res.body).items;
    expect(items.map((e) => e.listingId)).toEqual(['one1', 'two2', 'three3']);
    expect(items[0]?.item?.label).toEqual(expect.any(String));
    expect(items[1]?.item).not.toBeNull();
    expect(items[2]?.item).toBeNull();
    expect(reads).toHaveLength(2);
    expect(new Set(reads)).toEqual(new Set(['gone:0', 'good:0']));
    expect(logs).toEqual([`my-market items league=${league} listings=3 unreadable=1`]);
    await app.close();
  });

  it('a null ask, a resultIndex past result and a null result entry each answer item null', async () => {
    const league = 'Standard';
    const { app } = await appOf({
      listings: [
        listing('noask1', league, null),
        listing('past2', league, { ref: ref('short'), index: 5 }),
        listing('null3', league, { ref: ref('holes'), index: 0 }),
      ],
      lines: { short: lineOf([{ item: { typeLine: 'Sapphire Ring' } }]), holes: lineOf([null]) },
    });
    const res = await app.inject({
      method: 'GET',
      url: `/hub/data/my-market/items?league=${league}`,
      headers: AUTH,
    });
    expect(itemsOf(res.body).items.map((e) => e.item)).toEqual([null, null, null]);
    await app.close();
  });
});
