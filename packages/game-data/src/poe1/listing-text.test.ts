// @layer unit. S28 R4a: each implicit of a listed item is headed by its own flag (advancedTextOf), on variants of captured rows.
import { describe, expect, it } from 'vitest';
import { readPackage } from './apt-core.testkit.ts';
import { plainOf, rowOf, rowTexts } from './listing-rows.testkit.ts';
import { createModTable } from './mod-affixes.ts';

const { rebuilt } = rowTexts(createModTable(readPackage));
const base64 = (text: string): string => Buffer.from(text).toString('base64');

/** Each implicit's header and its line's first words. */
const implicits = (text: string): readonly (readonly (string | undefined)[])[] =>
  [...text.matchAll(/^\{ ((?:\w+ )*Implicit Modifier) \}\n(\S+ \S+)/gm)].map((m) => [m[1], m[2]]);

const VESTIGIAL = {
  description: '5% increased Movement Speed',
  hash: 'stat.implicit.stat_2250533757',
  domain: 'implicit',
  mods: [{ level: 1, magnitudes: [{ min: '5', max: '5' }] }],
  flags: { vestigial: true },
} as const;

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

describe('PoE1 listing implicits', () => {
  it("a corrupted item's vestigial implicit is headed vestigial, not as its corruption's", () => {
    const row = rowOf('vestigial-unique');
    const { extended } = row.item;
    const text = base64(`${plainOf('vestigial-unique')}--------\nCorrupted\n`);
    expect(
      implicits(
        rebuilt({
          ...row,
          item: { ...row.item, corrupted: true, extended: { ...extended, text } },
        }),
      ),
    ).toEqual([['Vestigial Implicit Modifier', '10% chance']]);
  });

  it("a vestigial implicit beside the base's own leaves the base's headed as its own", () => {
    const row = rowOf('unique-ring');
    const own = listOf(row.item['implicitMods']);
    const { extended } = row.item;
    const hashes: unknown = Reflect.get(extended, 'hashes');
    if (own.length === 0 || typeof hashes !== 'object' || hashes === null) {
      throw new Error('unique-ring has no implicit');
    }
    const held = listOf(Reflect.get(hashes, 'implicit'));
    const line = String(Reflect.get(Object(own[0]), 'description'));
    const text = base64(
      plainOf('unique-ring').replace(`${line}\n`, `${VESTIGIAL.description}\n${line}\n`),
    );
    const implicit = [...held, ['implicit.stat_2250533757', [1]]];
    const answer = rebuilt({
      ...row,
      item: {
        ...row.item,
        implicitMods: [...own, VESTIGIAL],
        extended: { ...extended, text, hashes: { ...hashes, implicit } },
      },
    });
    expect(implicits(answer)).toEqual([
      ['Vestigial Implicit Modifier', '5% increased'],
      ['Implicit Modifier', line.split(' ').slice(0, 2).join(' ')],
    ]);
  });
});
