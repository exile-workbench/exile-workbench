// @layer module. The market's port over played doors: what each door is asked, how a refusal
// reads, what a call paid when its caller left, the item names and the copies no corpus item shows. Nothing is sent.
import {
  AgentSearchAnswerSchema,
  LeagueIdSchema,
  ListingIdSchema,
  MoneySchema,
  type Spend,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import type { ItemCopyAsk, PriceAsk } from '@exile-workbench/pob';
import type { AgentDoorOutcome } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import type { BaseContext, ModuleRow } from '../../define-module.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { marketPortOf, type MarketDoors } from './market-port.ts';

type Refused = Extract<AgentDoorOutcome<unknown>, { readonly ok: false }>;
type Asked = {
  readonly door: keyof MarketDoors;
  readonly request: unknown;
  readonly signal: AbortSignal;
};

const CALLER = { purpose: 'pob upgrades Ring 1', build: 'b1', game: 'poe2' } as const;
const SEARCH = { ...CALLER, query: { query: {} }, offset: 10, maxAgeMinutes: 15 } as const;
const NINJA = { ...CALLER, items: [{ key: 'a', kind: 'unique', name: 'Headhunter' }] } as const;
const FILTERS = {
  ...CALLER,
  rarity: 'rare',
  mods: { explicit: [['+40 to maximum Life']] },
} as const;
const OWN = ListingIdSchema.parse('a'.repeat(64));
const LIMITS = { maxAgeMinutes: 60, maxSearches: 5 } as const;
const TEXT = {
  ...CALLER,
  ...LIMITS,
  form: { kind: 'text', itemText: 'a copy' },
} as const satisfies PriceAsk;
const PAID = { searches: 1, fetches: 0 } as const satisfies Spend;
const FREE = { searches: 0, fetches: 0 } as const satisfies Spend;

const never = (): AbortSignal => new AbortController().signal;

/** Every door answers `play`'s outcome of its name; what it was asked is kept. */
const playedDoors = (play: () => Refused | Promise<Refused>) => {
  const asked: Asked[] = [];
  const door =
    (name: keyof MarketDoors) =>
    async (request: unknown, signal: AbortSignal): Promise<Refused> => {
      asked.push({ door: name, request, signal });
      return play();
    };
  const doors: MarketDoors = {
    search: door('search'),
    price: door('price'),
    rates: door('rates'),
    ninja: door('ninja'),
    itemFilters: door('itemFilters'),
  };
  return { doors, asked };
};

type Options = {
  readonly league?: string | null;
  readonly trade?: ModuleRow['state'];
  readonly gameDataOf?: BaseContext['gameDataOf'];
  readonly ownAccounts?: readonly string[];
};

const portOf = (
  doors: MarketDoors | null,
  { league = 'Standard', trade = 'ready', ...o }: Options = {},
) => {
  const ctx = testModuleContext('pob');
  const view = ctx.daemon.view();
  const modules = [{ name: 'trade', state: trade, error: null }] as const;
  return marketPortOf({
    ...ctx,
    ...(o.gameDataOf === undefined ? {} : { gameDataOf: o.gameDataOf }),
    ownAccounts: () => o.ownAccounts ?? [],
    leagueOf: () => (league === null ? null : LeagueIdSchema.parse(league)),
    daemon: { ...ctx.daemon, view: () => ({ ...view, modules }) },
    peers: doors === null ? {} : { agentDoors: doors },
  });
};

const stopped = { ok: false, failure: { kind: 'stopping' } } as const satisfies Refused;

/** The five functions that ask a door, each with its ask. */
const calls = () =>
  [
    ['search', async (port, signal) => port.search(SEARCH, signal)],
    ['price', async (port, signal) => port.price(TEXT, signal)],
    ['rates', async (port, signal) => port.rates(CALLER, signal)],
    ['ninja', async (port, signal) => port.ninja(NINJA, signal)],
    ['itemFilters', async (port, signal) => port.itemFilters(FILTERS, signal)],
  ] as const satisfies readonly (readonly [
    keyof MarketDoors,
    (port: ReturnType<typeof portOf>, signal: AbortSignal) => Promise<unknown>,
  ])[];

describe('the port in the daemon', () => {
  it('asks each door with the purpose, the build and the game, and the rates door with the game alone', async () => {
    const { doors, asked } = playedDoors(() => stopped);
    const port = portOf(doors);
    for (const [, call] of calls()) {
      await call(port, never());
    }
    expect(asked.map(({ door, request }) => [door, request])).toEqual([
      ['search', SEARCH],
      ['price', { ...CALLER, ...LIMITS, form: { kind: 'itemText', itemText: 'a copy' } }],
      ['rates', { game: 'poe2' }],
      ['ninja', NINJA],
      ['itemFilters', FILTERS],
    ]);
  });

  it('prices a fetched listing of both games as its row, its own id left out', async () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const { doors, asked } = playedDoors(() => stopped);
      const item = { name: 'Rune Loop' };
      const asking = MoneySchema.parse({ amount: 3, currency: 'divine' });
      const form = { kind: 'listing', listingId: OWN, item, asked: asking } as const;
      await portOf(doors).price({ ...TEXT, game, form }, never());
      expect(asked[0]?.request).toEqual({
        ...CALLER,
        ...LIMITS,
        game,
        form: { kind: 'json', item: { shape: 'trade2', listing: { id: OWN, listing: {}, item } } },
        excludeListingIds: [OWN],
      });
    }
  });

  it('leaves the listings of the user out where the ask says so, and tells the door nothing of it', async () => {
    const listing = (id: string, seller: string | null) => ({
      ...{ id: id.repeat(64), price: { amount: 1, currency: 'chaos' }, divine: null, age: null },
      ...{ seller, online: true, item: {} },
    });
    const answer = AgentSearchAnswerSchema.parse({
      ...{ ok: true, league: 'Standard', queryId: 'q1', total: 40, offset: 0, idsAvailable: 40 },
      ...{ cached: false, ageMinutes: 0, spend: PAID, partial: false },
      listings: [listing('a', 'Mine#1'), listing('b', 'Other#2'), listing('c', null)],
    });
    const asked: unknown[] = [];
    const doors: MarketDoors = {
      ...playedDoors(() => stopped).doors,
      search: async (request) => {
        asked.push(request);
        return Promise.resolve({ ok: true, answer });
      },
    };
    const port = portOf(doors, { ownAccounts: ['', 'Mine#1'] });

    const without = await port.search({ ...SEARCH, leaveOutOwn: true }, never());

    expect(without).toEqual({
      ...answer,
      ...{ total: 39, idsAvailable: 39, listings: answer.listings.slice(1) },
    });
    expect(asked).toEqual([SEARCH]);
    expect(await port.search(SEARCH, never())).toEqual(answer);
  });

  it('with no agent module each door is a part that is off, by its name, and a copy is still written', async () => {
    const port = portOf(null);
    for (const [door, call] of calls()) {
      expect([door, await call(port, never())]).toEqual([
        door,
        {
          ok: false,
          kind: 'part-off',
          text: "the daemon's part agent is off",
          retryAfterS: null,
          spend: FREE,
        },
      ]);
    }
    expect(await port.itemCopy(copyAsk(), never())).toMatchObject({ ok: true });
  });

  type Row = {
    readonly what: string;
    readonly failure: Refused['failure'];
    readonly options: Options;
    readonly said: object;
  };
  it.each<Row>([
    {
      what: 'a part that is off',
      failure: { kind: 'not-served', path: '/v1/agent/trade/search', peer: 'trade' },
      options: {},
      said: { kind: 'part-off', text: "the daemon's part trade is off", retryAfterS: null },
    },
    {
      what: 'a trade part that is off, as the price door says it',
      failure: { kind: 'no-session' },
      options: { trade: 'off' },
      said: { kind: 'part-off', text: "the daemon's part trade is off", retryAfterS: null },
    },
    {
      what: 'the bank, its wait in whole seconds',
      failure: { kind: 'bank-refused', retryAfterMs: 4200, detail: 'wait-bound' },
      options: {},
      said: { kind: 'bank', text: 'the bank says wait 5 seconds', retryAfterS: 5 },
    },
    {
      what: 'a connection that was not ready',
      failure: { kind: 'one-sender' },
      options: {},
      said: {
        kind: 'other',
        text: 'the connection to the trade site is not ready: nothing was sent',
      },
    },
    {
      what: 'GGG and its wait',
      failure: { kind: 'ggg-429', retryAfterSec: 60 },
      options: {},
      said: {
        kind: 'ggg',
        text: 'GGG refused: too many requests, wait 60 seconds',
        retryAfterS: 60,
      },
    },
    {
      what: 'a session that is not there',
      failure: { kind: 'no-session' },
      options: {},
      said: { kind: 'ggg', text: 'GGG refused: there is no trade session, log in again' },
    },
    {
      what: 'a session GGG refused',
      failure: { kind: 'session-refused', status: 401 },
      options: {},
      said: { kind: 'ggg', text: 'GGG refused the trade session (401): log in again' },
    },
    {
      what: 'a query GGG refused',
      failure: { kind: 'trade-error', message: 'Invalid query' },
      options: {},
      said: { kind: 'ggg', text: 'GGG refused: Invalid query', retryAfterS: null },
    },
    {
      what: 'no league',
      failure: { kind: 'no-league', game: 'poe2' },
      options: { league: null },
      said: { kind: 'no-league', text: 'no league is set', retryAfterS: null },
    },
    {
      what: "no league, as PoE2's price door says it",
      failure: {
        kind: 'unavailable',
        text: '/v1/agent/price/item game poe2: no poe2 league configured',
      },
      options: { league: null },
      said: { kind: 'no-league', text: 'no league is set', retryAfterS: null },
    },
    {
      what: "a closed store, as PoE2's price door says it",
      failure: { kind: 'unavailable', text: 'the poe2 archive is unavailable: disk gone' },
      options: {},
      said: {
        kind: 'other',
        text: 'the poe2 archive is unavailable: disk gone',
        retryAfterS: null,
      },
    },
  ])('says $what, with what the call paid', async ({ failure, options, said }) => {
    const { doors } = playedDoors(() => ({ ok: false, failure, spend: PAID }));
    expect(await portOf(doors, options).price(TEXT, never())).toMatchObject({
      ok: false,
      ...said,
      spend: PAID,
    });
  });

  it('a call whose caller left answers what it paid when the door knows it, else it rejects with the reason', async () => {
    const reason = new Error('the caller left');
    const leaving = async (outcome: Refused) => {
      const caller = new AbortController();
      const { doors } = playedDoors(() => {
        caller.abort(reason);
        return outcome;
      });
      return portOf(doors).price(TEXT, caller.signal);
    };
    expect(await leaving({ ...stopped, spend: PAID })).toMatchObject({ ok: false, spend: PAID });
    await expect(leaving(stopped)).rejects.toBe(reason);
  });

  it('asks no door for a caller who left before', async () => {
    const reason = new Error('the caller left');
    const { doors, asked } = playedDoors(() => stopped);
    for (const [, call] of calls()) {
      await expect(call(portOf(doors), AbortSignal.abort(reason))).rejects.toBe(reason);
    }
    expect(asked).toEqual([]);
  });

  it('rejects with the defect of a door, never with a refusal', async () => {
    const defect = new Error('a bug');
    const { doors } = playedDoors(async () => Promise.reject(defect));
    await expect(portOf(doors).search(SEARCH, never())).rejects.toBe(defect);
  });

  it("gives the game's item names, and names the part when its item tables did not load", async () => {
    const names = [
      { name: 'Mjölner', refName: 'Mjölner', kind: 'unique', tradeTag: null, bases: ['Gavel'] },
    ] as const;
    const unused = (): never => {
      throw new Error('not used');
    };
    const data: GameData = {
      buildInput: unused,
      buildListingInput: unused,
      tradeTagToRefName: unused,
      tierTable: unused,
      pseudoTables: unused,
      itemNames: () => names,
    };
    const port = portOf(null, {
      gameDataOf: (game) =>
        game === 'poe1' ? { ok: true, value: data } : { ok: false, error: 'no bundle' },
    });
    expect(await port.names({ game: 'poe1' }, never())).toEqual({ ok: true, names });
    expect(await port.names({ game: 'poe2' }, never())).toMatchObject({
      ok: false,
      kind: 'part-off',
      text: "the daemon's part game-data is off",
    });
  });
});

type Item = ItemCopyAsk['item'];

const itemOf = (part: Partial<Item>): Item => ({
  slot: 'Ring 1',
  use: 'on',
  useCause: null,
  id: 'i000000000000',
  text: '',
  name: 'Corpus Loop',
  base: 'Ruby Ring',
  rarity: 'RARE',
  type: 'Ring',
  subType: null,
  tags: [],
  lines: [{ text: '+40 to maximum Life', section: 'explicit', understood: true, marks: [] }],
  itemLevel: 80,
  quality: null,
  sockets: [],
  jewelSockets: 0,
  states: [],
  influences: [],
  requires: { level: 0, str: 0, dex: 0, int: 0 },
  weapon: null,
  ...part,
});

const copyAsk = (part: Partial<Item> = {}, over: Partial<ItemCopyAsk> = {}): ItemCopyAsk => {
  const item = itemOf(part);
  return { game: 'poe2', item, name: item.name, base: item.base, leaveOut: [], ...over };
};

describe('an item copy', () => {
  it('of a PoE1 sword has its class, links, influences and damage, and not the eldritch influence', async () => {
    const copy = await portOf(null).itemCopy(
      copyAsk(
        {
          ...{ type: 'One Handed Sword', subType: 'Thrusting', quality: 20 },
          sockets: [
            { colour: 'B', group: 0 },
            { colour: 'G', group: 0 },
            { colour: 'W', group: 1 },
          ],
          influences: ['Elder', 'Searing Exarch'],
          states: ['synthesised'],
          weapon: {
            ...{ physicalDps: 6.5 * 1.5, elementalDps: 0, chaosDps: 4, totalDps: 13.75 },
            ...{ attacksPerSecond: 1.5, critChance: 5.5 },
          },
        },
        { game: 'poe1', name: 'Corpus Edge', base: 'Jewelled Foil' },
      ),
      never(),
    );
    expect(copy.ok ? copy.text.split('\n--------\n') : copy).toEqual([
      'Item Class: Thrusting One Hand Swords\nRarity: Rare\nCorpus Edge\nSynthesised Jewelled Foil',
      'Quality: +20% (augmented)\nPhysical Damage: 6-7\nCritical Strike Chance: 5.50%\nAttacks per Second: 1.50',
      'Sockets: B-G W ',
      'Item Level: 80',
      '{ Prefix Modifier }\n+40 to maximum Life',
      'Elder Item',
      'Synthesised Item',
    ]);
  });

  it('leaves a line out only when it is told to, and never in silence', async () => {
    const buff = { text: '+25% to Fire Resistance', section: 'buff', understood: true, marks: [] };
    const charm = { ...{ type: 'Charm', rarity: 'MAGIC', name: '' }, lines: [buff] } as const;
    const port = portOf(null);
    expect(await port.itemCopy(copyAsk(charm), never())).toMatchObject({
      ok: false,
      kind: 'other',
      text: 'no item copy: a copy has no place for the buff line "+25% to Fire Resistance"',
      spend: FREE,
    });
    const without = await port.itemCopy(copyAsk(charm, { leaveOut: [buff.text] }), never());
    expect(without).toEqual({
      ok: true,
      text: 'Item Class: Charms\nRarity: Magic\nRuby Ring\n--------\nItem Level: 80',
    });
  });

  it('of a ring says nothing of a quality whose modifiers PoB does not name', async () => {
    const copy = await portOf(null).itemCopy(copyAsk({ quality: 20 }), never());
    expect(copy.ok ? copy.text : copy).not.toContain('Quality');
  });

  it('of a rarity PoB alone has is refused by its word', async () => {
    const copy = await portOf(null).itemCopy(copyAsk({ rarity: 'CURRENCY' }), never());
    expect(copy).toMatchObject({
      ok: false,
      text: 'no item copy: no copy has PoB\'s rarity "CURRENCY"',
    });
  });
});
