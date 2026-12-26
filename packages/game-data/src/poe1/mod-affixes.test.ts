// @layer unit. S28 R4a: the PoE1 affix table over the committed data/poe1 tables: a line's stat is its row's, and a
// conqueror's mod rolls on its base by PoB's tag of the row's influence.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readPackage } from './apt-core.testkit.ts';
import { createModTable } from './mod-affixes.ts';

const TABLE = createModTable(readPackage);
const BOOTS = { baseType: 'Wyrmscale Boots', itemLevel: 86 } as const;

describe('PoE1 affix table', () => {
  it("a line's stat no row of the name holds is refused, even with the range of a zero-weight row's other stat, and the site's local stat PoB hashes apart takes the one row stat of its exact range", () => {
    // `EnergyShieldDelay` (`!ring_eyrie`, `!default`) rolls on no base by weight, so it took any line of its range before.
    expect(
      TABLE.affix(
        {
          name: "Redeemer's",
          side: 'P',
          tier: 1,
          level: 68,
          crafted: false,
          lines: [{ statNumber: '3653191834', rolls: [[16, 20]] }],
        },
        { ...BOOTS, influences: [] },
      ),
    ).toEqual({
      ok: false,
      error: `affix "Redeemer's": does not roll on base Wyrmscale Boots`,
    });
    // The site's local physical damage stat (1509134228) is not PoB's trade hash of it (1805374733).
    const wicked = (rolls: readonly (readonly [number, number])[]) =>
      TABLE.affix(
        {
          name: 'Wicked',
          side: 'P',
          tier: null,
          level: 23,
          crafted: false,
          lines: [{ statNumber: '1509134228', rolls }],
        },
        { baseType: 'Siege Axe', itemLevel: 80, influences: [] },
      );
    expect([wicked([[65, 84]]).ok, wicked([[65, 85]]).ok]).toEqual([true, false]);
  });

  it("a conqueror's mod rolls on the base by the PoB tag of the row's influence (TradeQueryRequests.lua: redeemer eyrie, hunter basilisk, warlord adjudicator)", () => {
    const conquerors = [
      ["Redeemer's", 'redeemer', '3653191834'],
      ["Hunter's", 'hunter', '4004298002'],
      ["Warlord's", 'warlord', '1643688236'],
    ] as const;
    const sides = conquerors.map(([name, influence, statNumber]) =>
      TABLE.affix(
        { name, side: 'P', tier: 1, level: 68, crafted: false, lines: [{ statNumber, rolls: [] }] },
        { ...BOOTS, influences: [influence] },
      ),
    );
    expect(sides).toEqual(conquerors.map(() => ({ ok: true, value: 'P' })));
  });

  it("a supporting gem's line, whose site stat is an effect id, takes the row's one stat with no number, its gem level the row's", () => {
    const shaping = (level: number, baseType: string) =>
      TABLE.affix(
        {
          name: 'of Shaping',
          side: 'S',
          tier: null,
          level: 75,
          crafted: false,
          lines: [
            { statNumber: null, rolls: [[level, level]] },
            { statNumber: '210067635', rolls: [[11, 12]] },
          ],
        },
        { baseType, itemLevel: 85, influences: ['shaper'] },
      );
    expect(shaping(20, "Demon's Horn")).toEqual({ ok: true, value: 'S' });
    expect(shaping(19, "Demon's Horn").ok).toBe(false);
    // A bow's row of the same speed names double damage, a stat with a number: no gem line is read as it.
    expect(shaping(20, 'Spine Bow').ok).toBe(false);
  });

  it("the game's base name with a diacritic is PoB's plain one (Maelström Staff)", () => {
    expect(TABLE.ownImplicits('Maelström Staff', ['+25% Chance to Block Attack Damage'])).toBe(
      true,
    );
  });

  it("PoB's word on whether a unique's line scales agrees with the Unscalable Value mark of every line the old corpus's advanced copies hold", () => {
    const corpus = parseJson(
      readFixture('packages/game-data/test/fixtures/poe1/rung0.json'),
      z.looseObject({ cases: z.array(z.looseObject({ text: z.string() })) }),
      'rung0.json',
    );
    const said = (corpus.ok ? corpus.value.cases : [])
      .filter(({ text }) => text.includes('Rarity: Unique') && text.includes('{ Unique Modifier'))
      .flatMap(({ text }) => text.split(/\r?\n/))
      .map((line) => ({
        line,
        marked: line.endsWith(' — Unscalable Value'),
        scales: TABLE.scales(
          line.replace(' — Unscalable Value', '').replace(/\([\d.]+-[\d.]+\)/g, ''),
        ),
      }))
      .filter(({ scales }) => scales !== null);
    expect(said.filter(({ marked, scales }) => marked === scales)).toEqual([]);
    expect(said.filter(({ marked }) => marked).length).toBeGreaterThan(5);
    expect(said.filter(({ marked }) => !marked).length).toBeGreaterThan(200);
    // A line with no number to scale, and one PoB does not hold, say nothing.
    expect([TABLE.scales('Extra gore'), TABLE.scales('Has 7 Moons')]).toEqual([null, null]);
  });
});
