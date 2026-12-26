// @layer module. S39 R17, R19: what a row of the list says beside its price: a few words a label has room for, never the price window's sentences, and the two drawn lists of the overlay's pictures held equal to the module's own answers.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { answered, rowsOf } from './answers.testkit.ts';
import { printedList, visionRigs } from './vision.testkit.ts';

/** The drawn list of the overlay's pictures, and the same with a name of no item and one poe.ninja has no line of. */
const DRAWN: readonly string[] = [
  '1x Ancient Rune of Dueling',
  "2x Artificer's Orb",
  '1x Rune of Vitality',
  "6x Armourer's Scrap",
  '1x Greater Adept Rune',
  '1x Rune of the Blossom',
  '1x Lesser Ward Rune',
  '1x Rune of Foundations',
  '3x Rune of Reach',
  '4x Chaos Orb',
] as const;
/** The user's list of 25.12.2026. */
const DRAWN_GEMS: readonly string[] = [
  'Verisium Pile',
  'Skill: Rain of Blades',
  'Support: Runic Infusion',
  'Support: Runic Extraction',
  'Support: Fist Of Kalguur',
  'Skill: Wardbound Minions',
  'Skill: Voltaic Barrier',
  'Skill: Hollow Shell',
  'Skill: Explosive Transmutation',
  'Skill: Animus Splinters',
] as const;
const DRAWN_GAPS = DRAWN.with(2, '1x Rune of Nowhere').with(6, '1x Ward Rune');

describe('the words of a row', () => {
  const { start, stopAll } = visionRigs();
  afterEach(stopAll);

  it('shows the names with the reason in short words when poe.ninja has no table for the league (R17)', async () => {
    const rig = await start({ pass: 'none' });

    expect(
      rowsOf(await answered(rig, printedList(['1x Rune of Vitality', '3x Rune of Reach']))),
    ).toEqual([
      [1, 'Rune of Vitality', 'no fresh poe.ninja prices'],
      [3, 'Rune of Reach', 'no fresh poe.ninja prices'],
    ]);
  });

  it('a name with no line in a pass that gave up a table says the prices are incomplete, the others are priced', async () => {
    const rig = await start({ pass: 'runes-missing' });

    expect(rowsOf(await answered(rig, printedList(['1x Ward Rune', '1x Rune of Reach'])))).toEqual([
      [1, 'Ward Rune', 'poe.ninja prices are incomplete'],
      [1, 'Rune of Reach', 4],
    ]);
  });

  it('a row holds no sentence: only a barely traded line and a held-back spike say so, in two or three words (R19)', async () => {
    const rig = await start();
    const answer = await answered(rig, printedList(DRAWN_GAPS));

    const notes =
      answer.kind === 'list' ? answer.rows.map(({ item }) => item?.warnings ?? null) : [];
    expect(notes).toEqual([[], [], null, ['thin market'], [], ['after a spike'], [], [], [], []]);
  });

  it('a gem poe.ninja has no line of waits for the trade site with its text, one it prices does not, and the mark says dearer ones may come (R15, R18, R26, AC18)', async () => {
    const rig = await start();
    const answer = await answered(
      rig,
      printedList([
        "Support: Rakiata's Flow",
        'Skill: Rain of Blades',
        'Skill Level 20: Hollow Shell',
        '1x Rune of Reach',
      ]),
    );

    expect(rowsOf(answer)).toEqual([
      [1, "Rakiata's Flow", 400],
      [1, 'Rain of Blades', null],
      [1, 'Hollow Shell', null],
      [1, 'Rune of Reach', 4],
    ]);
    expect(answer).toMatchObject({
      isWhole: true,
      best: { row: 0, mark: 'best of the rows read' },
      unpriced: 2,
    });
    expect(answer.kind === 'list' ? answer.rows.map(({ item }) => item?.ask) : []).toEqual([
      undefined,
      'Item Class: Skill Gems\nRarity: Gem\nRain of Blades\n',
      'Item Class: Skill Gems\nRarity: Gem\nHollow Shell\n--------\nSkill\nLevel: 20\n',
      undefined,
    ]);
    expect(answer.kind === 'list' ? answer.rows.map(({ item }) => item?.floor) : []).toEqual([
      undefined,
      true,
      undefined,
      undefined,
    ]);
    expect(rig.spent.trade).toBe(0);
  });

  it("answers the drawn lists as the overlay's pictures draw them", async () => {
    const rig = await start();
    const recorded = parseJsonText(readFixture('packages/contracts/fixtures/vision-priced.json'));

    expect({
      filled: await answered(rig, printedList(DRAWN)),
      gaps: await answered(rig, printedList(DRAWN_GAPS)),
      gems: await answered(rig, printedList(DRAWN_GEMS)),
    }).toEqual(recorded.ok ? recorded.value : recorded);
  });
});
