// @layer module. S34 R24, S42 R9, R10 (PoE2 1.0): the filters door over the real PoE2 GameData with
// the asks the PoB market sends for a worn unique and its must lines. Asked with no base or with no unique name, EE2
// found no item record and the door refused "line not read", for no base with an empty line.
import type { Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { beforeAll, describe, expect, it } from 'vitest';
import { openPoe2GameData } from '../../../start/game-data.testing.ts';
import { familyView, post, serveFilters } from './filters-door.testing.ts';

const MUST = [
  '+2 to Level of all Spell Skills',
  '50% more Spell Damage',
  '15% increased Cast Speed',
] as const;
const CONST_ROLL = 'filters.hide_const_roll';

describe('the PoB market asks of a worn Earthbound on a Voltaic Staff', () => {
  // One GameData for the file (expensive, read-only).
  const shared: { gameData: Result<GameData, string> | null } = { gameData: null };
  beforeAll(async () => {
    shared.gameData = await openPoe2GameData();
  }, 120_000);

  const ask = async (more: object): Promise<{ status: number; body: unknown }> => {
    if (shared.gameData?.ok !== true) {
      throw new Error('no PoE2 GameData');
    }
    const s = await serveFilters('poe2', shared.gameData.value);
    return post(s, { game: 'poe2', purpose: 'pob upgrades Weapon 1', ...more });
  };
  const mods = { explicit: MUST.map((line) => [line]) };

  it('reads the must lines on the slot base', async () => {
    const must = await ask({ rarity: 'rare', baseType: 'Voltaic Staff', mods });

    expect(must.status).toBe(200);
    expect(familyView(must.body)).toEqual({
      mapped: [
        ['+2 to Level of all Spell Skills', 'explicit.stat_124131830', 'searched'],
        ['50% more Spell Damage', 'explicit.stat_2886964002', 'searched'],
        ['15% increased Cast Speed', 'explicit.stat_2891184298', 'searched'],
      ],
      unmapped: [],
    });
  });

  it('reads the worn unique by its name and base', async () => {
    const explicit = [
      ['100% increased Spell Damage'],
      ['15% increased Cast Speed'],
      ['25% increased Mana Regeneration Rate'],
    ];
    const worn = await ask({
      ...{ rarity: 'unique', name: 'Earthbound', baseType: 'Voltaic Staff' },
      mods: { explicit },
    });

    expect(worn.status).toBe(200);
    expect(familyView(worn.body)).toEqual({
      mapped: [
        ['100% increased Spell Damage', 'explicit.stat_2974417149', CONST_ROLL],
        ['15% increased Cast Speed', 'explicit.stat_2891184298', CONST_ROLL],
        ['25% increased Mana Regeneration Rate', 'explicit.stat_789117908', CONST_ROLL],
      ],
      unmapped: [],
    });
  });

  it('refuses an ask with no base, naming the base line it lacks', async () => {
    expect(await ask({ rarity: 'rare', mods })).toEqual({
      status: 400,
      body: {
        ok: false,
        error: 'bad agent item: the item does not read: line not read: (no base line)',
      },
    });
  });
});
