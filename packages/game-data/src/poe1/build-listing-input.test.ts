// @layer module. S28 R4a, AC13: each captured PoE1 listing row rebuilds the advanced text of its own plain copy or is
// refused by name; the stripped text equals the plain copy line for line, and the input holds no seller's price.
import { createHash } from 'node:crypto';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { GameData } from '../create-game-data.ts';
import { itemText, loadPoe1GameData, readPackage } from './apt-core.testkit.ts';
import { parsePoe1Row } from './listing-row.ts';
import {
  DIR,
  jsonOf,
  plainOf,
  rawOf,
  rowOf,
  rowTexts,
  sortedLines,
  stripped,
} from './listing-rows.testkit.ts';
import { advancedTextOf } from './listing-text.ts';
import { createModTable } from './mod-affixes.ts';

const league = LeagueIdSchema.parse('Covens');
const { rebuilt, heads } = rowTexts(createModTable(readPackage));
const trade = { collapse: 'api', currency: null, listed: null } as const;

/** `| file | captured as | outcome | original sha | file sha |` of SOURCE.md. */
const SOURCES = readFixture(`${DIR}/SOURCE.md`)
  .split('\n')
  .flatMap((line) => {
    const hit = /^\| ([a-z-]+) \| .* \| `[0-9a-f]{64}` \| `([0-9a-f]{64})` \|$/.exec(line);
    return hit?.[1] === undefined ? [] : [{ name: hit[1], sha: hit[2] }];
  });

/** The rows whose hybrid mod's lines the plain copy parts. */
const LINES_APART = ['hybrid-apart', 'hybrid-apart-weapon', 'supporting-gem'] as const;

/** An advanced copy with the parts the rebuilt text does not hold taken out. */
const plainer = (text: string): string =>
  text
    .replace(/^(\{ [^—\n]*[^—\s]) — [^\n]* \}(\r?)$/gm, '$1 }$2')
    .replace(
      /^\{ (?:Searing Exarch|Eater of Worlds) Implicit Modifier[^\n]* \}/gm,
      '{ Implicit Modifier }',
    )
    .replace(/ — Unscalable Value/g, '');

describe('PoE1 listing input', () => {
  let gameData: GameData | null = null;
  const data = (): GameData => {
    if (gameData === null) {
      throw new Error('no PoE1 game data');
    }
    return gameData;
  };
  beforeAll(async () => {
    gameData = await loadPoe1GameData();
  }, 120_000);

  const outcome = (listing: unknown): string => {
    const out = data().buildListingInput({ listing, league, trade });
    if (!out.ok) {
      return `${out.error.reason}: ${out.error.error}`;
    }
    return out.value.kind === 'input' ? `input ${out.value.input.mode}` : out.value.kind;
  };

  /** A copy's input with an eldritch stat's tag read as an implicit's (rung0Hash hashes the tag), and the body it sends first. */
  const searched = (text: string): unknown => {
    const out = data().buildInput({ itemText: text, unidUnique: null, league, trade });
    if (!out.ok || out.value.kind !== 'input') {
      return out;
    }
    const { input, warnings } = out.value;
    const body = data().poe1?.request(input, input.stats);
    return {
      // A warning names an unread line as its copy reads it: the mark the rebuilt text lacks is left out of both.
      warnings: warnings.map((w) => w.replace(/ — Unscalable Value/g, '')),
      body: body?.ok === true ? body.value.text : body,
      input: {
        ...input,
        stats: input.stats.map((s) => ({ ...s, tag: s.tag === 'eldritch' ? 'implicit' : s.tag })),
      },
    };
  };

  it('each row is the committed, scrubbed file of SOURCE.md and answers its class: a ladder or exact input, or not-ported by name', () => {
    for (const { name, sha } of SOURCES) {
      expect(createHash('sha256').update(rawOf(name)).digest('hex'), name).toBe(sha);
      expect(rowOf(name).listing.account.name, name).toMatch(/^Seller\d+#\d{4}$/);
      expect(rawOf(name), name).not.toMatch(/"(?:whisper|[a-z]+_token)":"(?!fixture)/);
    }
    const refused = (why: string) => `not-ported: PoE1 listing: ${why}`;
    expect(
      Object.fromEntries(SOURCES.map(({ name }) => [name, outcome(jsonOf(rawOf(name)))])),
    ).toEqual({
      'rare-boots': 'input ladder',
      'rare-hybrid': 'input ladder',
      'hybrid-apart': 'input ladder',
      'hybrid-apart-weapon': 'input ladder',
      'crafted-rank-zero': 'input ladder',
      'essence-tier-zero': 'input ladder',
      'supporting-gem': 'input ladder',
      'maelstrom-staff': 'input ladder',
      fractured: 'input ladder',
      crafted: 'input ladder',
      synthesised: 'input ladder',
      eldritch: 'input ladder',
      veiled: 'input ladder',
      shaper: 'input ladder',
      mirrored: 'input ladder',
      'corrupted-rare': 'input ladder',
      'cluster-jewel': 'input ladder',
      'abyss-jewel': 'input ladder',
      'unique-ring': 'input ladder',
      'foulborn-unique': 'input ladder',
      'unique-support-gem': 'input ladder',
      'unique-flask': 'input ladder',
      'unidentified-rare': 'input exact',
      gem: 'input exact',
      beast: 'input exact',
      map: 'input exact',
      'refused-summed': refused('a line summed from two mods'),
      'corrupted-unique': 'input ladder',
      'corrupted-unique-supporting-gem': 'input ladder',
      'vestigial-unique': 'input ladder',
      'negative-roll': 'input ladder',
      'refused-mark-unsaid': refused(
        "a corrupted unique's line that may be marked Unscalable Value (neither the row nor PoB says)",
      ),
      'refused-tier-zero': refused('a tier that reads P0'),
      'refused-out-of-range': refused('a value outside its roll range'),
      'refused-two-numbers': refused('a roll range that reads two numbers'),
      'refused-no-mod': refused('a mod line the row gives no mod for'),
      'refused-heist': refused("the row's implicit hashes and mod lines disagree"),
      'refused-veiled-no-name': refused('a veiled mod with no name'),
      'refused-affix-table': refused(
        'affix "of Radiance": tier 3 is not its place on base Noble Axe',
      ),
    });
  });

  it("a rebuilt text without its headers and ranges holds the plain copy's lines, each once and in its section (line for line but where a hybrid's lines stood apart), the note gone, and the input holds neither the note nor the seller", () => {
    const priced = SOURCES.filter(({ name }) => !name.startsWith('refused-'));
    expect(priced).toHaveLength(30);
    for (const { name } of priced) {
      const back = stripped(rebuilt(rowOf(name)));
      expect(sortedLines(back), name).toEqual(sortedLines(plainOf(name)));
      expect(back === plainOf(name), name).toBe(!LINES_APART.some((apart) => apart === name));
      expect(plainOf(name), name).not.toContain('Note:');
      const out = data().buildListingInput({ listing: rowOf(name), league, trade });
      const written = JSON.stringify(out);
      expect(written, name).not.toContain('~b/o');
      expect(written, name).not.toContain(rowOf(name).listing.account.name);
    }
  });

  it("the headers name each mod's kind, name and tier, the ranges stand behind the rolled numbers, and one hybrid mod's neighbouring lines share a header", () => {
    expect(rebuilt(rowOf('rare-boots'))).toContain('+17(10-24) to maximum Life');
    expect(heads('rare-boots')).toMatch(/\{ Prefix Modifier "Healthy" \(Tier: \d+\) \}/);
    expect(heads('rare-boots')).toMatch(/\{ Suffix Modifier ".+" \(Tier: \d+\) \}/);
    expect(heads('fractured')).toMatch(
      /\{ Fractured (Prefix|Suffix) Modifier ".+" \(Tier: \d+\) \}/,
    );
    expect(heads('crafted')).toContain('{ Master Crafted Prefix Modifier "Upgraded" }');
    expect(heads('veiled')).toContain('{ Prefix Modifier "Vorici\'s Veiled" }');
    expect(heads('eldritch').match(/\{ Implicit Modifier \}/g)).toHaveLength(2);
    expect(heads('corrupted-rare')).toContain('{ Corruption Implicit Modifier }');
    expect(heads('synthesised')).not.toContain('Corruption');
    expect(heads('foulborn-unique')).toContain('{ Foulborn Unique Modifier }');
    expect(heads('unique-ring')).toContain('{ Unique Modifier }');
    expect(heads('vestigial-unique')).toContain('{ Vestigial Implicit Modifier }');
    expect([heads('gem'), heads('beast')]).toEqual(['', '']);
    expect(rebuilt(rowOf('rare-hybrid'))).toMatch(
      /\{ Prefix Modifier "[^"]+" \(Tier: \d+\) \}\n[^{\n-][^\n]*\n[^{\n-]/,
    );
  });

  it("a hybrid mod whose lines the plain copy parts (another mod's line between) stands under one header at its first line's place", () => {
    expect(plainOf('hybrid-apart-weapon')).toMatch(
      /increased Physical Damage\n[^]*Grants 27 Life per Enemy Hit\n\+148 to Accuracy Rating\n/,
    );
    expect(rebuilt(rowOf('hybrid-apart-weapon'))).toContain(
      [
        '{ Prefix Modifier "Conqueror\'s" (Tier: 3) }',
        '57(55-64)% increased Physical Damage',
        '+148(124-149) to Accuracy Rating',
        '{ Prefix Modifier "Gleaming" (Tier: 5) }',
        '',
      ].join('\n'),
    );
    expect(heads('hybrid-apart-weapon').match(/Conqueror's/g)).toHaveLength(1);
  });

  it('a crafted mod of rank 0 and an essence mod of tier 0 are headed with no place, and any other tier 0 refuses', () => {
    expect(heads('crafted-rank-zero')).toContain('{ Master Crafted Suffix Modifier "of Craft" }');
    expect(heads('essence-tier-zero')).toContain('{ Suffix Modifier "of the Essence" }');
    expect(heads('essence-tier-zero')).toContain('{ Master Crafted Prefix Modifier "Upgraded" }');
    const boots = rawOf('rare-boots');
    const zero = boots.replace(/"Healthy","tier":"P\d+"/, '"Healthy","tier":"P0"');
    expect(zero).not.toBe(boots);
    expect(outcome(jsonOf(zero))).toBe('not-ported: PoE1 listing: a tier that reads P0');
  });

  it("a corrupted unique's fixed line is marked Unscalable Value where PoB says its number does not scale or it grants or supports a skill, and a fixed line whose mark nothing says refuses only where the two searches differ", () => {
    const marks = (name: string) =>
      rebuilt(rowOf(name))
        .split('\n')
        .filter((line) => line.endsWith(' — Unscalable Value'));
    expect(marks('corrupted-unique-supporting-gem')).toEqual([
      expect.stringMatching(/^Socketed Gems are Supported by Level 20 .*Vile Toxins Support — /),
    ]);
    // A line that scales is bare, as APT searches it on a corrupted copy: marked, its stat leaves the search.
    const bare = rebuilt(rowOf('corrupted-unique'));
    expect(marks('corrupted-unique')).toEqual([]);
    expect(searched(bare)).toEqual(
      searched(
        bare.replace(/Half of your Strength is added to your Minions/, '$& — Unscalable Value'),
      ),
    );
    expect(searched(bare)).not.toEqual(
      searched(bare.replace(/\+2 to Level of Socketed Minion Gems/, '$& — Unscalable Value')),
    );
  });

  it("a line shown with a minus keeps its range's signs, so its stat is asked from its own roll (Willowgift's -23% Fire Resistance of -30 to -20 in the resistance total, a ring's -6 mana cost of -7 to -6)", () => {
    const rollOf = (name: string, statRef: string) => {
      const out = data().buildListingInput({ listing: rowOf(name), league, trade });
      const stats = out.ok && out.value.kind === 'input' ? out.value.input.stats : [];
      const roll = stats.find((stat) => stat.statRef === statRef)?.roll;
      return [roll?.min, roll?.goodness];
    };
    const manaCost = 'Non-Channelling Skills have +# to Total Mana Cost';
    expect(rollOf('negative-roll', '+#% total Elemental Resistance')).toEqual([52, 0.5]);
    expect(rollOf('essence-tier-zero', manaCost)).toEqual([-7, 1]);
    expect(rebuilt(rowOf('negative-roll'))).toContain('-23(-30--20)% to Fire Resistance');
  });

  it("a blank line inside a section stays in the rebuilt text (Atziri's Reign: its flavour text ends with one)", () => {
    const ring = rowOf('unique-ring');
    const plain = plainOf('unique-ring').replace(
      'ought let go.\n',
      'ought let go.\n\n--------\nCorrupted\n',
    );
    const row = {
      ...ring,
      item: {
        ...ring.item,
        extended: { ...ring.item.extended, text: Buffer.from(plain).toString('base64') },
      },
    };
    expect(plain).toContain('ought let go.\n\n--------\n');
    expect(stripped(rebuilt(row))).toBe(plain);
  });

  it("the listing's own id is excluded from its comparables, the hash is the rebuilt text's, and the plain text alone is refused not-advanced", () => {
    const listing = rowOf('rare-boots');
    const out = data().buildListingInput({ listing, league, trade });
    const textInput = (text: string) =>
      data().buildInput({ itemText: text, unidUnique: null, league, trade });
    const fromText = textInput(rebuilt(listing));
    if (!out.ok || out.value.kind !== 'input' || !fromText.ok || fromText.value.kind !== 'input') {
      throw new Error('no input');
    }
    expect(out.value.input.excludeListingIds).toEqual([Reflect.get(listing, 'id')]);
    expect(out.value.rung0Hash).toBe(fromText.value.rung0Hash);
    const alone = textInput(plainOf('rare-boots'));
    expect(alone.ok ? null : alone.error.reason).toBe('not-advanced');
  });

  it('a row with no text, a text that is not base64 or not UTF-8, or one over 65536 characters is bad-request, and a row that is no listing not-ported', () => {
    const row = rowOf('rare-boots');
    const withExtended = (extended: unknown) => ({ ...row, item: { ...row.item, extended } });
    const texts: readonly unknown[] = [
      undefined,
      '',
      'not base64!',
      Buffer.from([0xff, 0xfe, 0x41]).toString('base64'),
      Buffer.from('a'.repeat(49_153)).toString('base64'),
      7,
    ];
    const answers = texts.map((text) => outcome(withExtended({ ...row.item.extended, text })));
    expect([...answers, outcome(withExtended(undefined))]).toEqual(
      [...texts, undefined].map(() => 'bad-request: PoE1 listing: no readable item text'),
    );
    expect(outcome({})).toBe('not-ported: PoE1 listing: the row is no trade listing');
  });

  it('a line no mod object describes, and an affix whose name, range, level, tier, side, base or item level PoB1 does not hold, each refuse not-ported', () => {
    const raw = rawOf('rare-boots');
    const row = 'no row of its name, side, level and ranges in the PoE1 table';
    const variants: readonly (readonly [string, string, string])[] = [
      ['"+17 to maximum Life"', '"+18 to maximum Life"', 'no section of exactly the explicit'],
      ['"Healthy"', '"Hearty"', `affix "Hearty": ${row}`],
      ['{"min":"10","max":"24"}', '{"min":"10","max":"25"}', `affix "Healthy": ${row}`],
      ['"Healthy","tier":"P', '"Healthy","tier":"S', `affix "Healthy": ${row}`],
      ['"Healthy","tier":"P', '"Healthy","tier":"P1', 'affix "Healthy": tier 1'],
      [
        '"level":5,"magnitudes":[{"min":"10"',
        '"level":6,"magnitudes":[{"min":"10"',
        'affix "Healthy": no row',
      ],
      ['"ilvl":52', '"ilvl":4', "is over the item's"],
      [
        '"baseType":"Wyrmscale Boots"',
        '"baseType":"Coral Ring"',
        'does not roll on base Coral Ring',
      ],
      [
        '"baseType":"Wyrmscale Boots"',
        '"baseType":"Expedition Logbook"',
        'base Expedition Logbook is not in the PoE1 table',
      ],
    ];
    for (const [from, to, why] of variants) {
      const text = raw.replace(from, to);
      expect(text, why).not.toBe(raw);
      const answer = outcome(jsonOf(text));
      expect(answer, why).toContain('not-ported: PoE1 listing: ');
      expect(answer, why).toContain(why);
    }
    const withText = (text: string) => ({
      ...rowOf('rare-boots'),
      item: {
        ...rowOf('rare-boots').item,
        extended: { text: Buffer.from(text).toString('base64') },
      },
    });
    const plain = plainOf('rare-boots');
    // APT scales a catalysed copy's values through `% Increased` headers the plain copy lacks.
    expect(
      outcome(
        withText(
          plain.replace(
            'Armour: 127',
            'Quality (Life and Mana Modifiers): +20% (augmented)\nArmour: 127',
          ),
        ),
      ),
    ).toBe('not-ported: PoE1 listing: catalyst quality');
    const shaper = rawOf('shaper').replaceAll(
      '30% increased Elemental Damage with Attack Skills',
      '30% increased Spell Damage',
    );
    const text = /"text":"([^"]+)"/.exec(shaper)?.[1] ?? '';
    const other = Buffer.from(text, 'base64')
      .toString('utf8')
      .replace('30% increased Elemental Damage with Attack Skills', '30% increased Spell Damage');
    expect(outcome(jsonOf(shaper.replace(text, Buffer.from(other).toString('base64'))))).toBe(
      "not-ported: PoE1 listing: an implicit that is not base Primal Arrow Quiver's own",
    );
    const parsed = parsePoe1Row(rowOf('rare-boots'));
    const unread = parsed.ok
      ? advancedTextOf(
          parsed.value,
          createModTable(() => null),
        )
      : null;
    expect(unread?.ok === false ? unread.error : null).toContain(
      'the PoE1 affix table is unreadable',
    );
  });

  it("a roll range whose ends differ in sign refuses the row, shown inside or outside the range's magnitude (Ventor's Gamble: +(-40-40)% Item Rarity, +(-25-50)% Fire Resistance)", () => {
    const raw = rawOf('unique-ring');
    const mixed = 'not-ported: PoE1 listing: a roll range whose ends differ in sign';
    const variants: readonly (readonly [string, string])[] = [
      ['{"min":"10","max":"15"}', '{"min":"-40","max":"40"}'],
      ['{"min":"15","max":"25"}', '{"min":"-25","max":"50"}'],
    ];
    for (const [from, to] of variants) {
      const text = raw.replace(from, to);
      expect(text, to).not.toBe(raw);
      expect(outcome(jsonOf(text)), to).toBe(mixed);
    }
    expect(outcome(jsonOf(raw))).toBe('input ladder');
  });

  it("the row's hashes cover its mod lines one for one, each line's stat is its affix row's, and one mod's lines name one affix", () => {
    const boots = rawOf('rare-boots');
    const disagree = (domain: string) =>
      `not-ported: PoE1 listing: the row's ${domain} hashes and mod lines disagree`;
    const variants: readonly (readonly [string, string, string])[] = [
      [
        '["explicit.stat_3299347043",[0]]',
        '["explicit.stat_4052037485",[0]]',
        disagree('explicit'),
      ],
      [',["explicit.stat_2250533757",[1]]', '', disagree('explicit')],
      ['"hashes":{', '"hashes":{"implicit":[["implicit.stat_1",[0]]],', disagree('implicit')],
    ];
    for (const [from, to, why] of variants) {
      const text = boots.replace(from, to);
      expect(text, to).not.toBe(boots);
      expect(outcome(jsonOf(text)), to).toBe(why);
    }
    const hybrid = rawOf('rare-hybrid');
    const twoNames = hybrid.replace(
      '"name":"Monk\'s","tier":"P2","level":30,"magnitudes":[{"min":"18"',
      '"name":"Hale","tier":"P2","level":30,"magnitudes":[{"min":"18"',
    );
    expect(twoNames).not.toBe(hybrid);
    expect(outcome(jsonOf(twoNames))).toBe(
      'not-ported: PoE1 listing: a mod whose lines name two affixes',
    );
  });

  it('what the rebuilt text leaves out of an advanced copy changes no PricingInput over the old corpus and the item copies: tags, the Unscalable Value mark and an eldritch implicit (its tag alone)', () => {
    const corpus = parseJson(
      readFixture('packages/game-data/test/fixtures/poe1/rung0.json'),
      z.looseObject({ cases: z.array(z.looseObject({ text: z.string() })) }),
      'rung0.json',
    );
    const copies = (corpus.ok ? corpus.value.cases : []).map((c) => c.text);
    // A corrupted unique is the one class the mark decides and the listing refuses; a catalysed copy's values are unscaled.
    const compared = [...copies, itemText('11-rare'), itemText('12-identified-unique')].filter(
      (t) =>
        plainer(t) !== t &&
        !t.includes('% Increased }') &&
        !(t.includes('Rarity: Unique') && t.includes('Corrupted')),
    );
    expect(compared.length).toBeGreaterThan(150);
    for (const text of compared) {
      expect(searched(plainer(text)), text).toEqual(searched(text));
    }
  });
});
