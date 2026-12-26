// @layer module. S42 R33, AC61: over the real PoE2 item table, the uniques that are no sure price by name.
import { beforeAll, describe, expect, it } from 'vitest';
import { bundledBuildDeps } from './build-deps.testkit.ts';
import type { ItemName } from './item-names.ts';

describe('the uniques of the real table whose lines differ from copy to copy', () => {
  let names: readonly ItemName[] = [];

  beforeAll(async () => {
    names = (await bundledBuildDeps()).itemNames;
  }, 120_000);

  it.each([
    "Atziri's Splendour",
    'Controlled Metamorphosis',
    'Guiding Palm',
    'Mageblood',
    'Sunsplinter',
    'The Adorned',
    'The Vertex',
  ])('%s, which the table does not mark, is one', (name) => {
    expect(names.filter((n) => n.refName === name)).toMatchObject([
      { kind: 'unique', linesVary: true },
    ]);
  });

  it("Runeseeker's Call, which the table marks with both its lines fixed, is none, and a plain unique is none", () => {
    const plain = names.filter(({ refName }) =>
      ["Runeseeker's Call", 'Headhunter'].includes(refName),
    );

    expect(plain.map(({ refName, linesVary }) => [refName, linesVary])).toEqual([
      ['Headhunter', undefined],
      ["Runeseeker's Call", undefined],
    ]);
  });

  it('are these and no other: a new one of the table is judged here first', () => {
    const vary = names.filter(({ linesVary }) => linesVary === true).map((n) => n.refName);

    expect(new Set(vary)).toEqual(
      new Set([
        'Against the Darkness',
        "Atziri's Splendour",
        'Controlled Metamorphosis',
        'Cursecarver',
        'Darkness Enthroned',
        'Flesh Crucible',
        'From Nothing',
        'Grip of Kulemak',
        'Guiding Palm',
        'Heart of the Well',
        'Heroic Tragedy',
        'Loreweave',
        'Mageblood',
        'Mastered Domain',
        'Megalomaniac',
        'Morior Invictus',
        "Pale Sovereign's Demand",
        'Prism of Belief',
        'Rite of Passage',
        'Split Personality',
        'Sunsplinter',
        'The Adorned',
        'The Unborn Lich',
        'The Vertex',
        'Undying Hate',
        'Voices',
      ]),
    );
  });
});
