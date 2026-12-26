// @layer module. S34 R24, AC24: the item filters door over the real server and the real PoE2 GameData. Parity: for three
// corpus items, the filters the door answers are exactly the ones the price pipeline (buildInput, then buildQuery)
// searches with for the item copy itself (its rolls without ranges, as an export carries them). The fixture's cases where the old matcher and our pipeline agree answer it.
import { createHash } from 'node:crypto';
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentItemFiltersAnswerSchema,
  LeagueIdSchema,
  parseJson,
  type Result,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { buildQuery } from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { gameDataDir, openPoe2GameData } from '../../../start/game-data.testing.ts';
import { loadPoe1GameData } from '../../../start/game-data.ts';
import type { Served } from '../agent.testing.ts';
import { askOf, withoutRanges } from './corpus-ask.testing.ts';
import { familyView, post, serveFilters } from './filters-door.testing.ts';
const CORPUS = 'packages/game-data/test/fixtures/poe2/items/';
const RUNG0_POE1 = 'packages/game-data/test/fixtures/poe1/rung0.json';
const POE1_PARITY = ['boots-mid.txt', 'ring-flat-damage.txt', 'boots-t1.txt'] as const;
const Rung0Schema = z.looseObject({
  cases: z.array(z.looseObject({ name: z.string(), text: z.string() })),
});

const PARITY_ITEMS = [
  'amulet-048cf821451a.txt',
  'amulet-0b85224a28be.txt',
  'amulet-17f0b0c5ed6e.txt',
] as const;

const FilterSchema = z.looseObject({
  id: z.string(),
  value: z.looseObject({ min: z.number().optional(), max: z.number().optional() }).optional(),
});
const GroupSchema = z.looseObject({ type: z.string(), filters: z.array(FilterSchema) });

/** A search body's sent filters (`and` and `count` groups), `{ id, value }` sorted by id: the parity's unit. */
const sentFilters = (stats: readonly unknown[]): string[] =>
  stats
    .flatMap((raw) => {
      const group = GroupSchema.parse(raw);
      return group.type === 'not' ? [] : group.filters;
    })
    .map(({ id, value }) => JSON.stringify({ id, value: { min: value?.min, max: value?.max } }))
    .toSorted((a, b) => (a < b ? -1 : Number(a > b)));

/** What the price pipeline searches with for a copy: buildInput, then buildQuery over its rung-0 stats. */
const pipelineFilters = (gameData: GameData, itemText: string): string[] => {
  const built = gameData.buildInput({
    itemText,
    unidUnique: null,
    league: LeagueIdSchema.parse('Standard'),
    trade: { collapse: 'api', currency: null, listed: null },
  });
  if (!built.ok || built.value.kind !== 'input') {
    throw new Error(`the corpus copy builds no input: ${JSON.stringify(built)}`);
  }
  // The game's own body builder, as a price run: PoE1 APT's `poe1.request`, PoE2 `buildQuery`.
  const query = (gameData.poe1?.request ?? buildQuery)(built.value.input, built.value.input.stats);
  if (!query.ok) {
    throw new Error(query.error.error);
  }
  return sentFilters(query.value.body.query.stats ?? []);
};

const FixtureSchema = z.looseObject({
  cases: z.record(z.string(), z.looseObject({ request: z.json(), response: z.json() })),
  emptyStats: z.looseObject({ request: z.json(), response: z.json() }).optional(),
  errors: z.record(
    z.string(),
    z.looseObject({ request: z.json().optional(), status: z.number(), body: z.json() }),
  ),
});

/** An agent fixture file, parsed; one that does not parse fails the test. */
const agentFixture = (file: string): z.infer<typeof FixtureSchema> => {
  const fx = parseJson(
    readFixture(`packages/contracts/fixtures/agent/${file}`),
    FixtureSchema,
    file,
  );
  if (!fx.ok) {
    throw new Error(`${file} does not parse`);
  }
  return fx.value;
};

/**
 * Every ask of an agent fixture (cases, emptyStats, errors with a request) whose answer's text differs from the
 * recorded one: the status and the body serialised, so a member's order or a dropped `max` is a difference.
 */
const fixtureMismatches = async (
  s: Served,
  file: string,
  skip: readonly string[],
): Promise<string[]> => {
  const { cases, emptyStats, errors } = agentFixture(file);

  const asks = [
    ...Object.entries(cases).map(([name, c]) => [name, c.request, 200, c.response] as const),
    ...(emptyStats === undefined
      ? []
      : [['emptyStats', emptyStats.request, 200, emptyStats.response] as const]),
    ...Object.entries(errors)
      .filter(([name, e]) => e.request !== undefined && !skip.includes(name))
      .map(([name, e]) => [name, e.request, e.status, e.body] as const),
  ];
  const found: string[] = [];
  for (const [name, request, status, body] of asks) {
    const answer = await post(s, request);
    const got = JSON.stringify([answer.status, answer.body]);
    if (got !== JSON.stringify([status, body])) {
      found.push(`${name}: ${got}`);
    }
  }
  return found;
};

/** The answer's searched filters: a stat with `hidden` is one the price check leaves out. */
const answerFilters = (body: unknown): string[] =>
  sentFilters([
    {
      type: 'and',
      filters: AgentItemFiltersAnswerSchema.parse(body)
        .stats.filter((s) => s.hidden === undefined)
        .flatMap((s) => s.filters),
    },
  ]);

/** A fixture case's request, by name. */
const caseRequest = (file: string, name: string): unknown => {
  const found = agentFixture(file).cases[name];
  if (found === undefined) {
    throw new Error(`${file} has no case ${name}`);
  }
  return found.request;
};

describe('agent item filters, PoE2', () => {
  // One GameData for the file (expensive, read-only): each test serves its own server over it.
  const shared: { gameData: Result<GameData, string> | null } = { gameData: null };
  beforeAll(async () => {
    shared.gameData = await openPoe2GameData();
  }, 120_000);

  const gameData = (): GameData => {
    if (shared.gameData?.ok !== true) {
      throw new Error('no PoE2 GameData');
    }
    return shared.gameData.value;
  };

  const serve = async (over: Partial<GameData> = {}): Promise<Served> =>
    serveFilters('poe2', { ...gameData(), ...over });

  it('preset rows that do not read refuse the item loudly with their reason, never an answer short of its hidden stats', async () => {
    const error = 'ee2 preset: a stat row has an unknown shape';
    const s = await serve({ presetRows: () => ({ ok: false, error }) });
    const answer = await post(s, caseRequest('agent-item-filters-poe2.json', 'amuletRare'));
    expect(answer).toEqual({
      status: 400,
      body: { ok: false, error: `bad agent item: the item does not read: ${error}` },
    });
  });

  // Review C2: the door's copy of this rare DOES hit buildInput's unmapped-lines refusal; the door
  // (packages/trade/src/agent/item-filters/index.ts:485-503) drops the named line, reads the rest again and lists it
  // unmapped. The answer is main's (18c6a96d, with its unmapped reason) byte for byte; no read gets a partial.
  it('a rare with an unknown explicit line is refused unmapped-lines by buildInput, then answered as on the base with that line unmapped', async () => {
    const ring = readFixture('packages/game-data/test/fixtures/poe2/tfx/ring-rare.txt').replace(
      '{ Suffix Modifier "of the Penguin"',
      '{ Suffix Modifier "of Conquest" (Tier: 1) — Attribute }\n+3 to Level of all Conquest Skills\n{ Suffix Modifier "of the Penguin"',
    );
    const reads: ReturnType<GameData['buildInput']>[] = [];
    const buildInput: GameData['buildInput'] = (req) => {
      reads.push(gameData().buildInput(req));
      return reads.at(-1) ?? gameData().buildInput(req);
    };

    const answer = await post(await serve({ buildInput }), askOf(ring, 'poe2'));

    const line = '+3 to Level of all Conquest Skills';
    const refused = { reason: 'unmapped-lines', error: `unmapped lines: explicit line: ${line}` };
    expect(reads[0]).toEqual({ ok: false, error: refused });
    expect(
      reads.slice(1).map((r) => r.ok && r.value.kind === 'input' && !('partial' in r.value)),
    ).toEqual([true]);
    expect(familyView(answer.body).unmapped).toContain(line);
    expect(createHash('sha256').update(JSON.stringify(answer), 'utf8').digest('hex')).toBe(
      '3bad44733a3cffa614c450300a4c7ff957cb494762d945f2c4ecceeaeb37aadd',
    );
  });
  // S6 R14 amendment (11.12.2026): a crest shield (Blacksteel Crest Shield: armour 145, energy shield 40 in
  // en/items.ndjson) is read as armour, as EE2's own CrestShield category since 66029a3d; not-ported refused it before.
  it('a rare Blacksteel Crest Shield is answered, its armour and energy shield lines on the local armour filters', async () => {
    const head = `Item Class: Shields\nRarity: Rare\nKraken Guard\nBlacksteel Crest Shield\n--------\nArmour: 205 (augmented)\nEnergy Shield: 90 (augmented)\n--------\nItem Level: 79\n--------\n`;
    const mods = `{ Prefix Modifier "Lacquered" (Tier: 5) — Defences }\n+60(52-73) to Armour\n{ Prefix Modifier "Shining" (Tier: 5) — Defences }\n+50(45-55) to maximum Energy Shield\n{ Prefix Modifier "Vigorous" (Tier: 3) — Life }\n+176(175-189) to maximum Life`;
    const answer = await post(await serve(), askOf(`${head}${mods}`, 'poe2'));
    // Life and energy shield on their pseudo totals, the armour line on the armour-local id, never 809229260.
    const ids = `200 pseudo.pseudo_total_life pseudo.pseudo_total_energy_shield explicit.stat_3484657501 unmapped:`;
    const view = familyView(answer.body);
    expect(
      `${String(answer.status)} ${view.mapped.map((m) => m[1]).join(' ')} unmapped:${view.unmapped.join()}`,
    ).toBe(ids);
  });

  it("parity: three corpus items' door filters equal the price pipeline's filters for the copy itself", async () => {
    const s = await serve();
    for (const file of PARITY_ITEMS) {
      const itemText = readFixture(`${CORPUS}${file}`);
      const answer = await post(s, askOf(itemText, 'poe2'));
      expect([file, answer.status]).toEqual([file, 200]);
      expect([file, answerFilters(answer.body)]).toEqual([
        file,
        pipelineFilters(gameData(), withoutRanges(itemText)),
      ]);
    }
  });

  it('the old fixture line families map by EE2 data; the ones EE2 holds no line stat for stay unmapped', async () => {
    const s = await serve();
    const file = 'agent-item-filters-poe2.json';
    const of = async (name: string) => familyView((await post(s, caseRequest(file, name))).body);
    // Anointment: `Allocates #` enchant.stat_2954116742, option 56776 = Cooked (ee2 en/stats.ndjson:844), EE2 hides it.
    // A fractured and a desecrated line's own ids (stats.ndjson:705 fractured.stat_4220027924; the desecrated
    // twin of 378817135) beside the pseudo totals the price check sends.
    expect((await of('amuletRare')).mapped).toEqual(
      expect.arrayContaining([
        ['Allocates Cooked', 'enchant.stat_2954116742|56776', 'filters.hide_anointment'],
        ['+37% to Cold Resistance', 'fractured.stat_4220027924', 'searched'],
        [
          '+17% to Fire and Chaos Resistances',
          'desecrated.stat_378817135',
          'filters.hide_for_crafting',
        ],
      ]),
    );
    // EE2's hidden pseudo total over the fractured line (named source m2) is the pipeline's sum, never that line's stat.
    expect((await of('amuletRare')).mapped.map(([, ids]) => ids)).not.toContain(
      'pseudo.pseudo_total_cold_resistance',
    );
    // Granted skill: `Grants Skill: Level # Cackling Companions` -> skill.hyena_cackle (stats.ndjson:1498).
    const crossbow = await of('crossbowEveryKind');
    expect(crossbow.mapped).toContainEqual([
      'Grants Skill: Level 18 Cackling Companions',
      'skill.hyena_cackle',
      'filters.hide_not_max_level',
    ]);
    expect(crossbow.unmapped).toEqual([]);
    // Identified unique: implicit.stat_680068163 (stats.ndjson:544), explicit.stat_2913235441 (:2413). EE2 folds a
    // unique's life and attribute lines into hidden pseudo totals; each maps to its source's own stat, the explicit id
    // EE2's stat carries (`# to Strength` explicit.stat_4080418644, `# to Dexterity` explicit.stat_3261801346,
    // `# to maximum Life` explicit.stat_3299347043), hidden with the total's reason.
    expect(await of('uniqueBelt')).toEqual({
      mapped: [
        ['+39 to Strength', 'explicit.stat_4080418644', 'filters.hide_const_roll'],
        ['+37 to Dexterity', 'explicit.stat_3261801346', 'filters.hide_const_roll'],
        ['+59 to maximum Life', 'explicit.stat_3299347043', 'filters.hide_const_roll'],
        ['24% increased Stun Threshold', 'implicit.stat_680068163', 'filters.hide_const_roll'],
        ['Has 2 Charm Slots', 'implicit.stat_1416292992', 'filters.hide_const_roll'],
        [
          'When you kill a Rare monster, you gain its Modifiers for 60 seconds',
          'explicit.stat_2913235441',
          'filters.hide_const_roll',
        ],
      ],
      unmapped: [],
    });
    // A fractured row's visible twin: the explicit `# to Armour` (stats.ndjson:2487), unsearched, on the explicit line
    // only (one stat never holds two kinds); its bound is EE2's explicit total over both.
    const fractured = AgentItemFiltersAnswerSchema.parse(
      (await post(s, caseRequest(file, 'fracturedPlusExplicit'))).body,
    );
    expect(fractured.stats.map((st) => [st.lines, st.kind, st.filters, st.hidden])).toEqual([
      [
        ['+100 to Armour'],
        'fractured',
        [{ id: 'fractured.stat_3484657501', value: { min: 100 } }],
        undefined,
      ],
      [
        ['+70 to Armour'],
        'explicit',
        [{ id: 'explicit.stat_3484657501', value: { min: 170 } }],
        'unsearched',
      ],
    ]);
    expect(fractured.unmapped).toEqual([]);
  });

  it('every fixture case and refusal answers the re-recorded fixture byte for byte, all-unknown lines answer 200 with empty stats', async () => {
    const s = await serve();
    // poe2NotServed is a host without the PoE2 half: this server has it.
    expect(await fixtureMismatches(s, 'agent-item-filters-poe2.json', ['poe2NotServed'])).toEqual(
      [],
    );
    const unknown = await post(s, {
      game: 'poe2',
      rarity: 'rare',
      baseType: 'Gold Amulet',
      mods: { explicit: [['Grants a wish to the bearer'], ['Smells of old pines']] },
      purpose: 'price_build',
    });
    expect(unknown).toEqual({
      status: 200,
      body: {
        ok: true,
        game: 'poe2',
        stats: [],
        unmapped: [
          { line: 'Grants a wish to the bearer', kind: 'explicit', reason: 'unmapped-lines' },
          { line: 'Smells of old pines', kind: 'explicit', reason: 'unmapped-lines' },
        ],
      },
    });
  });
});

describe('agent item filters, PoE1', () => {
  // One PoE1 GameData (APT's core) for the describe, read-only.
  const shared: { gameData: Result<GameData, string> | null } = { gameData: null };
  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    const aptBundleUrl = await ensureAptCoreBundle();
    shared.gameData = await loadPoe1GameData(
      { dir: gameDataDir(), bundleUrl, aptBundleUrl },
      { debug: () => undefined, info: () => undefined, error: () => undefined },
    );
  }, 120_000);

  const gameData = (): GameData => {
    if (shared.gameData?.ok !== true) {
      throw new Error('no PoE1 GameData');
    }
    return shared.gameData.value;
  };

  it("parity: three rung-0 corpus rares' door filters equal the PoE1 pipeline's filters; advancedOnlyLine answers the fixture", async () => {
    const loaded = gameData();
    const s = await serveFilters('poe1', loaded);
    const corpus = parseJson(readFixture(RUNG0_POE1), Rung0Schema, 'rung0');
    if (!corpus.ok) {
      throw new Error('the PoE1 rung-0 corpus does not parse');
    }
    for (const name of POE1_PARITY) {
      const itemText = corpus.value.cases.find((c) => c.name === name)?.text ?? '';
      const answer = await post(s, askOf(itemText, 'poe1'));
      expect([name, answer.status]).toEqual([name, 200]);
      expect([name, answerFilters(answer.body)]).toEqual([
        name,
        pipelineFilters(loaded, withoutRanges(itemText)),
      ]);
    }
    expect(await fixtureMismatches(s, 'agent-item-filters.json', [])).toEqual([]);
    const file = 'agent-item-filters.json';
    const of = async (name: string) => familyView((await post(s, caseRequest(file, name))).body);
    // Identified unique: APT's hidden constant rolls, e.g. `+# to Intelligence` explicit.stat_328541901
    // (apt en/stats.ndjson:1743), the base implicit's two ids (:215).
    expect((await of('variantUnique')).mapped.slice(0, 2)).toEqual([
      [
        '+25% Chance to Block Spell Damage',
        'implicit.stat_561307714, implicit.stat_19803471',
        'hide_unique_base_implicit',
      ],
      ['+94 to Intelligence', 'explicit.stat_328541901', 'filters.hide_const_roll'],
    ]);
    // A constant roll keeps its value as the roll (APT clears only its bounds, `create-stat-filters.ts:376-381`).
    const agnerod = AgentItemFiltersAnswerSchema.parse(
      (await post(s, caseRequest(file, 'variantUnique'))).body,
    );
    expect(agnerod.stats.find((st) => st.lines[0] === '+94 to Intelligence')?.roll).toBe(94);
    // Timeless jewel: `Historic` explicit.stat_3787436548 (:5938) and the seed explicit.pseudo_timeless_jewel_maxarius
    // (:4714), which APT puts in a `one` group.
    const seed =
      'Carved to glorify 4310 new faithful converted by High Templar Maxarius | Passives in radius are Conquered by the Templars | Historic';
    const timeless = await of('timeless');
    expect(timeless.mapped).toEqual(
      expect.arrayContaining([
        [seed, 'explicit.stat_3787436548', 'filters.hide_const_roll'],
        [seed, 'explicit.pseudo_timeless_jewel_maxarius', 'unsearched'],
      ]),
    );
    expect(timeless.unmapped).toEqual([]);
    // Cluster jewel: `# Added Passive Skills are Jewel Sockets` enchant.stat_4079888060 (:1); the small passive grant's
    // option id, which the search sends, now keeps its line.
    const cluster = await of('clusterJewel');
    expect(cluster.mapped).toEqual(
      expect.arrayContaining([
        [
          'Added Small Passive Skills grant: 12% increased Physical Damage',
          'enchant.stat_3948993189|12',
          'searched',
        ],
        [
          '2 Added Passive Skills are Jewel Sockets',
          'enchant.stat_4079888060',
          'filters.hide_const_roll',
        ],
      ]),
    );
    expect(cluster.unmapped).toEqual([]);
    // A veiled line names no stat in APT's tables: unmapped, as the old service had it.
    expect((await of('rareWithUnmapped')).unmapped).toEqual(['Veiled Suffix', 'Veiled Prefix']);
  });
});
