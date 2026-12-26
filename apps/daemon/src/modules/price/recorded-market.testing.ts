// Test double (S30 AC4): the old ladder's recorded `oracle-agreed` case as a run's stats, game data and trade client.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  PriceRungSchema,
  QueryIdSchema,
  type Game,
  type ListingId,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { buildQuery, type PricingInput } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import { z } from 'zod';
import { ladderInput } from '../../ladder-ask.testing.ts';
import { countingTrade2 } from './ask-testing.ts';

export const NOW_MS = 1_800_000_000_000;
export const LEAGUES = {
  poe1: LeagueIdSchema.parse('Mercenaries'),
  poe2: LeagueIdSchema.parse('Dawn'),
} as const;
export const CATEGORY = 'Boots';

const unused = (): never => {
  throw new Error('not used');
};

const idOf = (oldId: string): ListingId => ListingIdSchema.parse(oldId.replaceAll('-', ''));

/** The `oracle-agreed` case of the old ladder: its market, its rungs and its first search's stat rows. */
export const recorded = () => {
  const file = parseJson(
    readFixture('packages/pricing/test/fixtures/old-pricer/full-ladder.json'),
    z.looseObject({
      cases: z.array(z.looseObject({ name: z.string() })),
    }),
    'full-ladder.json',
  );
  const found = file.ok
    ? file.value.cases.find((c) => c.name === 'synthetic/oracle-agreed')
    : undefined;
  return z
    .looseObject({
      input: z.looseObject({
        market: z.looseObject({
          script: z.array(z.looseObject({ total: z.number(), ids: z.array(z.string()) })),
        }),
        listings: z.record(
          z.string(),
          z.looseObject({
            id: z.string(),
            listing: z.looseObject({
              price: z.looseObject({ amount: z.number(), currency: CurrencyIdSchema }),
              account: z.looseObject({ name: z.string() }),
            }),
          }),
        ),
      }),
      searches: z.array(z.looseObject({ requestText: z.string() })),
      result: z.looseObject({ rungs: z.array(PriceRungSchema) }),
    })
    .parse(found);
};

export type Recorded = ReturnType<typeof recorded>;

const SearchSchema = z.looseObject({
  query: z.looseObject({
    stats: z.array(
      z.looseObject({
        type: z.string(),
        filters: z.array(
          z.looseObject({ id: z.string(), value: z.looseObject({ min: z.number().optional() }) }),
        ),
      }),
    ),
  }),
});

/** Each stat group of a search body: its type and its ids. */
export const groupsOf = (text: string) => {
  const body = parseJson(text, SearchSchema, 'search body');
  return body.ok
    ? body.value.query.stats.map((g) => [g.type, g.filters.map((f) => f.id)])
    : body.error.issues;
};

/** The recorded first search's explicit rows as stats of the run (its pseudo row needs the pseudo tables). */
export const statsOf = (c: Recorded): PricingInput['stats'] => {
  const first = parseJson(c.searches[0]?.requestText ?? '', SearchSchema, 'search body');
  const rows = first.ok ? first.value.query.stats.flatMap((g) => g.filters) : [];
  return rows
    .filter((row) => row.id.startsWith('explicit.'))
    .map((row) => ({
      tradeIds: [row.id],
      text: `text of ${row.id}`,
      statRef: `ref of ${row.id}`,
      tag: 'explicit',
      roll: { min: row.value.min ?? 1, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
      option: null,
      sourceTiers: [null],
      hidden: false,
      disabled: false,
    }));
};

const inputOf = (game: Game, stats: PricingInput['stats']): PricingInput => ({
  ...ladderInput({
    ...{ game, league: LEAGUES[game], stats },
    worn: { category: CATEGORY, itemClass: 'Boots', baseType: 'Two-Toned Boots' },
  }),
  aptFilters: {},
});

export const gameDataOf = (game: Game, stats: PricingInput['stats']): GameData => ({
  buildInput: () => ({
    ok: true,
    value: { kind: 'input', input: inputOf(game, stats), rung0Hash: 'r1', warnings: [] },
  }),
  buildListingInput: unused,
  tradeTagToRefName: () => new Map(),
  tierTable: () => null,
  pseudoTables: () => null,
  ...(game === 'poe1'
    ? { poe1: { tierTable: () => null, request: (input, active) => buildQuery(input, active) } }
    : {}),
});

/** The recorded market as a trade client: the n-th search answers the script's n-th entry, a fetch the listings. */
export const marketClient = (c: Recorded, sent: string[]): Trade2Client => {
  const pool = new Map(
    Object.values(c.input.listings).map((old): readonly [ListingId, Trade2Listing] => [
      idOf(old.id),
      {
        id: idOf(old.id),
        listing: {
          indexed: new Date(NOW_MS).toISOString(),
          price: { type: '~price', ...old.listing.price },
          account: { name: old.listing.account.name },
        },
        item: {},
      },
    ]),
  );
  return {
    ...countingTrade2().client,
    search: async ({ body }) => {
      sent.push(body);
      const entry = c.input.market.script[sent.length - 1];
      return Promise.resolve({
        ok: true,
        value: {
          answer: {
            id: QueryIdSchema.parse(`q${String(sent.length)}`),
            result: (entry?.ids ?? []).map((id) => idOf(id)),
            total: entry?.total ?? 0,
          },
          body,
          archived: null,
          recordId: null,
        },
        archived: null,
      });
    },
    fetch: async ({ ids }) => {
      const asked = ids.map((id) => ListingIdSchema.parse(id));
      // An id with no listing came back bare: the recorded oracle page, where every listing abstains.
      const listings = asked.map((id) => pool.get(id) ?? { id, listing: {}, item: {} });
      return Promise.resolve({
        ok: true,
        value: {
          listings,
          missing: [],
          unasked: [],
          complete: true,
          error: null,
          warnings: [],
          archived: listings.map((_, index) => ({ ref: null, index })),
        },
        archived: null,
      });
    },
  };
};
