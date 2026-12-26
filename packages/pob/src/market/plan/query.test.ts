// @layer module. S42 R7, R9 to R12, AC4, AC32, AC33, AC39: the query of a plan, and every id and filter of it against what this repo holds of the trade site: PoB's dump of its lines (TradeSiteStats.lua), the filter names of APT (PoE1) and EE2 (PoE2), and the level filter PoB 1 sends.
import { bundleReader } from '@exile-workbench/config/testing';
import { AgentSearchRequestSchema, DivineSchema } from '@exile-workbench/contracts';
import type { AgentItemFiltersAnswer, AgentItemStat, Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type {
  Cap,
  FilterGroup,
  Need,
  SlotPlan,
  SlotRow,
  TradeQuery,
  WeightedLine,
} from '../types.ts';
import { complexityOf } from './complexity.ts';
import {
  knownWeights,
  mustOf,
  queryOf,
  refusalOf,
  uniqueQueryOf,
  withFloor,
  withoutCap,
  withoutNeeds,
  wornSum,
} from './query.ts';
import { slotsPoe1 } from './slots-poe1.ts';
import { slotsPoe2 } from './slots-poe2.ts';

const readVendor = (path: string): string =>
  Buffer.from(bundleReader(new URL('../../../../../vendor/', import.meta.url))(path))
    .toString('utf8')
    .replaceAll('\r', '');
const POB = { poe1: 'pob1', poe2: 'pob2' } as const;

const siteStats = (game: Game): ReadonlySet<string> =>
  new Set(
    Array.from(
      readVendor(`${POB[game]}/src/Data/TradeSiteStats.lua`).matchAll(/\["id"\] = "([^"]+)"/g),
      ([, id]) => id ?? '',
    ),
  );

/** 'block.filter' for every filter the vendored pricer of the game types, and for the ones PoB 1 sends. */
const siteFilters = (game: Game): ReadonlySet<string> => {
  const pricer = game === 'poe1' ? 'apt' : 'ee2';
  const typed = readVendor(`${pricer}/renderer/src/web/price-check/trade/pathofexile-trade.ts`);
  const sent = readVendor(`${POB[game]}/src/Classes/TradeQueryGenerator.lua`);
  return new Set([
    ...Array.from(
      typed.matchAll(/^ {6}(\w+_filters)\?: \{\n {8}filters: \{\n([\s\S]*?)^ {8}\}/gm),
      ([, block, body]) =>
        Array.from(
          (body ?? '').matchAll(/^ {10}(\w+)\?:/gm),
          ([, name]) => `${block ?? ''}.${name ?? ''}`,
        ),
    ).flat(),
    ...Array.from(
      sent.matchAll(
        /filters\.(\w+_filters) = \{\n(?:\s*disabled = false,\n)?\s*filters = \{\n\s*(\w+) =/g,
      ),
      ([, block, name]) => `${block ?? ''}.${name ?? ''}`,
    ),
  ]);
};

/** Every line QueryMods.lua lists under a key, at the middle of its range, each with a gain of its own. */
const linesOf = (queryMods: string, key: string): readonly WeightedLine[] => {
  const lines = new Map<string, WeightedLine>();
  for (const entry of queryMods.split('\n\t\t["').slice(1)) {
    const range = new RegExp(
      `\\n\\t\\t\\t\\["${key}"\\] = \\{\\n\\t*\\["max"\\] = (-?[\\d.]+),\\n\\t*\\["min"\\] = (-?[\\d.]+)`,
    ).exec(entry);
    const id = /\["id"\] = "([^"]+)"/.exec(entry)?.[1];
    if (range !== null && id !== undefined) {
      const middle = Math.ceil((Number(range[1]) + Number(range[2])) / 2);
      const value = middle === 0 ? 1 : middle;
      const gain = 1 + lines.size;
      const weight = Number((gain / value).toPrecision(3));
      lines.set(id, { id, text: id, value, gain, understood: true, weight });
    }
  }
  return [...lines.values()];
};

const rowOf = (game: Game, slot: string, category: string): SlotRow => {
  return { game, slot, types: ['a type'], category, queryModsKey: 'a key' };
};
const line = (id: string, gain: number, weight = gain): WeightedLine => {
  return { id, text: id, value: gain / weight, gain, understood: true, weight };
};
const LIFE = 'explicit.stat_3299347043';
const capOf = (amount: number): Cap => ({
  divine: DivineSchema.parse(5),
  site: { amount, currency: 'exalted' },
});

const planOf = (game: Game, more: Partial<SlotPlan> = {}): SlotPlan => ({
  row: rowOf(game, 'Ring 1', 'accessory.ring'),
  weights: { complete: true, base: 'Iron Ring', lines: [line(LIFE, 10)], unweighed: [], ids: [] },
  floor: null,
  needs: [],
  must: [],
  limits: { kind: 'later' },
  cap: null,
  ...more,
});
const weighed = (lines: readonly WeightedLine[]) => ({
  weights: { complete: true, base: 'Iron Ring', lines, unweighed: [], ids: [] } as const,
});
const firstGroup = (query: TradeQuery) => {
  const first = 'stats' in query.query ? query.query.stats[0] : undefined;
  return first?.type === 'weight' ? first : null;
};
const restGroups = (query: TradeQuery): readonly FilterGroup[] =>
  'stats' in query.query
    ? query.query.stats.slice(1).filter((group) => group.type !== 'weight')
    : [];
const sentBy = (plan: SlotPlan) =>
  (firstGroup(queryOf(plan, 'best-sum'))?.filters ?? []).map(({ id, value }) => [id, value.weight]);

/** The fullest query of every row of the slot table, and the one its repairs leave. */
const everyQuery = (game: Game): readonly TradeQuery[] => {
  const queryMods = readVendor(`${POB[game]}/src/Data/QueryMods.lua`);
  const { rows } = game === 'poe1' ? slotsPoe1() : slotsPoe2();
  const needs: readonly Need[] = [
    ...(['fire', 'cold', 'lightning', 'chaos'] as const).map(
      (element) => ({ kind: 'resistance', element, min: 10 }) as const,
    ),
    { kind: 'weapon-dps', min: 400 },
    ...(game === 'poe1' ? [{ kind: 'links', min: 6 } as const] : []),
  ];
  const limits =
    game === 'poe1'
      ? ({ kind: 'level', level: 90 } as const)
      : ({ kind: 'level-and-attributes', level: 90, str: 50, dex: 50, int: 50 } as const);
  return Object.entries(rows).flatMap(([name, { category, queryModsKey }]) => {
    const full = planOf(game, {
      row: rowOf(game, name, category),
      ...weighed(linesOf(queryMods, queryModsKey)),
      must: [{ text: 'life', filters: [{ id: LIFE, value: { min: 60 } }] }],
      floor: 3,
      needs,
      limits,
      cap: capOf(900),
    });
    return [queryOf(full, 'best-sum'), queryOf(withoutCap(withoutNeeds(full)), 'best-sum')];
  });
};

describe('the query', () => {
  // The site of PoE2 takes `str: { max }` as "needs Strength, at most so much": a ring that needs none is not found (17.12.2026, Snakepit: 2,744 with the level alone, 0 with an attribute).
  it("asks for instant buyout within the character's level alone, and without it when later", () => {
    const limits = { kind: 'level-and-attributes', level: 78, str: 40, dex: 112, int: 0 } as const;
    const now = queryOf(planOf('poe2', { limits, cap: capOf(1320), floor: 12.5 }), 'best-sum');
    const later = queryOf(planOf('poe2'), 'cheapest');

    expect(now).toEqual({
      query: {
        status: { option: 'securable' },
        filters: {
          type_filters: {
            filters: { category: { option: 'accessory.ring' }, rarity: { option: 'nonunique' } },
          },
          misc_filters: { filters: { mirrored: { option: 'false' } } },
          req_filters: { filters: { lvl: { max: 78 } } },
          trade_filters: { filters: { price: { max: 1320 } } },
        },
        stats: [
          { type: 'weight', value: { min: 12.5 }, filters: [{ id: LIFE, value: { weight: 10 } }] },
        ],
      },
      sort: { 'statgroup.0': 'desc' },
    });
    expect(later.query.status).toEqual({ option: 'securable' });
    expect(later.sort).toEqual({ price: 'asc' });
    expect(Object.keys(later.query.filters)).toEqual(['type_filters', 'misc_filters']);
    expect(firstGroup(later)).not.toHaveProperty('value');
  });

  it('asks for the level alone in PoE1, a level 1 character included', () => {
    const query = queryOf(planOf('poe1', { limits: { kind: 'level', level: 1 } }), 'best-sum');

    expect(query.query.filters.req_filters).toEqual({ filters: { lvl: { max: 1 } } });
  });

  it('stays at 200 or less and weighs by id and weight only', () => {
    const queries = [...everyQuery('poe1'), ...everyQuery('poe2')];
    const groups = queries.map((query) => firstGroup(query)?.filters ?? []);

    expect(queries.length).toBeGreaterThan(100);
    expect(queries.filter((query) => complexityOf(query) > 200)).toEqual([]);
    // Each id once, or the archive cannot compare two queries (`packages/trade/src/agent/search/near.ts`).
    expect(
      groups.filter((g) => g.length === 0 || new Set(g.map(({ id }) => id)).size < g.length),
    ).toEqual([]);
    expect(new Set(groups.flat().map((f) => Object.keys(f).join()))).toEqual(new Set(['id,value']));
    expect(new Set(groups.flat().map(({ value }) => Object.keys(value).join()))).toEqual(
      new Set(['weight']),
    );
  });

  it.each([{ game: 'poe1' }, { game: 'poe2' }] as const)(
    'holds only lines and filters the site lists and the door takes, every slot of $game',
    ({ game }) => {
      const queries = everyQuery(game);
      const lines = siteStats(game);
      const filters = siteFilters(game);
      const ids = queries.flatMap((query) => [
        ...(firstGroup(query)?.filters ?? []).map(({ id }) => id),
        ...restGroups(query).flatMap((group) => group.filters.map(({ id }) => id)),
      ]);
      const used = queries.flatMap(({ query }) =>
        Object.entries(query.filters).flatMap(([block, body]) =>
          Object.keys(body.filters).map((filter) => `${block}.${filter}`),
        ),
      );

      expect(ids.filter((id) => !lines.has(id))).toEqual([]);
      expect([...new Set(used)].filter((filter) => !filters.has(filter))).toEqual([]);
      expect(filters.has('equipment_filters.dps')).toBe(game === 'poe2');
      expect(
        queries.map(
          (query) =>
            AgentSearchRequestSchema.safeParse({ query, purpose: 'pob upgrades', game }).success,
        ),
      ).not.toContain(false);
    },
  );

  it('takes the last line that makes exactly 200 and not the one that makes 201', () => {
    const lines = Array.from({ length: 60 }, (_, i) => line(`explicit.stat_${String(i)}`, 100 - i));
    const at200 = queryOf(planOf('poe2', { ...weighed(lines), cap: capOf(1) }), 'best-sum');
    const before201 = queryOf(planOf('poe2', weighed(lines)), 'best-sum');

    expect([complexityOf(at200), firstGroup(at200)?.filters.length]).toEqual([200, 34]);
    expect([complexityOf(before201), firstGroup(before201)?.filters.length]).toEqual([197, 34]);
    expect(firstGroup(at200)?.filters.at(-1)?.id).toBe('explicit.stat_33');
  });

  it('sends the biggest gains first, a negative weight as it is, and no line without a gain', () => {
    const lines = [
      line('explicit.stat_3', 5),
      line('explicit.stat_1', 5),
      line('explicit.stat_4', 0, 1),
      line('explicit.stat_5', -3, 1),
      // Lower is better: -20 on the line gains 8.
      line('explicit.stat_2', 8, -0.4),
      line('explicit.stat_6', 2, 0),
    ];

    expect(sentBy(planOf('poe2', weighed(lines)))).toEqual([
      ['explicit.stat_2', -0.4],
      ['explicit.stat_1', 5],
      ['explicit.stat_3', 5],
    ]);
  });

  it('looks a unique up by name and base within the same limits', () => {
    const limits = { kind: 'level', level: 60 } as const;

    expect(uniqueQueryOf({ limits, cap: capOf(50) }, { name: 'Mjölner', base: 'Gavel' })).toEqual({
      query: {
        status: { option: 'securable' },
        filters: {
          type_filters: { filters: { rarity: { option: 'unique' } } },
          misc_filters: { filters: { mirrored: { option: 'false' } } },
          req_filters: { filters: { lvl: { max: 60 } } },
          trade_filters: { filters: { price: { max: 50 } } },
        },
        name: 'Mjölner',
        type: 'Gavel',
      },
      sort: { price: 'asc' },
    });
  });
});

describe('a PoE1 slot', () => {
  const FIRE = 'explicit.stat_3372524247';
  const FIRE_IMPLICIT = 'implicit.stat_3372524247';
  const FIRE_AND_COLD = 'explicit.stat_2915988346';
  const ALL_ATTRIBUTES = 'implicit.stat_1379411836';

  it('uses its own category, totals, links and weapon filters', () => {
    const plan = {
      ...weighed([line(LIFE, 9), line(FIRE, 4), line(FIRE_IMPLICIT, 3, 6)]),
      needs: [
        { kind: 'resistance', element: 'cold', min: 18 },
        { kind: 'weapon-dps', min: 410 },
      ],
    } as const;
    const needs = [...plan.needs, { kind: 'links', min: 6 }] as const;
    const row = rowOf('poe1', 'Weapon 1', 'weapon.runedagger');
    const poe1 = queryOf(planOf('poe1', { ...plan, needs, row }), 'best-sum');
    const poe2 = queryOf(planOf('poe2', plan), 'best-sum');

    expect(poe1.query.filters).toMatchObject({
      type_filters: { filters: { category: { option: 'weapon.runedagger' } } },
      weapon_filters: { filters: { dps: { min: 410 } } },
      socket_filters: { filters: { links: { min: 6 } } },
    });
    expect(poe1.query.filters).not.toHaveProperty('equipment_filters');
    expect(firstGroup(poe1)?.filters).toEqual([
      { id: LIFE, value: { weight: 9 } },
      { id: 'pseudo.pseudo_total_fire_resistance', value: { weight: 6 } },
    ]);
    const cold = { id: 'pseudo.pseudo_total_cold_resistance', value: { min: 18 } };
    expect(restGroups(poe1)).toEqual([{ type: 'and', filters: [cold] }]);
    const dps = { filters: { dps: { min: 410 } } };
    expect(poe2.query.filters).toHaveProperty('equipment_filters', dps);
    expect(firstGroup(poe2)?.filters.map(({ id }) => id)).toEqual([LIFE, FIRE, FIRE_IMPLICIT]);
  });

  it('leaves a line of several totals out only where a total already weighs it', () => {
    expect(sentBy(planOf('poe1', weighed([line(FIRE, 4), line(FIRE_AND_COLD, 6)])))).toEqual([
      ['pseudo.pseudo_total_fire_resistance', 4],
    ]);
    expect(sentBy(planOf('poe1', weighed([line(ALL_ATTRIBUTES, 6), line(FIRE, 4)])))).toEqual([
      [ALL_ATTRIBUTES, 6],
      ['pseudo.pseudo_total_fire_resistance', 4],
    ]);
  });
});

describe("the worn item's own sum", () => {
  it('counts its lines by the weights that are sent, a crafted line as the explicit one', () => {
    const plan = planOf('poe2', weighed([line(LIFE, 10, 0.5), line('explicit.stat_2', 8, -0.4)]));
    const sum = wornSum(plan, [
      { ids: ['crafted.stat_3299347043'], value: 41 },
      { ids: ['explicit.stat_2'], value: -20 },
      { ids: ['rune.stat_3299347043'], value: 30 },
      { ids: ['explicit.stat_99'], value: 1000 },
    ]);

    expect(sum).toBe(28.5);
    expect(firstGroup(queryOf(withFloor(plan, sum), 'cheapest'))?.value).toEqual({ min: 28.5 });
  });

  it('counts a line once when the site lists it under two ids', () => {
    const lines = [line('explicit.stat_1', 4, 2), line('explicit.stat_2', 4, 2)];
    const plan = planOf('poe2', weighed(lines));

    expect(wornSum(plan, [{ ids: ['explicit.stat_1', 'explicit.stat_2'], value: 10 }])).toBe(20);
  });

  it('in PoE1 counts a line of two elements in both totals', () => {
    const fire = line('explicit.stat_3372524247', 4, 0.1);
    const cold = line('explicit.stat_4220027924', 4, 0.25);
    const plan = planOf('poe1', weighed([fire, cold]));

    expect(wornSum(plan, [{ ids: ['fractured.stat_2915988346'], value: 20 }])).toBe(7);
  });
});

describe('a plan with no query', () => {
  it('is named: nothing raises the score, or the must lines fill the limit', () => {
    const nothing = planOf('poe2', weighed([line(LIFE, -1, 1)]));
    const one = { text: 'a', filters: [{ id: LIFE, value: { min: 1 } }] } as const;
    const must = Array.from({ length: 34 }, () => one);

    expect(refusalOf(nothing)).toEqual({
      code: 'slot-not-searchable',
      reason:
        'no line on a blank Iron Ring raises the score, so there is nothing to sort Ring 1 by',
    });
    expect(() => queryOf(nothing, 'best-sum')).toThrow('a plan with no query');
    expect(refusalOf(planOf('poe2', { must }))?.code).toBe('bad-arguments');
    expect(refusalOf(planOf('poe2', { must: must.slice(2) }))).toBeNull();
  });
});

describe('a line the site does not list', () => {
  it('is not sent and is named', () => {
    const { weights } = planOf('poe2', weighed([line(LIFE, 2), line('explicit.stat_0', 9)]));
    const known = knownWeights(weights, siteStats('poe2'));

    expect(known.weights.lines.map(({ id }) => id)).toEqual([LIFE]);
    expect(known.notSent.map(({ text }) => text)).toEqual(['explicit.stat_0']);
  });
});

describe('a must line', () => {
  const COLD = '+37% to Cold Resistance';
  const SITE: ReadonlySet<string> = new Set([
    LIFE,
    'explicit.stat_1',
    'explicit.stat_2',
    'explicit.stat_4220027924',
    'pseudo.pseudo_total_life',
    'pseudo.pseudo_total_elemental_resistance',
  ]);
  const stat = (text: string, ...ids: readonly string[]): AgentItemStat => ({
    lines: [text],
    filters: ids.map((id) => ({ id, value: { min: 37 } })),
    kind: 'explicit',
  });
  const answer = (
    stats: readonly AgentItemStat[],
    unmapped: AgentItemFiltersAnswer['unmapped'] = [],
  ): AgentItemFiltersAnswer => ({ ok: true, game: 'poe2', stats, unmapped });

  it('with no filter refuses before any search', () => {
    const unmapped = [{ line: 'b', kind: 'explicit', reason: 'no-trade-id' }] as const;
    const door = answer([stat('a', 'explicit.stat_1')], unmapped);

    expect(mustOf(['a', 'b', 'c'], door, SITE)).toEqual({
      ok: false,
      code: 'line-not-mapped',
      lines: [
        { line: 'b', reason: 'no-trade-id' },
        { line: 'c', reason: 'not-searched' },
      ],
    });
  });

  it('goes by its own id before a total, any one of two ids will do', () => {
    const spirit = stat('spirit', 'explicit.stat_1', 'explicit.stat_2');
    const door = answer([stat('life', 'pseudo.pseudo_total_life'), stat('life', LIFE), spirit]);
    const lookup = mustOf(['life', 'spirit'], door, SITE);
    const must = lookup.ok ? lookup.must : [];

    expect(restGroups(queryOf(planOf('poe2', { must }), 'best-sum'))).toEqual([
      { type: 'and', filters: [{ id: LIFE, value: { min: 37 } }] },
      { type: 'count', value: { min: 1 }, filters: spirit.filters },
    ]);
  });

  it('is never replaced by a total another line can fill, nor by an id the site does not list', () => {
    const total = 'pseudo.pseudo_total_elemental_resistance';
    const refused = (door: AgentItemFiltersAnswer) => {
      const lookup = mustOf([COLD], door, SITE);
      return lookup.ok ? null : lookup.lines;
    };

    const reason = 'no filter of the trade site is this line alone, only';
    expect(refused(answer([stat(COLD, total)]))).toEqual([
      { line: COLD, reason: `${reason} ${total}` },
    ]);
    expect(refused(answer([stat(COLD, 'explicit.stat_0')]))).toEqual([
      { line: COLD, reason: `${reason} explicit.stat_0` },
    ]);
    expect(refused(answer([stat(COLD, total), stat(COLD, 'explicit.stat_4220027924')]))).toBeNull();
  });
});
