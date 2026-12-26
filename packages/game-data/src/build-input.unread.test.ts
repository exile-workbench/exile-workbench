// @layer module. S6 R15: a copy with a section EE2 did not read is line-not-read naming its first line, and no section EE2 reads or skips by design (note, flavour, help, state, requirements) refuses a copy that prices.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle and lists the corpus folder, which readFixture cannot
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJsonText } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureEe2CoreBundle } from '../build/ensure-bundle.ts';
import type { BuildRequest } from './build-input.ts';
import { createGameData, type GameData } from './create-game-data.ts';

const FOLDER = 'packages/game-data/test/fixtures/poe2';
const RING = `${FOLDER}/tfx/ring-rare.txt`;
const HEAD = 'Item Class: Rings\nRarity: Rare\nDoom Knot\nRuby Ring\n--------\nItem Level: 81\n';
const EXPLICIT =
  '--------\n{ Prefix Modifier "Sanguine" (Tier: 3) — Life }\n+64(60-69) to maximum Life\n';
// The copies EE2 answers a parse error for today (item.unknown): line-not-read before this check existed. EE2
// aa52f640 (D-EE2-11) drops the bases Wyrm Quarterstaff, Ultra Greatsword and Armoured Cap and the gem Elemental
// Armament III from its items table, so the four pre-1.0 copies on them join.
const PARSE_ERRORS = [
  'items/spec-hand-quarterstaff-physical.txt',
  'items/spec-hand-two-hand-sword-corrupted-low-quality.txt',
  'items/spec-hand-unique-unknown.txt',
  'tfx/helmet-unique-unidentified-no-implicit.txt',
  'tfx/quest-vial-of-sacred-water.txt',
  'tfx/ring-unique-unknown.txt',
  'tfx/support-gem-elemental-armament.txt',
] as const;

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

const requestOf = (
  itemText: string,
  opt: Pick<BuildRequest, 'allowPartial'> = {},
): BuildRequest => ({
  itemText,
  unidUnique: null,
  league: LeagueIdSchema.parse('Standard'),
  trade: { collapse: 'api', currency: null, listed: null },
  ...opt,
});
const PARTIAL = { allowPartial: true } as const;
const LISTING = 'packages/game-data/test/fixtures/poe2/listings/kraken-loop-pearl-ring.fetch.json';

const corpusNames = (): string[] =>
  ['items', 'tfx'].flatMap((dir) =>
    readdirSync(fileURLToPath(new URL(`../test/fixtures/poe2/${dir}/`, import.meta.url)))
      .filter((n) => n.endsWith('.txt'))
      .map((n) => `${dir}/${n}`),
  );

describe('buildInput unread lines', () => {
  let gameData: GameData | null = null;
  const data = (): GameData => {
    if (gameData === null) {
      throw new Error('no game data');
    }
    return gameData;
  };
  const reasonOf = (text: string): string => {
    const built = data().buildInput(requestOf(text));
    return built.ok ? built.value.kind : built.error.reason;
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

  it('a headerless implicit section EE2 skips is line-not-read naming the line, LF and CRLF alike', () => {
    const text = `${HEAD}--------\n+27% to Fire Resistance (implicit)\n${EXPLICIT}`;
    const want = {
      ok: false,
      error: {
        reason: 'line-not-read',
        error: 'line not read: +27% to Fire Resistance (implicit)',
      },
    };
    expect(data().buildInput(requestOf(text))).toEqual(want);
    expect(data().buildInput(requestOf(text.replaceAll('\n', '\r\n')))).toEqual(want);
  });

  it('a 1.0 charm line in its new wording (EE2 aa52f640) maps: increased maximum Charges is explicit.stat_1366840608', () => {
    const old = readFixture(`${FOLDER}/items/spec-game-magic-charm.txt`);
    const text = old.replace('% increased Charges', '% increased maximum Charges');
    expect(text).not.toBe(old);
    const built = data().buildInput(requestOf(text));
    const input = built.ok && built.value.kind === 'input' ? built.value.input : null;
    expect(input?.stats.map((s) => s.tradeIds.join('+'))).toContain('explicit.stat_1366840608');
  });

  // S6 R14 amendment (11.12.2026): a crest shield (Blacksteel Crest Shield: armour 145, energy shield 40 in
  // en/items.ndjson) is a CrestShield, priced, and its defence lines are armour-local (folded into item.armour and
  // item.energy_shield), never the global twins. Since EE2 66029a3d the category enum spells it as the data does (no
  // ee2/0011 mapping needed).
  it('a rare Blacksteel Crest Shield is a priced CrestShield whose armour and energy shield lines are local armour stats', () => {
    const text = [
      'Item Class: Shields',
      'Rarity: Rare',
      'Kraken Guard',
      'Blacksteel Crest Shield',
      '--------',
      'Armour: 205 (augmented)',
      'Energy Shield: 90 (augmented)',
      '--------',
      'Item Level: 79',
      '--------',
      '{ Prefix Modifier "Lacquered" (Tier: 5) — Defences }',
      '+60(52-73) to Armour',
      '{ Prefix Modifier "Shining" (Tier: 5) — Defences }',
      '+50(45-55) to maximum Energy Shield',
      '{ Prefix Modifier "Vigorous" (Tier: 3) — Life }',
      '+176(175-189) to maximum Life',
      '',
    ].join('\n');
    const built = data().buildInput(requestOf(text));
    const input = built.ok && built.value.kind === 'input' ? built.value.input : null;
    expect(built.ok ? built.value.kind : built.error).toBe('input');
    const ids = input?.stats.flatMap((s) => s.tradeIds) ?? [];
    // As armour, EE2 folds the local defence lines into the item's own armour and energy shield filters.
    expect(ids).toEqual(['item.armour', 'item.energy_shield', 'pseudo.pseudo_total_life']);
    expect(ids).not.toContain('explicit.stat_809229260');
    expect(ids).not.toContain('explicit.stat_3489782002');
    expect(JSON.stringify(input)).toContain('"CrestShield"');
  });

  // S6 R15 (13.12.2026): a trap is priced as a weapon. EE2's own rows spell its category TrapTool (275b5aa1), so the
  // kind PORTED holds is that spelling: a trap was "item kind not ported: TrapTool" while the list said Trap.
  it('a rare Lead Trap is a priced TrapTool and its search asks the category of a trap', () => {
    const text = [
      'Item Class: Traps',
      'Rarity: Rare',
      'Doom Knot',
      'Lead Trap',
      '--------',
      'Item Level: 80',
    ].join('\n');
    const built = data().buildInput(requestOf(`${text}\n${EXPLICIT}`));
    expect(built.ok ? built.value.kind : built.error).toBe('input');
    const input = built.ok && built.value.kind === 'input' ? built.value.input : null;
    expect(input?.filters.searchRelaxed?.category).toBe('TrapTool');
  });

  it('every corpus copy that EE2 parses is not line-not-read, and the parse errors still are', () => {
    const names = corpusNames();
    expect(names).toHaveLength(318);
    const refused = names.filter(
      (name) => reasonOf(readFixture(`${FOLDER}/${name}`)) === 'line-not-read',
    );
    expect(refused).toEqual([...PARSE_ERRORS]);
  });

  it('CRLF, blank lines, trailing whitespace on plain lines, extra separators, a note, flavour, help text, Corrupted and requirements do not refuse a ring that prices', () => {
    const ring = readFixture(RING);
    expect(reasonOf(ring)).toBe('input');
    const variants: Record<string, string> = {
      crlf: ring.replaceAll(/\r?\n/g, '\r\n'),
      'blank lines': ring.replace('Item Level: 79\n', 'Item Level: 79\n\n'),
      'trailing whitespace': ring
        .replace('Item Level: 79', 'Item Level: 79  ')
        .replace('Rune Loop', 'Rune Loop '),
      'no final newline': ring.trimEnd(),
      'double separator': ring.replace('--------\nItem Level', '--------\n--------\nItem Level'),
      note: `${ring}--------\nNote: ~price 1 exalted\n`,
      flavour: `${ring}--------\n"A ring of many colours."\n- Someone\n`,
      help: `${ring}--------\nPlace into an allocated Jewel Socket on the Passive Skill Tree.\n`,
      corrupted: `${ring}--------\nCorrupted\n`,
      requirements: ring.replace('Requires: Level 45', 'Requirements:\nLevel: 45\nInt: 10'),
    };
    for (const [edge, text] of Object.entries(variants)) {
      expect(reasonOf(text), edge).toBe('input');
    }
  });

  // helmet-unique-unidentified-no-implicit.txt left this list: its base Armoured Cap is gone at EE2 aa52f640 (D-EE2-11).
  it('an unidentified waystone prices as before', () => {
    for (const name of ['waystone-rare-unidentified.txt']) {
      expect(reasonOf(readFixture(`${FOLDER}/tfx/${name}`)), name).toBe('input');
    }
  });

  it('a copy with 25000 headerless modifier sections is line-not-read naming the first section past the cap of 8', () => {
    const sections = Array.from(
      { length: 25_000 },
      (_, i) => `--------\n+${String(i + 1)} to Strength (implicit)\n`,
    );
    expect(data().buildInput(requestOf(`${HEAD}${sections.join('')}${EXPLICIT}`))).toEqual({
      ok: false,
      error: { reason: 'line-not-read', error: 'line not read: +9 to Strength (implicit)' },
    });
  });

  it('a headerless added-rune section EE2 skips does not refuse a ring that prices', () => {
    const ring = readFixture(RING);
    expect(reasonOf(`${ring}--------\n+10% to Fire Resistance (added rune)\n`)).toBe('input');
  });

  // Release-day rehearsal (PoE2 1.0, our EE2 data pinned before it): synthetic copies, since no 1.0 copy exists yet.
  describe('a copy from a client newer than our data', () => {
    const NEW_SUFFIX =
      '{ Suffix Modifier "of Conquest" (Tier: 1) — Attribute }\n+3 to Level of all Conquest Skills';

    // (S6 R15): priced on the known lines, the line named.
    it('one unknown modifier line beside known ones prices partial, naming the line and its type', () => {
      const ring = readFixture(RING);
      const text = ring.replace(
        '{ Suffix Modifier "of the Penguin"',
        `${NEW_SUFFIX}\n{ Suffix Modifier "of the Penguin"`,
      );

      const built = data().buildInput(requestOf(text, PARTIAL));
      const plain = data().buildInput(requestOf(ring, PARTIAL));
      if (!built.ok || built.value.kind !== 'input' || !plain.ok || plain.value.kind !== 'input') {
        throw new Error('not priced');
      }
      const warning =
        '1 line is not in the search, so the price ignores it: explicit line: +3 to Level of all Conquest Skills';
      expect(built.value.partial).toEqual({
        warnings: [warning],
        refused: 'unmapped lines: explicit line: +3 to Level of all Conquest Skills',
      });
      expect(built.value.warnings).toEqual([warning]);
      // The search is the plain copy's; the hash is its own, so no cache row or flight is shared with a full copy.
      expect(built.value.input.stats).toEqual(plain.value.input.stats);
      expect(plain.value.partial).toBeUndefined();
      expect(built.value.rung0Hash).not.toBe(plain.value.rung0Hash);
    });

    // Review C1, C2: only the caller that opts in (the user's price check) gets a partial; every other refuses as on main.
    it('without allowPartial the same copy refuses unmapped-lines exactly as before, and so does a listing with such a line (market watch)', () => {
      const ring = readFixture(RING);
      const refused = {
        ok: false,
        error: {
          reason: 'unmapped-lines',
          error: 'unmapped lines: explicit line: +3 to Level of all Conquest Skills',
        },
      };
      const text = ring.replace(
        '{ Suffix Modifier "of the Penguin"',
        `${NEW_SUFFIX}\n{ Suffix Modifier "of the Penguin"`,
      );
      expect(data().buildInput(requestOf(text))).toEqual(refused);

      const unknownMod = {
        description: '+3 to Level of all Conquest Skills',
        domain: 'explicit',
        hash: 'stat.explicit.stat_1',
        mods: [
          { name: 'of Conquest', tier: 'S1', level: 75, magnitudes: [{ min: '3', max: '3' }] },
        ],
      };
      const listing = readFixture(LISTING).replace(
        '"explicitMods":[',
        `"explicitMods":[${JSON.stringify(unknownMod)},`,
      );
      const parsed = parseJsonText(listing);
      if (!parsed.ok) {
        throw new Error(parsed.error);
      }
      const fromListing = data().buildListingInput({
        listing: parsed.value,
        league: LeagueIdSchema.parse('Standard'),
        trade: { collapse: 'api', currency: null, listed: null },
      });
      expect(fromListing.ok ? 'priced' : fromListing.error.reason).toBe('unmapped-lines');
    });

    // Review W2: one known stat is too thin a search to price on; two are the least.
    it('with allowPartial a copy whose ladder keeps one known stat refuses unmapped-lines, one that keeps two prices partial', () => {
      const head =
        'Item Class: Rings\nRarity: Rare\nRune Loop\nPrismatic Ring\n--------\nItem Level: 79\n--------\n';
      const evasion =
        '{ Prefix Modifier "Vaporous" (Tier: 3) — Defences }\n+143(124-151) to Evasion Rating\n';
      const strength =
        '{ Suffix Modifier "of the Wrestler" (Tier: 7) — Attribute }\n+12(9-12) to Strength\n';
      const one = data().buildInput(requestOf(`${head}${evasion}${NEW_SUFFIX}\n`, PARTIAL));
      const two = data().buildInput(
        requestOf(`${head}${evasion}${strength}${NEW_SUFFIX}\n`, PARTIAL),
      );

      expect(one.ok ? 'priced' : one.error.reason).toBe('unmapped-lines');
      expect(two.ok && two.value.kind === 'input' && two.value.partial !== undefined).toBe(true);
    });

    it('a copy whose only modifier line is unknown still refuses unmapped-lines naming it', () => {
      const text = `Item Class: Rings\nRarity: Rare\nRune Loop\nPrismatic Ring\n--------\nItem Level: 79\n--------\n${NEW_SUFFIX}\n`;

      expect(data().buildInput(requestOf(text, PARTIAL))).toEqual({
        ok: false,
        error: {
          reason: 'unmapped-lines',
          error: 'unmapped lines: explicit line: +3 to Level of all Conquest Skills',
        },
      });
    });

    // The five corpus copies the 1.0 re-pin (EE2 aa52f640) turned unmapped-lines: the corpus records them refused
    // (no opt-in); the user's price check prices each explicit one partial, an enchant line is no modifier and refuses.
    it('with allowPartial the four pre-1.0 explicit lines price partial without that line, the amulet enchant still refuses', () => {
      const answerOf = (name: string): string => {
        const built = data().buildInput(requestOf(readFixture(`${FOLDER}/items/${name}`), PARTIAL));
        if (!built.ok) {
          return `refused ${built.error.error}`;
        }
        if (built.value.kind !== 'input') {
          return built.value.kind;
        }
        const { partial } = built.value;
        return partial === undefined ? 'full' : `partial ${partial.refused}`;
      };
      const charges = 'partial unmapped lines: explicit line: 51(47-54)% increased Charges';
      expect(answerOf('amulet-e6a829605f59.txt')).toBe(
        'refused unmapped lines: enchant line: Allocates Serrated Edges',
      );
      expect(answerOf('jewel-800559d21386.txt')).toBe(
        'partial unmapped lines: explicit line: 13(10-15)% increased Crossbow Reload Speed',
      );
      expect(answerOf('spec-game-magic-charm.txt')).toBe(charges);
      expect(answerOf('spec-hand-magic-charm-quality-23.txt')).toBe(charges);
      expect(answerOf('spec-hand-rare-quiver.txt')).toBe(
        'partial unmapped lines: explicit line: +52(41-60)% Surpassing chance to fire an additional Arrow',
      );
      expect(
        data().buildInput(requestOf(readFixture(`${FOLDER}/items/jewel-800559d21386.txt`))).ok,
      ).toBe(false);
    });

    it('an unknown base type refuses line-not-read naming the base line', () => {
      const text = readFixture(RING).replace('Prismatic Ring', 'Conqueror Ring');

      expect(data().buildInput(requestOf(text))).toEqual({
        ok: false,
        error: { reason: 'line-not-read', error: 'line not read: Conqueror Ring' },
      });
    });

    it('an unknown item class line on a known base prices in the category the base decides', () => {
      const ring = readFixture(RING);
      const categoryOf = (text: string): string | null => {
        const built = data().buildInput(requestOf(text));
        return built.ok && built.value.kind === 'input'
          ? (built.value.input.item.category ?? null)
          : null;
      };

      expect(categoryOf(ring.replace('Item Class: Rings', 'Item Class: Talismans'))).toBe(
        categoryOf(ring),
      );
      expect(categoryOf(ring)).not.toBeNull();
    });
  });

  it('a currency or gem copy, whose rarity EE2 reads no modifier of, is not line-not-read for a headerless implicit section', () => {
    const extra = '--------\n+27% to Fire Resistance (implicit)\n';
    const alchemy = readFixture(`${FOLDER}/tfx/exchange-currency-alchemy.txt`);
    const gem = readFixture(`${FOLDER}/tfx/skill-gem-frost-bomb.txt`);
    expect(reasonOf(`${alchemy}${extra}`)).toBe('input');
    expect(reasonOf(`${gem}${extra}`)).toBe('input');
  });
});
