// @layer module. The pricing pseudo reader over EE2's live tables, the rung-0 stats game-data builds from two ring texts, and archived trade2 rings.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJsonText } from '@exile-workbench/contracts';
import {
  pseudoReaderOf,
  type PseudoReader,
  type PricingInput,
  type PseudoTables,
} from '@exile-workbench/pricing';

type StatFilter = PricingInput['stats'][number];
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ensureEe2CoreBundle } from '../../build/ensure-bundle.ts';
import { createGameData, type GameData } from '../create-game-data.ts';

const ELE_RES = 'pseudo.pseudo_total_elemental_resistance';
const CHAOS_RES = 'pseudo.pseudo_total_chaos_resistance';
const LIFE = 'pseudo.pseudo_total_life';
const ALL_RES = 'pseudo.pseudo_total_all_elemental_resistances';

/** The ring whose rung 0 carries the three totals the archived rows are judged by. */
const FRACTURED_RING = [
  'Item Class: Rings',
  'Rarity: Rare',
  'Brood Knot',
  'Ruby Ring',
  '--------',
  'Requires: Level 60',
  '--------',
  'Item Level: 81',
  '--------',
  '{ Implicit Modifier — Elemental, Fire, Resistance }',
  '+25(20-30)% to Fire Resistance',
  '--------',
  '{ Prefix Modifier "Fecund" (Tier: 1) — Life }',
  '+161(150-174) to maximum Life',
  '{ Fractured Suffix Modifier "of the Ice" (Tier: 2) — Elemental, Cold, Resistance }',
  '+37(36-40)% to Cold Resistance',
  '{ Desecrated Suffix Modifier "of Amanamu" (Tier: 1) — Elemental, Fire, Chaos, Resistance }',
  '+17(13-17)% to Fire and Chaos Resistances',
  '--------',
  'Fractured Item',
  '',
].join('\n');

/** A ring with all three elements and an all-elemental line, so its rung 0 keeps the `to_all_res` total. */
const ALL_RES_RING = [
  'Item Class: Rings',
  'Rarity: Rare',
  'Gale Loop',
  'Ruby Ring',
  '--------',
  'Requires: Level 60',
  '--------',
  'Item Level: 81',
  '--------',
  '{ Implicit Modifier — Elemental, Fire, Resistance }',
  '+25(20-30)% to Fire Resistance',
  '--------',
  '{ Suffix Modifier "of the Kaleidoscope" (Tier: 1) — Elemental, Fire, Cold, Lightning, Resistance }',
  '+12(10-12)% to all Elemental Resistances',
  '{ Suffix Modifier "of the Ice" (Tier: 2) — Elemental, Cold, Resistance }',
  '+37(36-40)% to Cold Resistance',
  '{ Suffix Modifier "of the Thunderhead" (Tier: 2) — Elemental, Lightning, Resistance }',
  '+30(26-30)% to Lightning Resistance',
  '',
].join('\n');

/** The `to_all_res` stat the old rung 0 of ALL_RES_RING held, by EE2's rule ref. */
const allResStat = (): StatFilter => ({
  tradeIds: [ALL_RES],
  text: '+#% total to all Elemental Resistances',
  statRef: '#% total to all Elemental Resistances',
  tag: 'pseudo',
  roll: null,
  option: null,
  sourceTiers: [],
  hidden: true,
  disabled: true,
});

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

const RowsSchema = z.array(z.looseObject({ item: z.unknown() }));

/** The three archived Gold Ring rows, each the verbatim fetch result object. */
const archivedRings = (): { readonly item: unknown }[] => {
  const parsed = parseJsonText(
    readFixture('packages/game-data/test/fixtures/poe2/listings-ring-resistances.json'),
  );
  if (!parsed.ok) {
    throw new Error('listings-ring-resistances.json is no JSON');
  }
  return RowsSchema.parse(parsed.value);
};

const listing = (mods: Record<string, unknown[]>) => ({ item: mods });
const mod = (hash: string, description: string) => ({ hash, description });

describe('Poe2PseudoListingReaderTests', () => {
  let gameData: GameData | null = null;
  let tables: PseudoTables | null = null;

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await createGameData({
      readBytes: readerOf(bundleUrl),
      bundleUrl,
      read: (relPath: string) => readFixture(`packages/game-data/${relPath}`),
      log: () => undefined,
    });
    tables = gameData.pseudoTables();
  }, 120_000);

  const readerFor = (itemText: string, extra: readonly StatFilter[] = []): PseudoReader => {
    if (gameData === null || tables === null) {
      throw new Error('no game data or no pseudo tables');
    }
    const built = gameData.buildInput({
      itemText,
      unidUnique: null,
      league: LeagueIdSchema.parse('Standard'),
      trade: { collapse: 'api', currency: null, listed: null },
    });
    if (!built.ok || built.value.kind !== 'input') {
      throw new Error('the ring builds no input');
    }
    return pseudoReaderOf([...built.value.input.stats, ...extra], tables);
  };

  it("the seven cases rewritten as specifications pass over the archived ring rows, the rung-0 stats game-data builds from the two ring texts and the live tables: archived rings sum each total as the item-side rule does, no total without a required feeder, a socketed rune counted, each feeder's multiplier applied, to_all_res the all-element sources plus the weakest element, only pseudo stats fold, and an archived ring judged by its folded total against the bound", () => {
    const reader = readerFor(FRACTURED_RING);
    const rings = archivedRings();

    // Archived rings sum each total as the item side does.
    for (const id of [ELE_RES, CHAOS_RES, LIFE]) {
      expect(reader.folds.has(id), id).toBe(true);
    }
    expect(rings.map((ring) => reader.totalOf(ring, ELE_RES))).toEqual([39, 55, 48]);
    expect(rings.map((ring) => reader.totalOf(ring, CHAOS_RES))).toEqual([13, 16, 15]);
    expect(rings.map((ring) => reader.totalOf(ring, LIFE))).toEqual([91, 73, 111]);

    // No total without a required feeder.
    const strength = listing({
      explicitMods: [mod('stat.explicit.stat_4080418644', '+30 to [Strength|Strength]')],
    });
    expect(reader.totalOf(strength, LIFE)).toBeNull();
    expect(reader.totalOf(strength, ELE_RES)).toBeNull();

    // A socketed rune counts, as on the trade site.
    const rune = listing({
      explicitMods: [
        mod('stat.explicit.stat_3299347043', '+124 to maximum Life'),
        mod('stat.explicit.stat_3372524247', '+37% to [Resistances|Fire Resistance]'),
      ],
      runeMods: [
        mod('stat.rune.stat_3372524247', '+18% to [Resistances|Fire Resistance]'),
        mod('stat.rune.stat_2280525771', '[ShamanOnlyMods|Bonded]: +20 to maximum Life'),
      ],
    });
    expect(reader.totalOf(rune, ELE_RES)).toBe(55);
    expect(reader.totalOf(rune, LIFE)).toBe(124);

    // Each feeder's multiplier.
    const multiplied = listing({
      explicitMods: [
        mod(
          'stat.explicit.stat_2901986750',
          '+10% to all [ElementalDamage|Elemental] [Resistances]',
        ),
        mod('stat.explicit.stat_2915988346', '+20% to Fire and Cold Resistances'),
        mod('stat.explicit.stat_1671376347', '+5% to [Resistances|Lightning Resistance]'),
        mod('stat.explicit.stat_3299347043', '+50 to maximum Life'),
        mod('stat.explicit.stat_4080418644', '+20 to [Strength|Strength]'),
      ],
    });
    expect(reader.totalOf(multiplied, ELE_RES)).toBe(75);
    expect(reader.totalOf(multiplied, LIFE)).toBe(90);

    // `to_all_res` is the all-element sources plus the weakest element. Rung 0 of this ring holds no such stat (EE2's rule
    // is disabled and hidden), so it is added here and the fold is read over the live tables.
    const allRes = readerFor(ALL_RES_RING, [allResStat()]);
    expect(allRes.folds.has(ALL_RES)).toBe(true);
    const fire30 = mod('stat.explicit.stat_3372524247', '+30% to Fire Resistance');
    const cold20 = mod('stat.explicit.stat_4220027924', '+20% to Cold Resistance');
    const lightning25 = mod('stat.explicit.stat_1671376347', '+25% to Lightning Resistance');
    const all10 = mod('stat.explicit.stat_2901986750', '+10% to all Elemental Resistances');
    const fireCold20 = mod('stat.explicit.stat_2915988346', '+20% to Fire and Cold Resistances');
    const lightning5 = mod('stat.explicit.stat_1671376347', '+5% to Lightning Resistance');
    expect(allRes.totalOf(listing({ explicitMods: [fire30, cold20] }), ALL_RES)).toBeNull();
    expect(allRes.totalOf(listing({ explicitMods: [fire30, cold20, lightning25] }), ALL_RES)).toBe(
      20,
    );
    expect(
      allRes.totalOf(listing({ explicitMods: [all10, fireCold20, lightning5] }), ALL_RES),
    ).toBe(15);

    // Only pseudo stats fold (the fill side is pricing's fill.test.ts).
    const ring = readerFor(readFixture('packages/game-data/test/fixtures/poe2/ring-rare.txt'));
    expect([...ring.folds].every((id) => id.startsWith('pseudo.'))).toBe(true);
    expect(ring.folds.has(ELE_RES)).toBe(true);

    // An archived ring is judged by its folded total (the vote side is vote.test.ts).
    const outside = (value: number | null, min: number): boolean => value === null || value < min;
    expect(
      rings.map((r) => [
        outside(reader.totalOf(r, ELE_RES), 50),
        outside(reader.totalOf(r, CHAOS_RES), 14),
      ]),
    ).toEqual([
      [true, true],
      [false, false],
      [true, false],
    ]);
  });
});
