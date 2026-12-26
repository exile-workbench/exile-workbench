// @layer module. S6 R14, R15 (second amendment of 13.12.2026): what a PoE2 1.0 copy searches through ee2/0012 and ee2/0013: the physical dps of every class that rolls it, the Spirit implicit, a minimum the trade site's own number clears, a unique weapon's all Attributes id and a waystone's property order.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { buildQuery } from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bundledBuildDeps } from './build-deps.testkit.ts';
import { traceInput, type BuildDeps } from './build-input.ts';
import { ee2ParsedOrNull } from './ee2/parse.ts';

const BoundSchema = z.looseObject({ min: z.number().optional() });
const BodySchema = z.object({
  query: z.looseObject({
    stats: z.array(
      z.looseObject({
        filters: z.array(z.looseObject({ id: z.string(), value: BoundSchema.optional() })),
      }),
    ),
    filters: z.looseObject({
      equipment_filters: z.looseObject({ filters: z.record(z.string(), BoundSchema) }).optional(),
    }),
  }),
});

/** A copy from its sections, in the game's layout. */
const copy = (...sections: readonly (readonly string[])[]): string =>
  `${sections.map((lines) => lines.join('\n')).join('\n--------\n')}\n`;

type Weapon = {
  readonly itemClass: string;
  readonly base: string;
  readonly physical: string;
  readonly speed: string;
  readonly mods: readonly string[];
  readonly implicit?: string;
};

/** A rare weapon copy with no quality. */
const weapon = (w: Weapon): string =>
  copy(
    [`Item Class: ${w.itemClass}`, 'Rarity: Rare', 'Kraken Bite', w.base],
    [
      `Physical Damage: ${w.physical}`,
      'Critical Hit Chance: 5.00%',
      `Attacks per Second: ${w.speed}`,
    ],
    ['Item Level: 81'],
    ...(w.implicit === undefined ? [] : [['{ Implicit Modifier }', w.implicit]]),
    w.mods,
  );

const CRUEL = [
  '{ Prefix Modifier "Cruel" (Tier: 3) }',
  '150(135-154)% increased Physical Damage',
] as const;

describe('what a PoE2 1.0 copy searches', () => {
  let deps: BuildDeps | null = null;

  /** The search of a copy: its equipment minimums, its stat minimums by trade id and its body. */
  const searchOf = (itemText: string) => {
    if (deps === null) {
      throw new Error('no build deps');
    }
    const { outcome } = traceInput(deps, {
      itemText,
      unidUnique: null,
      league: LeagueIdSchema.parse('Standard'),
      trade: { collapse: 'api', currency: null, listed: null },
    });
    if (!outcome.ok || outcome.value.kind !== 'input') {
      throw new Error(`no input: ${JSON.stringify(outcome)}`);
    }
    const { input } = outcome.value;
    const body = buildQuery(input, input.stats);
    if (!body.ok) {
      throw new Error(body.error.error);
    }
    const read = parseJson(body.value.text, BodySchema, 'body');
    if (!read.ok) {
      throw new Error(body.value.text);
    }
    const { query } = read.value;
    return {
      text: body.value.text,
      equipment: Object.fromEntries(
        Object.entries(query.filters.equipment_filters?.filters ?? {}).map(([k, v]) => [k, v.min]),
      ),
      stats: Object.fromEntries(
        query.stats.flatMap((g) => g.filters.map((f) => [f.id, f.value?.min])),
      ),
    };
  };

  beforeAll(async () => {
    deps = await bundledBuildDeps();
  }, 120_000);

  // At 20% quality 153-253 at 1.25 is 304 and 50-150 at 1.5 is 180; the minimum is the prefix's lowest roll, 135%.
  it.each([
    ['Talismans', 'Spiny Talisman', '153-253', '1.25', 286],
    ['Daggers', 'Parrying Dagger', '50-150', '1.50', 169],
  ])('ee2/0012: a physical copy of %s (%s) searches its physical dps', (...row) => {
    const [itemClass, base, physical, speed, pdps] = row;
    expect(searchOf(weapon({ itemClass, base, physical, speed, mods: CRUEL })).equipment).toEqual({
      pdps,
    });
  });

  it("ee2/0012: a quarterstaff's increased Spirit implicit is searched under the global id, and a sceptre's own increased Spirit stays inside its Spirit value", () => {
    const staff = weapon({
      itemClass: 'Quarterstaves',
      base: 'Pious Quarterstaff',
      physical: '139-230',
      speed: '1.30',
      implicit: '10(10-12)% increased Spirit',
      mods: CRUEL,
    });
    expect(searchOf(staff).stats).toEqual({ 'implicit.stat_1416406066': 10 });
    const sceptre = copy(
      ['Item Class: Sceptres', 'Rarity: Rare', 'Kraken Call', 'Omen Sceptre'],
      ['Spirit: 130 (augmented)'],
      ['Item Level: 81'],
      ['{ Prefix Modifier "Baron\'s" (Tier: 7) }', '30(27-32)% increased Spirit'],
    );
    expect(searchOf(sceptre).equipment).toEqual({ spirit: 127 });
    expect(searchOf(sceptre).stats).toEqual({});
  });

  // The trade site shows 77.81 physical and 97.76 total dps for this Temple Maul: 32-66 is 38-79 at 20% quality, each end rounded, at 1.33.
  it('ee2/0012: a minimum computed at 20% quality never asks for more than the trade site shows for the item itself: weapon dps and armour values', () => {
    const maul = weapon({
      itemClass: 'Two Hand Maces',
      base: 'Temple Maul',
      physical: '32-66\nCold Damage: 13-17 (cold)',
      speed: '1.33 (augmented)',
      mods: [
        '{ Prefix Modifier "Icy" (Tier: 8) }',
        'Adds 13(13-14) to 17(17-18) Cold Damage',
        '{ Suffix Modifier "of Mastery" (Tier: 6) }',
        '11(11-13)% increased Attack Speed',
      ],
    });
    expect(searchOf(maul).equipment).toEqual({ dps: 96, edps: 19, pdps: 76 });
    // 64.5 reads 65 on the copy and is 77.4 at 20% quality, 77 on the site: 78 would miss the item.
    const boots = copy(
      ['Item Class: Boots', 'Rarity: Rare', 'Kraken Track', 'Bound Sandals'],
      ['Energy Shield: 65 (augmented)'],
      ['Item Level: 81'],
      ['{ Prefix Modifier "Protective" (Tier: 8) }', '15(15-26)% increased Energy Shield'],
    );
    expect(searchOf(boots).equipment).toEqual({ es: 77 });
    // At 20% quality the copy shows the site's own number: nothing is estimated, nothing is lowered.
    const full = boots.replace('Energy Shield', 'Quality: +20% (augmented)\nEnergy Shield');
    expect(searchOf(full).equipment).toEqual({ es: 65 });
  });

  // 60-180 at 1.40 is 168 on the copy and on the site: no physical damage, so quality changes nothing.
  it('ee2/0012: a weapon with no physical damage searches its whole total dps', () => {
    const staff = copy(
      ['Item Class: Quarterstaves', 'Rarity: Rare', 'Kraken Bite', 'Crackling Quarterstaff'],
      [
        'Lightning Damage: 60-180 (lightning)',
        'Critical Hit Chance: 10.00%',
        'Attacks per Second: 1.40',
      ],
      ['Item Level: 81'],
      ['{ Suffix Modifier "of the Student" (Tier: 8) }', '+6(5-8) to Intelligence'],
    );
    expect(searchOf(staff).equipment).toEqual({ dps: 168, edps: 168 });
  });

  it('ee2/0013: to all Attributes on a unique weapon searches the id its listings carry, and the same line of a rare weapon keeps the weapon one', () => {
    const unique = copy(
      ['Item Class: Sceptres', 'Rarity: Unique', 'Palm of the Dreamer', 'Shrine Sceptre'],
      ['Item Level: 67'],
      ['{ Unique Modifier }', '+10(7-13) to all Attributes'],
    );
    expect(Object.keys(searchOf(unique).stats)).toEqual(['explicit.stat_1379411836']);
    const rare = weapon({
      itemClass: 'Spears',
      base: 'Akoyan Spear',
      physical: '78-145',
      speed: '1.55',
      mods: ['{ Prefix Modifier "Alloyed" (Tier: 1) }', '+10(7-10) to all Attributes'],
    });
    // A rare's line is searched inside a pseudo total: the parsed line carries its own id.
    const line = JSON.stringify(deps === null ? null : ee2ParsedOrNull(deps.core, rare));
    expect(line).toContain('"explicit.stat_2897413282"');
    expect(line).not.toContain('stat_1379411836');
  });

  it('ee2/0013: a waystone whose properties open with Monster Level reads as the one that opens with Revives Available', () => {
    const today = readFixture('packages/game-data/test/fixtures/poe2/tfx/waystone-rare.txt');
    const listed = today.replace('Revives Available', 'Monster Level: 79\nRevives Available');
    expect(listed).not.toBe(today);
    expect(searchOf(listed).text).toBe(searchOf(today).text);
  });
});
