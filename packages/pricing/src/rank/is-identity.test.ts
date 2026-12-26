// @layer unit. S4 R8 / AC11: the PoE2 identity list, each kind of stat answered true or false.
import { describe, expect, it } from 'vitest';
import type { StatFilter } from '../types.ts';
import { isIdentity } from './is-identity.ts';

const statOf = (tradeId: string, statRef: string, tag: string): StatFilter => ({
  tradeIds: [tradeId],
  text: statRef,
  statRef,
  tag,
  roll: null,
  option: null,
  sourceTiers: [],
  hidden: false,
  disabled: false,
});

const SKILL_LEVEL = '+1 to Level of all Projectile Skills';

describe('isIdentity', () => {
  it('an implicit, a corruption enchant, a fractured id and the Level of all Skills line as explicit and as enchant are identity, the same line as a rune, a desecrated id and an anointment are not', () => {
    const stats = [
      statOf('implicit.stat_3299347043', '+# to maximum Life', 'implicit'),
      statOf('enchant.stat_1050105434', '+# to maximum Mana', 'corrupted'),
      statOf('fractured.stat_3299347043', '+# to maximum Life', 'fractured'),
      statOf('explicit.stat_1202301673', SKILL_LEVEL, 'explicit'),
      statOf('enchant.stat_1202301673', SKILL_LEVEL, 'enchant'),
      statOf('rune.stat_1202301673', SKILL_LEVEL, 'rune'),
      statOf('desecrated.stat_3299347043', '+# to maximum Life', 'desecrated'),
      statOf('enchant.stat_2954116742|3', 'Allocates #', 'enchant'),
    ];

    expect(stats.map((stat) => isIdentity(stat))).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('the skill level line matches with and without its sign and only for Skills, and a quality line or an empty id is not identity', () => {
    const stats = [
      statOf('explicit.stat_1', '# to Level of all Spell Skills', 'explicit'),
      statOf('explicit.stat_1', '+3 to Level of all Minion Skills', 'explicit'),
      statOf('explicit.stat_1', '+1 to Level of all Skill Gems', 'explicit'),
      statOf('explicit.stat_1', 'Grants +1 to Level of all Spell Skills', 'explicit'),
      statOf('crafted.stat_1', SKILL_LEVEL, 'crafted'),
      statOf('explicit.stat_1', '+#% to Quality', 'explicit'),
      { ...statOf('x', SKILL_LEVEL, 'explicit'), tradeIds: [] },
    ];

    expect(stats.map((stat) => isIdentity(stat))).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});
