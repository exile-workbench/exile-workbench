// @layer module. S42 R1, R3, R4, AC12, AC22, AC23, AC26: the market's commands through the pob module and the daemon's own port, over played doors with the recorded answers behind them. Nothing is sent.
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import {
  LeagueIdSchema,
  ListingIdSchema,
  MoneySchema,
  QueryIdSchema,
} from '@exile-workbench/contracts';
import type { MarketPort, MarketRefusal } from '@exile-workbench/pob';
import { bench, twoSetsWorld } from '@exile-workbench/pob/testing';
import type { AgentFailure } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ModuleRow } from '../../define-module.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { marketPortOf, type MarketDoors } from './market-port.ts';
import { pobRigs } from './pob.testkit.ts';

const CALLER = { purpose: 'none was said', build: 'none was said', game: 'poe2' } as const;
const NO_SESSION = { kind: 'no-session' } as const;

type Door = keyof MarketDoors;
type Asked = { readonly door: Door; readonly request: object };
type Failures = Partial<Readonly<Record<Door, AgentFailure>>>;

/** The doors of the agent module: what `recorded` answers, or the failure a test names. */
const doorsOver = (recorded: MarketPort, failures: Failures) => {
  const asked: Asked[] = [];
  const answered = async <Answer extends { readonly ok: true }>(
    { door, request }: Asked,
    answer: Promise<Answer | MarketRefusal>,
  ) => {
    asked.push({ door, request });
    const said = await answer;
    const failure = failures[door];
    if (failure !== undefined) {
      return { ok: false, failure } as const;
    }
    if (!said.ok) {
      throw new Error(`the recorded answer of ${door} is a refusal`);
    }
    return { ok: true, answer: said } as const;
  };
  const doors: MarketDoors = {
    search: async (request, signal) =>
      answered(
        { door: 'search', request },
        recorded.search({ ...CALLER, maxAgeMinutes: 15, ...request }, signal),
      ),
    price: async (request, signal) => {
      const form = { kind: 'text', itemText: 'a copy' } as const;
      const ask = { ...CALLER, form, maxAgeMinutes: 60, maxSearches: 5 } as const;
      return answered({ door: 'price', request }, recorded.price(ask, signal));
    },
    rates: async (request, signal) =>
      answered({ door: 'rates', request }, recorded.rates(CALLER, signal)),
    ninja: async (request, signal) =>
      answered({ door: 'ninja', request }, recorded.ninja({ ...CALLER, ...request }, signal)),
    itemFilters: async (request, signal) =>
      answered(
        { door: 'itemFilters', request },
        recorded.itemFilters({ ...CALLER, ...request }, signal),
      ),
  };
  return { doors, asked };
};

type Options = {
  readonly failures?: Failures;
  readonly league?: string | null;
  readonly trade?: ModuleRow['state'];
};

const BodySchema = z.object({
  ok: z.boolean(),
  code: z.string().optional(),
  message: z.string().optional(),
  text: z.string().default(''),
  data: z.unknown().optional(),
});

const rigs = pobRigs();
afterEach(rigs.stopAll);

/** The module with the real commands, the real port, and a held build. */
const marketRig = async ({ failures = {}, league = 'Standard', trade = 'ready' }: Options = {}) => {
  const recorded = bench().market.deps.port;
  const { doors, asked } = doorsOver(recorded, failures);
  const ctx = testModuleContext('pob');
  const view = ctx.daemon.view();
  const modules = [{ name: 'trade', state: trade, error: null }] as const;
  const port = marketPortOf({
    ...ctx,
    leagueOf: () => (league === null ? null : LeagueIdSchema.parse(league)),
    daemon: { ...ctx.daemon, view: () => ({ ...view, modules }) },
    peers: { agentDoors: doors },
  });
  // The item names come from the game's tables, which no module test loads.
  const world = { ...twoSetsWorld(), named: () => ({ rows: [], note: null }) };
  const t = bench({ world, port: { ...port, names: recorded.names } });
  const rig = await rigs.start({ real: t.pob });
  const run = async (command: string, args: object) =>
    BodySchema.parse((await rig.run(command, args)).body);
  const id = await t.load();
  return { t, run, asked, id };
};

describe('a part that is off', () => {
  it('is named: trade, the session or the league', async () => {
    const told = async (o: Options): Promise<string> => {
      const { run, id } = await marketRig(o);
      const { code, message } = await run('upgrades', { build_id: id, slot: 'Ring 1' });
      return `${String(code)}: ${String(message)}`;
    };

    expect(await told({ failures: { search: NO_SESSION }, trade: 'off' })).toBe(
      "market-refused: Nothing was searched: the daemon's part trade is off.",
    );
    expect(await told({ failures: { search: NO_SESSION } })).toBe(
      'market-refused: Nothing was searched: GGG refused: there is no trade session, log in again.',
    );
    expect(
      await told({ failures: { search: { kind: 'no-league', game: 'poe2' } }, league: null }),
    ).toBe('market-refused: Nothing was searched: no league is set.');
  });
});

describe('the commands on recorded answers', () => {
  it('open no socket', async () => {
    let opened = 0;
    const count = (): void => {
      opened += 1;
    };
    subscribe('net.client.socket', count);
    const { run, asked, id } = await marketRig();

    const upgrades = await run('upgrades', { build_id: id, slot: 'Ring 1' });
    const handle = /handle (L[0-9a-f]{10})/u.exec(upgrades.text)?.[1];
    const answers = [
      upgrades,
      await run('listing', { item_id: handle }),
      await run('price', { item_id: handle }),
      await run('price', { build_id: id, all: true }),
    ];

    expect(answers.map(({ ok, message }) => message ?? ok)).toEqual([true, true, true, true]);
    expect(new Set(asked.map(({ door }) => door))).toEqual(
      new Set(['rates', 'search', 'ninja', 'price']),
    );
    unsubscribe('net.client.socket', count);
    expect(opened).toBe(0);
  });
});

describe('a door call', () => {
  it('holds a purpose and the build id and no label', async () => {
    const { run, asked, id } = await marketRig();
    await run('upgrades', { build_id: id, slot: 'Ring 1' });
    await run('price', { build_id: id, all: true });

    const { data } = await run('builds', {});
    const { builds } = z
      .object({ builds: z.array(z.object({ label: z.string().min(1) })) })
      .parse(data);
    // The rates door reads a stored table and takes the game alone.
    const calls = asked.filter(({ door }) => door !== 'rates');
    expect(new Set(calls.map(({ door }) => door))).toEqual(new Set(['search', 'ninja']));
    const said = calls.map(({ request }) => ({ purpose: '', build: '', ...request }));
    expect(new Set(said.map(({ purpose }) => purpose))).toEqual(
      new Set(['pob upgrades Ring 1', 'pob price all']),
    );
    expect(new Set(said.map(({ build }) => build))).toEqual(new Set([id]));
    expect(builds).toHaveLength(1);
    expect(JSON.stringify(asked)).not.toContain(builds[0]?.label);
  });
});

describe('trade and price off', () => {
  it('leave stats, change, listing and prices by name', async () => {
    const gone = { kind: 'not-served', path: '/v1/agent/price-item', peer: 'price' } as const;
    const { t, run, id } = await marketRig({
      failures: { search: NO_SESSION, price: gone },
      trade: 'off',
    });
    const stored = await t.market.deps.listings.put({
      ...{ game: 'poe2', league: LeagueIdSchema.parse('Standard'), listedAt: null },
      ...{ listingId: ListingIdSchema.parse('a'.repeat(64)), queryId: QueryIdSchema.parse('q1') },
      ...{
        item: { name: 'Rune Loop' },
        price: MoneySchema.parse({ amount: 3, currency: 'divine' }),
      },
      seenAtMs: t.market.deps.nowMs(),
    });

    const shocked = { kind: 'config', option: 'conditionEnemyShocked', value: true };
    const served = [
      await run('stats', { build_id: id }),
      await run('change', { build_id: id, changes: [shocked] }),
      await run('listing', { item_id: stored.ok ? stored.value : 'not stored' }),
      await run('price', { build_id: id, all: true }),
    ];
    expect(served.map(({ ok, message }) => message ?? ok)).toEqual([true, true, true, true]);
    expect(served[3]?.text).toMatch(/^Price of the build, [^]*poe\.ninja/u);
    expect(await run('price', { text: 'an item', game: 'poe2' })).toMatchObject({
      code: 'market-refused',
      message: "The item was not priced: the daemon's part price is off.",
    });
  });
});
