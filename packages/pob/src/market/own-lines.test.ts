// @layer unit. The words of a line against the lines the trade site lists: which id they stand for, and the refusal that names the nearest ones.
import { describe, expect, it } from 'vitest';
import type { SiteLines } from './deps.ts';
import { createLineFinder, wordsOfId, type AskedLine } from './own-lines.ts';

const LINES = [
  ['explicit.stat_1', ['Allies in your Presence have #% increased Attack Speed']],
  ['explicit.stat_2', ['You and Allies in your Presence have #% increased Attack Speed']],
  ['rune.stat_1', ['Allies in your Presence have #% increased Attack Speed']],
  ['explicit.stat_3', ['#% increased Armour']],
  ['explicit.stat_4', ['#% increased Armour (Local)']],
  ['explicit.stat_5', ['# to Accuracy Rating per 25 Strength']],
  ['explicit.stat_6', ['Recover #% of maximum Mana on Kill (Jewel)']],
  ['explicit.stat_7|12', ['Allocates Strike True']],
  ['explicit.stat_8', ['#% Chance to Block']],
  ['explicit.stat_9', ['+#% Chance to Block']],
  ['implicit.stat_10', ['Adds # to # Fire Damage']],
  ['rune.stat_11', ['# to Spirit']],
  ['desecrated.stat_11', ['# to Spirit']],
  ['explicit.stat_12', ['#% increased Experience gain', '#% increased Experience gain in Map']],
] as const;
const listed = (): SiteLines => new Map<string, readonly string[]>(LINES);

const found = (line: string, type?: string): string => {
  const asked: AskedLine = { line, type };
  const id = createLineFinder(listed())(asked);
  return id.ok ? id.value : `${id.error.message} | ${id.error.hint ?? ''}`;
};

describe('the words of a line', () => {
  it.each([
    ['with the sign #', 'Allies in your Presence have #% increased Attack Speed', 'stat_1'],
    ['with a number', 'You and Allies in your Presence have 16% increased Attack Speed', 'stat_2'],
    ['with a range', 'allies in your  presence have 12(10-16)% increased attack speed', 'stat_1'],
    ['over two lines', 'Recover 2% of maximum\nMana on Kill', 'stat_6'],
    ["with the site's note", '20% increased Armour (Local)', 'stat_4'],
    ['with a number of its own', '+7 to Accuracy Rating per 25 Strength', 'stat_5'],
    ['of an option', 'Allocates Strike True', 'stat_7|12'],
    ['told apart by the sign', '+5% Chance to Block', 'stat_9'],
    ['without that sign', '5% Chance to Block', 'stat_8'],
    ['that is one of two for an id', '10% increased Experience gain in Map', 'stat_12'],
  ])('%s are the explicit line', (_, line, id) => {
    expect(found(line)).toBe(`explicit.${id}`);
  });

  it('are the line of the named type, and of the only type there is', () => {
    expect(found('Allies in your Presence have 9% increased Attack Speed', 'rune')).toBe(
      'rune.stat_1',
    );
    expect(found('Adds (3-5) to (7-9) Fire Damage')).toBe('implicit.stat_10');
  });

  it.each([
    [
      '20% increased Armour',
      'fit 2 lines of the trade site. Nothing was searched. | ask by the `id` of the one that is meant, or for any of them in a group of the type count with `value.min` 1: explicit.stat_3 "#% increased Armour"; explicit.stat_4 "#% increased Armour (Local)"',
    ],
    ['30 to Spirit', 'rune.stat_11 "# to Spirit"; desecrated.stat_11 "# to Spirit"'],
  ])('that fit several lines name them: %s', (line, words) => {
    expect(found(line)).toContain(words);
  });

  it.each([
    ['Allies in your Presence have increased Attack Speed', undefined],
    ['You and Alies in your Presence have 16% increased Attack Speed', undefined],
  ])('that fit none name both look-alikes: %s', (line, type) => {
    const said = found(line, type);

    expect(said).toContain(
      `The trade site has no line "${line}". Nothing was searched. | the nearest lines: `,
    );
    expect(said).toContain(
      '"Allies in your Presence have #% increased Attack Speed" (explicit, rune)',
    );
    expect(said).toContain(
      '"You and Allies in your Presence have #% increased Attack Speed" (explicit)',
    );
  });

  it('with another number of the line itself are another line', () => {
    expect(found('7 to Accuracy Rating per 10 Strength')).toContain(
      'the nearest lines: "# to Accuracy Rating per 25 Strength" (explicit)',
    );
  });

  it('of a type the line has not name the types it has', () => {
    expect(found('# to Spirit', 'implicit')).toMatch(
      /has no line "# to Spirit" of the type implicit\..*nearest lines: "# to Spirit" \(rune, desecrated\)/u,
    );
  });
});

describe('an id in words', () => {
  it('has every text of the line, its class and the notes', () => {
    expect(wordsOfId('explicit.stat_12', ['min 3'], listed())).toBe(
      '"#% increased Experience gain" or "#% increased Experience gain in Map" (explicit, min 3)',
    );
  });

  it('that is not listed says so', () => {
    expect(wordsOfId('explicit.stat_0', [], listed())).toBe(
      "explicit.stat_0 (not in Path of Building's list of the site's lines)",
    );
  });
});
