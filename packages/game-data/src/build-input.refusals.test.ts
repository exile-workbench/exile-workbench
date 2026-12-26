// @layer module. S6 R15, R16, R17, AC14, AC15, AC16: buildInput refuses the old door's refused kinds, routes the exact paths and answers an unidentified unique's candidates; S19 D18: a copy with no exchange tag takes its pass line.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ensureEe2CoreBundle } from '../build/ensure-bundle.ts';
import type { BuildRequest } from './build-input.ts';
import { createGameData, type GameData } from './create-game-data.ts';

const TFX = 'packages/game-data/test/fixtures/poe2/tfx';
const AGENT = 'packages/contracts/fixtures/agent/agent-price-item-poe2.json';
// The old door's prefix before S1's refusal text (`AgentPriceRoutes.cs` Poe2Door).
const DOOR = 'bad agent price: /v1/agent/price/item game poe2: ';
const LINEAGE = readFixture(`${TFX}/exchange-lineage-gem.txt`);
const LOGBOOK = readFixture(`${TFX}/logbook-normal.txt`);
const RUNE =
  'Item Class: Augment\nRarity: Currency\nLegacy of Gatecrasher\n--------\nStack Size: 3/10\n';
const UNKNOWN_GEM =
  'Item Class: Support Gems\nRarity: Gem\nNonesuch Lead\n--------\nSupport, Lineage\n';
const RING_HEAD =
  'Item Class: Rings\nRarity: Rare\nDoom Knot\nRuby Ring\n--------\nItem Level: 81\n';

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

const requestOf = (itemText: string, unidUnique: string | null = null): BuildRequest => ({
  itemText,
  unidUnique,
  league: LeagueIdSchema.parse('Standard'),
  trade: { collapse: 'api', currency: null, listed: null },
});

const CaseSchema = z.looseObject({
  request: z.looseObject({
    itemText: z.string().optional(),
    itemTextFixture: z.string().optional(),
  }),
  response: z.looseObject({ error: z.string() }),
});
const AgentSchema = z.looseObject({
  errors: z.looseObject({ kindNotPorted: CaseSchema, unidentified: CaseSchema }),
});

const agentErrors = () => {
  const read = parseJson(readFixture(AGENT), AgentSchema, 'agent-price-item-poe2');
  if (!read.ok) {
    throw new Error('the agent fixture is unreadable');
  }
  return read.value.errors;
};

// The parser test's two plain copies gain one advanced modifier section: R15 refuses a plain copy not-advanced first.
const ADVANCED = '--------\n{ Unique Modifier — Attribute }\n+20(10-30) to Dexterity\n';

// `Poe2ParserTests.cs` A_ring_state_the_port_does_not_read_is_refused_by_its_kind: the text and its kind.
const REFUSED_KINDS: readonly [string, string][] = [
  [
    'Item Class: Rings\nRarity: Normal\nGold Ring\n--------\nItem Level: 60\n--------\nCorrupted\n',
    'Corrupted Normal Ring',
  ],
  [
    `Item Class: Belts\nRarity: Unique\nMageblood\nUtility Belt\n--------\nItem Level: 60\n${ADVANCED}`,
    'Mageblood',
  ],
  ['Item Class: Stackable Currency\nRarity: Currency\nAlbino Rhoa Feather\n', 'Stackable Currency'],
  [`${RING_HEAD}${ADVANCED}--------\nSanctified\n`, 'Sanctified Ring'],
  [
    'Item Class: Rings\nRarity: Rare\nGold Ring\n--------\nItem Level: 60\n--------\nUnidentified (Tier 5)\n',
    'Unidentified Tier 5 Ring',
  ],
  [`${RING_HEAD}--------\n{ Desecrated Suffix Modifier }\nDesecrated Suffix\n`, 'Veiled Ring'],
  // S19 R8: an identified waystone takes its tier only from a `Revives Available:` section (EE2 Parser.ts:391-395).
  [
    'Item Class: Waystones\nRarity: Normal\nWaystone (Tier 3)\n--------\nItem Level: 68\n--------\nCan be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.\n',
    'Map without a tier',
  ],
] as const;

describe('buildInput refusals', () => {
  let gameData: GameData | null = null;
  const data = (): GameData => {
    if (gameData === null) {
      throw new Error('no game data');
    }
    return gameData;
  };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await createGameData({
      readBytes: readerOf(bundleUrl),
      bundleUrl,
      read: (relPath) => readFixture(`packages/game-data/${relPath}`),
      log: () => undefined,
    });
  }, 120_000);

  it('each refused-kind copy refuses with the reason and text of Poe2ParserTests and the Expedition Logbook is not-ported item kind not ported: ExpeditionLogbook', () => {
    for (const [text, kind] of REFUSED_KINDS) {
      expect(data().buildInput(requestOf(text)), kind).toEqual({
        ok: false,
        error: { reason: 'not-ported', error: `item kind not ported: ${kind}` },
      });
    }
    const logbook = agentErrors().kindNotPorted;
    const text = readFixture(`${TFX}/${logbook.request.itemTextFixture ?? ''}`);
    expect(data().buildInput(requestOf(text))).toEqual({
      ok: false,
      error: { reason: 'not-ported', error: logbook.response.error.slice(DOOR.length) },
    });
    expect(logbook.response.error).toBe(`${DOOR}item kind not ported: ExpeditionLogbook`);
  });

  it('the unidentified Prismatic Ring and the unidentified magic Gold Ring are exact unidentified inputs, waystone-rare is exact with fallbackWithoutStats, ring-normal exact with empty stats, ring-rare ladder', () => {
    const inputOfText = (text: string, label: string) => {
      const built = data().buildInput(requestOf(text));
      if (!built.ok || built.value.kind !== 'input') {
        throw new Error(`${label}: no input: ${JSON.stringify(built)}`);
      }
      return built.value.input;
    };
    // S19 R5, R16: the old door's unidentified-rare and Unidentified Magic Ring copies are priced by one exact search.
    const unidentifiedCopies: readonly [string, string, string][] = [
      ['Prismatic Ring', agentErrors().unidentified.request.itemText ?? '', 'rare'],
      [
        'Gold Ring',
        'Item Class: Rings\nRarity: Magic\nGold Ring\n--------\nItem Level: 60\n--------\nUnidentified\n',
        'magic',
      ],
    ];
    for (const [label, text, rarity] of unidentifiedCopies) {
      const input = inputOfText(text, label);
      expect([input.mode, input.fallbackWithoutStats, input.stats], label).toEqual([
        'exact',
        false,
        [],
      ]);
      expect([input.filters.unidentified.value, input.filters.rarity], label).toEqual([
        true,
        rarity,
      ]);
    }
    const inputOf = (name: string) => inputOfText(readFixture(`${TFX}/${name}`), name);
    const waystone = inputOf('waystone-rare.txt');
    expect([waystone.mode, waystone.fallbackWithoutStats]).toEqual(['exact', true]);
    expect(waystone.stats.length).toBeGreaterThan(0);
    const normal = inputOf('ring-normal.txt');
    expect([normal.mode, normal.stats]).toEqual(['exact', []]);
    expect(inputOf('ring-rare.txt').mode).toBe('ladder');
  });

  it('a waystone with property rows and the same waystone without two of them differ in rung0Hash, and every waystone fixture sets the flag exactly when it sends stats, so the unhashed flag never splits one hash', () => {
    const builtOf = (text: string, label: string) => {
      const built = data().buildInput(requestOf(text));
      if (!built.ok || built.value.kind !== 'input') {
        throw new Error(`${label}: no input: ${JSON.stringify(built)}`);
      }
      return built.value;
    };
    const rare = readFixture(`${TFX}/waystone-rare.txt`);
    // The same copy with two of its sent property rows gone; Revives Available stays, an identified copy's tier needs it.
    const fewer = rare.replace(/^(Pack Size|Waystone Drop Chance):.*\n/gm, '');
    const many = builtOf(rare, 'waystone-rare');
    const few = builtOf(fewer, 'waystone-rare with fewer rows');
    expect(few.input.stats.length).toBeLessThan(many.input.stats.length);
    expect(few.rung0Hash).not.toBe(many.rung0Hash);

    // The flag is true exactly when the waystone sends a stat row, and the rows are hashed: one hash, one flag.
    const fixtures = [
      'waystone-magic.txt',
      'waystone-normal.txt',
      'waystone-rare.txt',
      'waystone-rare-forsaken-path.txt',
      'waystone-rare-insane-expedition.txt',
      'waystone-rare-unidentified.txt',
      'waystone-rare-unidentified-t1.txt',
    ];
    const flags = new Set<boolean>();
    for (const name of fixtures) {
      const { input } = builtOf(readFixture(`${TFX}/${name}`), name);
      expect(input.fallbackWithoutStats, name).toBe(input.stats.length > 0);
      flags.add(input.fallbackWithoutStats);
    }
    // Both values occur among the fixtures, so the check above is not vacuous.
    expect([flags.has(false), flags.has(true)]).toEqual([true, true]);
  });

  it("the Heavy Belt without a pick answers unique-candidates Headhunter, Waistgate, Zerphi's Genesis, Waistgate is an input, Mageblood is bad-request, the single-base belt is an input", () => {
    const belt = readFixture(`${TFX}/belt-unique-unidentified.txt`);
    expect(data().buildInput(requestOf(belt))).toEqual({
      ok: true,
      value: {
        kind: 'unique-candidates',
        base: 'Heavy Belt',
        names: ['Headhunter', 'Waistgate', "Zerphi's Genesis"],
        rung0Hash: null,
      },
    });
    const waistgate = data().buildInput(requestOf(belt, 'Waistgate'));
    expect(
      waistgate.ok && waistgate.value.kind === 'input' && waistgate.value.input.item.name,
    ).toBe('Waistgate');
    expect(waistgate.ok && waistgate.value.kind === 'input' && waistgate.value.input.mode).toBe(
      'exact',
    );
    expect(data().buildInput(requestOf(belt, 'Mageblood'))).toEqual({
      ok: false,
      error: {
        reason: 'bad-request',
        error:
          'unidUnique "Mageblood" is not one of the uniques of Heavy Belt: Headhunter, Waistgate, Zerphi\'s Genesis',
      },
    });
    const single = data().buildInput(
      requestOf(readFixture(`${TFX}/belt-unique-unidentified-single-base.txt`)),
    );
    expect(single.ok && single.value.kind === 'input' && single.value.input.item.name).toBe(
      "Coward's Legacy",
    );
  });

  // S6 R15, S8 R20, S19 D18 (13.12.2026): the copy is priced by the line of its name in the league's poe.ninja pass.
  describe('a pass line with no exchange tag', () => {
    type PassLine = ReturnType<NonNullable<BuildRequest['passLine']>>;
    /** The copy built against a pass holding `lines` and `other` for any other name; no `lines` = no pass read. */
    const built = (itemText: string, lines?: readonly string[], other: PassLine = 'none') =>
      data().buildInput({
        ...requestOf(itemText),
        ...(lines === undefined
          ? {}
          : { passLine: (name: string) => (lines.includes(name) ? 'line' : other) }),
      });
    /** The outcome as `[mode, exchange record, warnings]`, a refusal as `['refused', its text]`. */
    const seen = (
      itemText: string,
      lines?: readonly string[],
      other?: PassLine,
    ): readonly unknown[] => {
      const out = built(itemText, lines, other);
      if (!out.ok) {
        return ['refused', out.error.error];
      }
      return out.value.kind === 'input'
        ? [out.value.input.mode, out.value.input.exchange, out.value.warnings]
        : [out.value.kind];
    };

    it.each([
      { what: 'a lineage support gem', text: LINEAGE, refName: "Ahn's Citadel", stackSize: null },
      { what: 'a rune with no tag', text: RUNE, refName: 'Legacy of Gatecrasher', stackSize: 3 },
      {
        what: 'a gem unknown to EE2',
        text: UNKNOWN_GEM,
        refName: 'Nonesuch Lead',
        stackSize: null,
      },
    ])('$what is priced by its line', ({ text, refName, stackSize }) => {
      expect(seen(text, [refName])).toEqual([
        'exchange',
        { refName, tradeTag: null, stackSize },
        [],
      ]);
    });

    it('a logbook is priced by its line, its area level and every modifier line named as not searched', () => {
      const text = `${LOGBOOK.trimEnd().replace('Item Level: 75', 'Area Level: 75\n--------\nItem Level: 75')}\n--------\n{ Implicit Modifier }\nArea contains a thing no table knows\n`;
      expect(seen(text, ['Expedition Logbook'])).toEqual([
        'exchange',
        { refName: 'Expedition Logbook', tradeTag: null, stackSize: null },
        [
          '3 lines are not in the search, so the price ignores them: property line: Area Level: 75; implicit line: Area contains an Expedition Encounter; implicit line: Area contains a thing no table knows',
        ],
      ]);
    });

    it('a logbook copied with no modifier header takes its exchange tag, and its area level and state are named all the same', () => {
      const plain =
        'Item Class: Expedition Logbooks\nRarity: Normal\nExpedition Logbook\n--------\nArea Level: 75\n--------\nItem Level: 75\n--------\nCorrupted\n';
      expect(seen(plain)).toEqual([
        'exchange',
        { refName: 'Expedition Logbook', tradeTag: 'expedition-logbook', stackSize: null },
        [
          '2 lines are not in the search, so the price ignores them: property line: Area Level: 75; state line: Corrupted',
        ],
      ]);
    });

    it("a corrupted copy, and a gem's level above 1, quality and sockets, are named as not read by the line's price", () => {
      const record = { refName: "Ahn's Citadel", tradeTag: null, stackSize: null };
      const pass = ["Ahn's Citadel"];
      const plain = LINEAGE.trimEnd();
      expect(seen(`${plain}\n--------\nCorrupted\n`, pass)).toEqual([
        'exchange',
        record,
        ['1 line is not in the search, so the price ignores it: state line: Corrupted'],
      ]);
      const raised = `${plain}\n--------\nSupport\nLevel: 2\nQuality: +5% (augmented)\n--------\nSockets: G G\n--------\nTwice Corrupted\n`;
      expect(seen(raised, pass)).toEqual([
        'exchange',
        record,
        [
          '4 lines are not in the search, so the price ignores them: property line: Level: 2; property line: Quality: +5% (augmented); property line: Sockets: G G; state line: Twice Corrupted',
        ],
      ]);
      expect(seen(`${plain}\n--------\nLevel: 1\n`, pass)).toEqual(['exchange', record, []]);
    });

    it('a tagged currency keeps its tag whatever the pass names', () => {
      const orb = readFixture(`${TFX}/exchange-currency-alchemy.txt`);
      expect(built(orb, ['Orb of Alchemy'])).toEqual(built(orb));
    });

    it('a copy with no line, or no pass, is answered as without one: a cut gem and a rune search, a logbook and an unknown name refuse', () => {
      const cut = readFixture(`${TFX}/skill-gem-frost-bomb.txt`);
      for (const text of [cut, LINEAGE, RUNE, LOGBOOK, UNKNOWN_GEM]) {
        expect(built(text, ['Some Other Gem'])).toEqual(built(text));
      }
      expect(seen(cut)).toEqual(['exact', null, []]);
      expect(seen(LINEAGE)).toEqual(['exact', null, []]);
      expect(seen(LOGBOOK)).toEqual(['refused', 'item kind not ported: ExpeditionLogbook']);
      expect(seen(UNKNOWN_GEM)).toEqual(['refused', 'line not read: Nonesuch Lead']);
    });

    it('a cut skill gem and gear wait for no pass: poe.ninja has no overview of either', () => {
      const texts = ['skill-gem-frost-bomb.txt', 'ring-normal.txt', 'ring-rare.txt'].map((name) =>
        readFixture(`${TFX}/${name}`),
      );
      for (const text of texts) {
        for (const state of ['downloading', 'incomplete'] as const) {
          expect(built(text, [], state)).toEqual(built(text));
        }
      }
    });

    it('a pass under way is asked alone; an incomplete one after the search of a copy that has one, alone for one that has none', () => {
      for (const text of [LINEAGE, RUNE, LOGBOOK, UNKNOWN_GEM]) {
        expect(seen(text, [], 'downloading')[0]).toBe('exchange');
      }
      expect(seen(LOGBOOK, [], 'incomplete')[0]).toBe('exchange');
      expect(seen(UNKNOWN_GEM, [], 'incomplete')[0]).toBe('exchange');
      for (const [text, refName] of [
        [LINEAGE, "Ahn's Citadel"],
        [RUNE, 'Legacy of Gatecrasher'],
      ] as const) {
        const alone = built(text);
        const byPass = built(text, [refName]);
        expect(built(text, [], 'incomplete')).toEqual({
          ok: true,
          value: {
            ...(alone.ok ? alone.value : {}),
            ifNoMarket:
              byPass.ok && byPass.value.kind === 'input'
                ? {
                    input: byPass.value.input,
                    rung0Hash: byPass.value.rung0Hash,
                    warnings: byPass.value.warnings,
                  }
                : null,
          },
        });
      }
    });

    it('gear is never priced by a line of its name, and a name EE2 cannot read only on a currency or gem copy', () => {
      for (const name of ['ring-normal.txt', 'ring-rare.txt']) {
        const ring = readFixture(`${TFX}/${name}`);
        const plate = ring.split(/\r?\n/).slice(2, 4);
        expect(built(ring, plate), name).toEqual(built(ring));
      }
      const odd = UNKNOWN_GEM.replace('Rarity: Gem', 'Rarity: Normal');
      expect(seen(odd, ['Nonesuch Lead'])).toEqual(['refused', 'line not read: Nonesuch Lead']);
    });
  });
});
