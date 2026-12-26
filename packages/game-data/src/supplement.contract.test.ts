// @layer module. S6 R14 (amended 13.12.2026): the PoE2 1.0 items and stats EE2's data lacks price through the supplement: the user's Nightwalker copy, every unique and base of it, and every line of its stats on the merged tables and their indexes.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { buildQuery, type PricingInput } from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readEe2Tables, readSupplement } from '../build/supplement.ts';
import { bundledBuildDeps } from './build-deps.testkit.ts';
import { traceInput, type BuildDeps } from './build-input.ts';
import { ee2ParsedOrNull } from './ee2/parse.ts';
import { PORTED } from './rung0/ported.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const supplement = readSupplement(REPO);
const EE2_DATA = join(REPO, 'vendor', 'ee2', 'renderer', 'public', 'data', 'en');
const rowsOf = <T>(ndjson: string, schema: z.ZodType<T>): T[] =>
  ndjson
    .trim()
    .split('\n')
    .map((line) => {
      const read = parseJson(line, schema, 'supplement row');
      if (!read.ok) {
        throw new Error(line);
      }
      return read.value;
    });

const ITEMS_SCHEMA = z.looseObject({
  refName: z.string(),
  namespace: z.string(),
  unique: z.object({ base: z.string() }).optional(),
  craftable: z.object({ category: z.string() }).optional(),
});
const ITEMS = rowsOf(supplement.items, ITEMS_SCHEMA);
const StatSchema = z.object({
  ref: z.string(),
  id: z.string().optional(),
  matchers: z.array(z.object({ string: z.string() })),
  trade: z.object({ ids: z.record(z.string(), z.array(z.string())) }),
});
const STATS = rowsOf(
  supplement.stats,
  z.union([z.object({ stats: z.array(StatSchema) }), StatSchema]),
);

const copy = (head: readonly string[], lines: readonly string[]): string =>
  `${head.join('\n')}\n--------\nItem Level: 81\n--------\n${lines.join('\n')}\n`;
const MOD = ['{ Unique Modifier — Life }', '+64(60-69) to maximum Life'] as const;

const nameAndType = (input: PricingInput | undefined): string => {
  if (input === undefined) {
    return 'no input';
  }
  const query = buildQuery(input, input.stats);
  return query.ok ? query.value.text : query.error.error;
};

const ParsedSchema = z.looseObject({
  unknownModifiers: z.array(z.unknown()),
  newMods: z.array(
    z.looseObject({
      stats: z.array(
        z.looseObject({
          stat: z.looseObject({ trade: z.looseObject({ ids: z.unknown() }) }),
        }),
      ),
    }),
  ),
});

describe('the PoE2 data supplement', () => {
  let deps: BuildDeps | null = null;
  const loaded = (): BuildDeps => {
    if (deps === null) {
      throw new Error('no build deps');
    }
    return deps;
  };
  /** The copy's input, or why it has none. */
  const inputOf = (
    itemText: string,
    unidUnique: string | null = null,
  ): { readonly input?: PricingInput; readonly why: string } => {
    const { outcome } = traceInput(loaded(), {
      itemText,
      unidUnique,
      league: LeagueIdSchema.parse('Standard'),
      trade: { collapse: 'api', currency: null, listed: null },
    });
    if (!outcome.ok) {
      return { why: `${outcome.error.reason}: ${outcome.error.error}` };
    }
    const { value } = outcome;
    return value.kind === 'input' ? { input: value.input, why: '' } : { why: value.kind };
  };

  beforeAll(async () => {
    deps = await bundledBuildDeps();
  }, 120_000);

  it("the user's Nightwalker copy is an exact search by name and type, its lines mapped to their trade ids", () => {
    const text = readFixture('packages/game-data/test/fixtures/poe2/supplement/nightwalker.txt');
    expect(nameAndType(inputOf(text).input)).toContain(
      '"name":"Nightwalker","type":"Frayed Shoes"',
    );
    const parsed = ParsedSchema.parse(ee2ParsedOrNull(loaded().core, text));
    expect(parsed.unknownModifiers).toEqual([]);
    const ids = JSON.stringify(parsed.newMods.flatMap((m) => m.stats.map((s) => s.stat.trade.ids)));
    for (const id of ['explicit.stat_4245807640', 'explicit.stat_2288454660', 'skill.shadowstep']) {
      expect(ids).toContain(`"${id}"`);
    }
  });

  // The trade site listed Gatecrasher after 19.12.2026: EE2 949d4a76 and the lists saved on 13.12.2026 lack its name.
  it("the user's Gatecrasher copy is an exact search by name and type, no line unmapped", () => {
    const text = readFixture('packages/game-data/test/fixtures/poe2/supplement/gatecrasher.txt');
    const read = inputOf(text);
    expect(`${read.why}${nameAndType(read.input)}`).toContain(
      '"name":"Gatecrasher","type":"Sturdy Crossbow"',
    );
    const parsed = ParsedSchema.parse(ee2ParsedOrNull(loaded().core, text));
    expect(parsed.unknownModifiers).toEqual([]);
  });

  it("the user's unidentified Sanctuary Sword is taken as Greentusk, the one real unique of its base", () => {
    const text = readFixture(
      'packages/game-data/test/fixtures/poe2/supplement/sanctuary-sword-unidentified.txt',
    );
    const read = inputOf(text);
    expect(`${read.why}${nameAndType(read.input)}`).toContain(
      '"name":"Greentusk","type":"Sanctuary Sword"',
    );
  });

  const unidentified = (base: string): string =>
    `Item Class: Any\nRarity: Unique\n${base}\n--------\nItem Level: 81\n--------\nUnidentified\n`;

  it.each(['Sturdy Crossbow', 'Runeforged Sturdy Crossbow'])(
    'an unidentified unique %s is Gatecrasher on that very base',
    (base) => {
      const { input, why } = inputOf(unidentified(base));
      expect(`${why}${nameAndType(input)}`).toContain(`"name":"Gatecrasher","type":"${base}"`);
      expect(input?.item.baseType).toBe(base);
    },
  );

  it('every unique of the table, picked for an unidentified copy of its base, is searched on that base', () => {
    const reads = loaded().uniques.map(({ refName, base }) => {
      const { input, why } = inputOf(unidentified(base), refName);
      return { at: `${refName} / ${base}`, base, input, why };
    });
    const wrong = reads.filter(
      ({ input, base }) =>
        input !== undefined &&
        (input.item.baseType !== base ||
          !nameAndType(input).includes(`"type":${JSON.stringify(base)}`)),
    );
    expect(wrong.map(({ at, input }) => `${at}: ${String(input?.item.baseType)}`)).toEqual([]);
    expect(
      reads.filter(({ input }) => input === undefined).map((r) => `${r.at}: ${r.why}`),
    ).toEqual([]);
  });

  it('an unidentified unique of a base that only a placeholder stands on is not-ported, never searched as INCOMPLETE', () => {
    const bases = [
      'Arched Greataxe',
      'Bandit Hatchet',
      'Bearded Axe',
      'Broadsword',
      'Chain Flail',
      'Charred Shortsword',
      'Corroded Longsword',
      'Dull Hatchet',
      'Elegant Glaive',
      'Executioner Greataxe',
      'Extended Cleaver',
      'Holy Flail',
      'Hook Axe',
      'Light Halberd',
      'Moon Dagger',
      'Rippled Longsword',
      'Ritual Sword',
      'Simple Dagger',
      'Skinning Knife',
      'Splintered Flail',
      'Splitting Greataxe',
      'Twin Flail',
    ];
    const REFUSED = 'not-ported: item kind not ported: Unidentified Unique ';
    const others = bases.filter((base) => !inputOf(unidentified(base)).why.startsWith(REFUSED));
    expect(others).toEqual([]);
  });

  // The fire and the lightning stat print one text, so a copy does not tell which of the two it carries.
  it('a chance to inflict Exposure on Hit is searched by either of its two trade ids', () => {
    const text = copy(
      ['Item Class: Rings', 'Rarity: Rare', 'Doom Knot', 'Ruby Ring'],
      ['{ Unique Modifier }', '40(30-50)% chance to inflict Exposure on Hit'],
    );
    const body = nameAndType(inputOf(text).input);
    expect(body).toContain('"explicit.stat_3602667353"');
    expect(body).toContain('"explicit.stat_4265906483"');
  });

  // EE2 949d4a76 holds the spell damage stats of a staff, wand and focus as one `resolve: select` group told apart by
  // the item's category, so the supplement's any-of group for them is gone and a staff searches the staff id alone.
  // The 13.12.2026 listing check found the unique staff Dusk Vigil listed under the wand id: that mismatch is open.
  it('a caster line whose trade id differs per weapon class is resolved by the category of the item, as EE2 does', () => {
    const body = (on: string[], line: string): string =>
      nameAndType(inputOf(copy(on, ['{ Unique Modifier — Caster, Damage }', line])).input);
    const vigil = ['Item Class: Staves', 'Rarity: Unique', 'Dusk Vigil', 'Ashen Staff'];
    const spell = body(vigil, '56(52-59)% more Spell Damage');
    expect(spell).toContain('"explicit.stat_2886964002"');
    for (const id of ['586295982', '3217704906']) {
      expect(spell).not.toContain(`"explicit.stat_${id}"`);
    }
    const fire = body(vigil, '56(52-59)% more Spell Fire Damage');
    expect(fire).toContain('"explicit.stat_2819922232"');
    expect(fire).not.toContain('"explicit.stat_1727490735"');
  });

  it('every unique of the supplement is an exact search by its name on each of its bases', () => {
    const uniques = ITEMS.flatMap((i) =>
      i.unique === undefined ? [] : [{ name: i.refName, base: i.unique.base }],
    );
    expect(uniques.length).toBeGreaterThan(0);
    const bad = uniques.flatMap(({ name, base }) => {
      const input = inputOf(copy(['Item Class: Boots', 'Rarity: Unique', name, base], MOD));
      const body = `${input.why}${nameAndType(input.input)}`;
      const want = `"name":${JSON.stringify(name)},"type":${JSON.stringify(base)}`;
      return body.includes(want) ? [] : [`${name} / ${base}: ${body}`];
    });
    expect(bad).toEqual([]);
  });

  // EE2 949d4a76 holds the bases (Monastic Garb, Lead Trap ...) the supplement added at aa52f640, so the check runs over
  // the supplement's rows and EE2's own: every ported base, its Runeforged and Runemastered ones included.
  // A few of EE2's unique rows carry no name (KNOWN_UNNAMED_BASES), and no base is one.
  const EE2_ROWS = rowsOf(
    readEe2Tables(EE2_DATA).items,
    z.looseObject({
      refName: z.string().optional(),
      namespace: z.string(),
      craftable: z.object({ category: z.string() }).optional(),
    }),
  );
  // Not a gear base: a relic or waystone has its own lines, the Breachlord ring is a refused kind, and EE2 searches the
  // Trarthan Cannon by its name alone (de369320).
  const NOT_GEAR = new Set(['Relic', 'Map', 'Grasping Ring', 'Trarthan Cannon']);
  const BASES = [...ITEMS, ...EE2_ROWS].flatMap(({ refName, namespace, craftable }) =>
    refName !== undefined &&
    namespace === 'ITEM' &&
    PORTED.includes(craftable?.category ?? '') &&
    !NOT_GEAR.has(refName) &&
    !NOT_GEAR.has(craftable?.category ?? '')
      ? [{ refName, craftable }]
      : [],
  );
  // The category ids of EE2 66029a3d and 275b5aa1 (pathofexile-trade.ts), which the search body must carry.
  const TRADE_ID: Readonly<Record<string, string>> = {
    Shield: 'armour.towershield',
    Targe: 'armour.targe',
    CrestShield: 'armour.crestshield',
    TrapTool: 'weapon.trap',
  };

  it('a rare on every ported base prices as its category, and a shield or trap searches the category id EE2 gives it', () => {
    expect(BASES.length).toBeGreaterThan(1000);
    const bad = BASES.flatMap(({ refName, craftable }) => {
      const input = inputOf(copy(['Item Class: Any', 'Rarity: Rare', 'Doom Knot', refName], MOD));
      const category = input.input?.filters.searchRelaxed?.category ?? input.why;
      if (category !== craftable?.category) {
        return [`${refName}: ${category}`];
      }
      const id = TRADE_ID[category];
      return id === undefined || nameAndType(input.input).includes(`"option":"${id}"`)
        ? []
        : [`${refName}: no ${id} in the body`];
    });
    expect(bad).toEqual([]);
  });

  it('a magic copy of a Runeforged base is that base, not an affix on the plain one', () => {
    const text = copy(['Item Class: Any', 'Rarity: Magic', 'Runeforged Monastic Garb'], MOD);
    const input = inputOf(text);
    expect(input.input?.filters.searchRelaxed?.category).toBe('Body Armour');
    const parsed = z
      .looseObject({ info: z.looseObject({ refName: z.string() }) })
      .parse(ee2ParsedOrNull(loaded().core, text));
    expect(parsed.info.refName).toBe('Runeforged Monastic Garb');
  });

  // The stats that need an item of their own: a local weapon stat never sits on a ring.
  const ON: Readonly<Record<string, string>> = { 'local_critical_strike_chance_+%': 'Greatbow' };
  const HEADER: Readonly<Record<string, string>> = {
    explicit: '{ Unique Modifier }',
    implicit: '{ Implicit Modifier }',
    fractured: '{ Fractured Prefix Modifier "Any" (Tier: 1) }',
    crafted: '{ Crafted Prefix Modifier "Any" (Tier: 1) }',
    desecrated: '{ Desecrated Prefix Modifier "Any" (Tier: 1) }',
  };

  type Case = {
    readonly id: string;
    readonly on: string;
    readonly lines: readonly [string, string];
    /** The number the search asks for, null for a line with no roll. */
    readonly want: number | null;
  };
  const lessens = (text: string): boolean => /\b(?:reduced|less|fewer|slower|Lose)\b/u.test(text);
  // A trade text with a minus prints its roll so ("-7 seconds to ...").
  const printed = (ref: string, text: string): string =>
    `${ref.startsWith('-#') ? '-' : ''}${text.replaceAll('#', '7')}`;
  /** What the search asks for: the roll as the trade text words it, turned for the opposite wording. */
  const wanted = (ref: string, text: string): number | null => {
    const roll = lessens(text) === lessens(ref) ? 7 : -7;
    return text.includes('#') ? roll : null;
  };
  const casesOf = (stat: z.infer<typeof StatSchema>): Case[] =>
    Object.entries(HEADER).flatMap(([type, header]) =>
      (stat.trade.ids[type] ?? []).slice(0, 1).flatMap((id) =>
        stat.matchers.map(({ string }) => ({
          id,
          on: ON[stat.id ?? ''] ?? 'Ruby Ring',
          lines: [header, printed(stat.ref, string)] as const,
          want: wanted(stat.ref, string),
        })),
      ),
    );
  /** The `min` or `max` of the stat's filter in the copy's search, null when it has none. */
  const searchedFor = (text: string, id: string): number | null => {
    const query = nameAndType(inputOf(text).input);
    const at = query.indexOf(`${id.slice(id.indexOf('.') + 1)}"`);
    const value = /"value":\{"(?:min|max)":(-?\d+)/u.exec(at === -1 ? '' : query.slice(at))?.[1];
    return value === undefined ? null : Number(value);
  };

  it("every line of every stat of the supplement reads as its trade id in each mod type and searches the number the trade site's wording shows, turned for the opposite wording", () => {
    const stats = STATS.flatMap((line) => ('stats' in line ? line.stats : [line]));
    const bad = stats.flatMap(casesOf).flatMap(({ id, on, lines, want }) => {
      const text = copy(['Item Class: Any', 'Rarity: Rare', 'Doom Knot', on], lines);
      const parsed = ParsedSchema.safeParse(ee2ParsedOrNull(loaded().core, text));
      const read = parsed.data?.newMods.flatMap((mod) => mod.stats) ?? [];
      const ids = JSON.stringify(read.map((s) => s.stat.trade.ids));
      const searched = want === null ? null : searchedFor(text, id);
      return ids.includes(`"${id}"`) && searched === want
        ? []
        : [`${id} ${lines[1]}: ${ids} ${String(searched)}`];
    });
    expect(bad).toEqual([]);
  });
});
