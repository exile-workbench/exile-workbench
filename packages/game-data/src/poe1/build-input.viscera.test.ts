// @layer module. S23 R10a, AC8a (09.12.2026): a copied Viscera (3.30, rarity-less, one modifier) is searched as APT
// searches it, by its slot's trade category and its modifier, at 0 poe.ninja reads; before 3.30's APT support it
// refused not-ported.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GameData } from '../create-game-data.ts';
import { itemText, loadPoe1GameData } from './apt-core.testkit.ts';

const league = LeagueIdSchema.parse('Covens');
const trade = { collapse: 'api', currency: null, listed: null } as const;

describe('PoE1 Viscera', () => {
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

  it('a Viscera copy is an exact input over its slot category and its modifier, and its body searches viscera.arm with that stat at the rolled value', () => {
    const out = data().buildInput({
      itemText: itemText('16-viscera'),
      unidUnique: null,
      league,
      trade,
    });
    if (!out.ok || out.value.kind !== 'input') {
      throw new Error(`no input: ${JSON.stringify(out)}`);
    }
    const { input } = out.value;
    expect({
      mode: input.mode,
      baseType: input.item.baseType,
      category: input.item.category,
      itemClass: input.item.itemClass,
      exchange: input.exchange,
      stats: input.stats.map((s) => [s.text, s.roll?.min ?? null, s.disabled]),
    }).toEqual({
      mode: 'exact',
      baseType: 'Viscera',
      category: 'Upper Limb Viscera',
      itemClass: 'Viscera',
      exchange: null,
      stats: [['#% increased Strength', 5, false]],
    });
    const body = data().poe1?.request(input, input.stats);
    if (body?.ok !== true) {
      throw new Error(`no body: ${JSON.stringify(body)}`);
    }
    expect(body.value.body).toMatchObject({
      query: {
        status: { option: 'securable' },
        filters: { type_filters: { filters: { category: { option: 'viscera.arm' } } } },
        stats: [{ type: 'and', filters: [{ value: { min: 5 }, disabled: false }] }],
      },
    });
  });

  it('a Viscera whose modifier line ends in the game\'s " (implicit)" mark reads that stat as the bare copy does (apt/0014)', () => {
    const marked = itemText('16-viscera').replace('Strength\n', 'Strength (implicit)\n');
    const out = data().buildInput({ itemText: marked, unidUnique: null, league, trade });
    expect(marked).not.toBe(itemText('16-viscera'));
    expect(
      out.ok && out.value.kind === 'input' ? out.value.input.stats.map((s) => s.text) : out,
    ).toEqual(['#% increased Strength']);
  });

  it.each([
    [
      'a modifier line APT knows no stat for',
      '5(4-6)% increased Strength',
      '5(4-6)% more Wickerman Mirth',
    ],
    ['a modifier header with no stat line', '5(4-6)% increased Strength\n', ''],
  ])(
    'a Viscera with %s is refused not-ported, never searched by its slot alone',
    (_case, from, to) => {
      const text = itemText('16-viscera').replace(from, to);
      expect(text).not.toBe(itemText('16-viscera'));
      expect(data().buildInput({ itemText: text, unidUnique: null, league, trade })).toEqual({
        ok: false,
        error: { reason: 'not-ported', error: 'Viscera modifier not read' },
      });
    },
  );
});
