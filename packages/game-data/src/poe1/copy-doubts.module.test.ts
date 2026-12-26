// @layer module. S23 R37, AC31: the price check's copy doubts over the real readers. A whole PoE1 copy that ends on any
// suffix PoB knows is never called cut, read by APT or not; a line cut inside a text APT knows is; every outcome of both
// games names the other game's copy, and no whole copy of its own game is doubted.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GameData } from '../create-game-data.ts';
import { copyDoubts } from '../rung0/copy-doubts.ts';
import { itemText, loadPoe1GameData, readPackage } from './apt-core.testkit.ts';
import { DIR, plainOf } from './listing-rows.testkit.ts';

const league = LeagueIdSchema.parse('Covens');
const trade = { collapse: 'api', currency: null, listed: null } as const;
const SUFFIX_FILES = [
  'ModExplicit',
  'ModJewel',
  'ModJewelAbyss',
  'ModJewelCluster',
  'ModFlask',
  'ModDelve',
  'ModItemExclusive',
  'ModMaster',
  'ModVeiled',
] as const;
const SUFFIX = /type = "Suffix", affix = "[^"]*", ((?:"(?:[^"\\]|\\.)*", )+)statOrder/gu;
const BASES = [
  ['Boots', 'Two-Toned Boots'],
  ['Rings', 'Two-Stone Ring'],
  ['Bows', 'Spine Bow'],
] as const;

/** Each suffix text of PoB's tables once, its range written as an advanced copy does: `+8(8-12) to Strength`. */
const suffixTexts = (): string[] => [
  ...new Set(
    SUFFIX_FILES.flatMap((file) =>
      [...(readPackage(`../../vendor/pob1/src/Data/${file}.lua`) ?? '').matchAll(SUFFIX)].map(
        (row) =>
          [...(row[1] ?? '').matchAll(/"((?:[^"\\]|\\.)*)"/gu)]
            .map((text) => (text[1] ?? '').replaceAll(/\((-?[\d.]+)-(-?[\d.]+)\)/gu, '$1($1-$2)'))
            .join('\n'),
      ),
    ),
  ),
];

describe('the doubts of a PoE1 copy', () => {
  let gameData: GameData | undefined;
  beforeAll(async () => {
    gameData = await loadPoe1GameData();
  });
  const rare = itemText('11-rare').replaceAll('\r\n', '\n');
  const asked = (text: string) => {
    const out = gameData?.buildInput({
      itemText: text,
      unidUnique: null,
      league,
      trade,
      allowPartial: true,
    });
    return out?.ok === true && out.value.kind === 'input' ? out.value : null;
  };
  const endingOn = (text: string, [itemClass, base]: readonly [string, string]): string =>
    `${rare.slice(0, rare.indexOf('{ Suffix'))}{ Suffix Modifier "of Testing" (Tier: 1) }\n${text}`
      .replace('Boots', itemClass)
      .replace('Two-Toned Boots', base);

  it('no whole rare ending on a suffix of PoB is partial, on any base; some of them APT does not read', () => {
    const texts = suffixTexts();
    expect(texts.length).toBeGreaterThan(900);
    const seen = texts.map((text, i) => {
      const price = asked(endingOn(text, BASES[i % BASES.length] ?? BASES[0]));
      return {
        text,
        read: price !== null,
        unread: price?.warnings.length !== 0,
        partial: price?.partial,
      };
    });
    expect(seen.filter((one) => !one.read)).toEqual([]);
    expect(seen.filter((one) => one.unread).length).toBeGreaterThan(20);
    expect(seen.filter((one) => one.partial !== undefined).map((one) => one.text)).toEqual([]);
    // Every one APT does not read, on every base.
    for (const { text } of seen.filter((one) => one.unread)) {
      for (const base of BASES) {
        expect(asked(endingOn(text, base))?.partial, text).toBeUndefined();
      }
    }
  });

  it.each([
    '+45% to Fi',
    '+45(42-45)% to Fire Resi',
    '+45(42-4',
    'Regenerate 3% of Life per sec',
    '30% increased Movement Spe',
  ])('a copy cut inside a line APT knows is partial: %s', (line) => {
    const price = asked(endingOn(line, BASES[0]));
    expect(price?.partial?.warnings[0]).toMatch(/^The last line of this copy could not be read/u);
  });

  it('a PoE2 gem is partial in PoE1 too, though it is searched by its name', () => {
    const gem = itemText('08-gem').replaceAll('\r\n', '\n');
    const poe2 = gem.replace(/Requirements:\nLevel: 70[^-]*/u, 'Requires: Level 70, 155 Str\n');
    expect(poe2).toContain('Requires: Level 70');
    expect(asked(gem)?.partial).toBeUndefined();
    expect(asked(poe2)?.partial?.warnings[0]).toContain('Path of Exile 2 item');
  });

  it('every whole PoE1 fixture and listing copy is not partial', () => {
    const names = [
      '01-chaos-orb-stack',
      '02-divination-card',
      '03-unid-unique-resolved',
      '05-unid-rare',
      '06-forbidden-tome',
      '07-mercenary-warrant',
      '08-gem',
      '09-corpse',
      '10-captured-beast',
      '11-rare',
      '12-identified-unique',
      '13-normal-base',
      '16-viscera',
    ] as const;
    for (const name of names) {
      const price = asked(itemText(name));
      expect(price, name).not.toBeNull();
      expect(price?.partial, name).toBeUndefined();
    }
    const rows = [...readFixture(`${DIR}/SOURCE.md`).matchAll(/^\| ([a-z0-9-]+) \| `/gmu)].map(
      (row) => row[1] ?? '',
    );
    expect(rows.length).toBeGreaterThan(30);
    for (const name of rows) {
      expect(copyDoubts(plainOf(name), 'poe1'), name).toEqual([]);
    }
  });
});
