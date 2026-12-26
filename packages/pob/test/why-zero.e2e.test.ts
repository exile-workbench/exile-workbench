// @layer e2e. S41 AC11, R16: why nothing moved, one candidate a reason, through `rank` on the real PoB.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { plain } from './kinds-items.testkit.ts';
import { withPob, type Opened } from './pob.testkit.ts';
import { addGem, changed, loaded, ranked, wear, type Ranked } from './rank.testkit.ts';

const POB_MS = loadScaledMs(120_000);

const SOCKET = 'Jewel 36634';
const jewel = (...lines: readonly string[]) => [wear(SOCKET, plain('Cobalt Jewel', ...lines))];

const askPoe1 = async (pob: Opened) => {
  const id = await changed(pob, await loaded(pob, 'p1-vortex'), [{ kind: 'empty', slot: SOCKET }]);
  return await ranked(pob, id, {
    'as it is': [{ kind: 'anoint', notable: 'Prodigal Perfection' }],
    'not read': jewel('Birds sing'),
    'no model': jewel('Projectiles Return to you'),
    'the other weapon set': [wear('Weapon 1 Swap', plain('Imbued Wand', '+90 to maximum Life'))],
    'at the cap': jewel('+10% to Cold Resistance'),
    'on low life': jewel('30% increased Spell Damage while on Low Life'),
    'a requirement met': jewel('25% reduced Attribute Requirements'),
    'for axes': jewel('10% increased Attack Speed with Axes'),
  });
};

const askPoe2 = async (pob: Opened) =>
  ranked(pob, await loaded(pob, 'p2-made-two-sets'), {
    'a support that fits nothing': [addGem('Whirling Slash', 'Pierce I')],
  });

const zeros = (rows: Ranked): Readonly<Record<string, string>> =>
  Object.fromEntries(
    rows.rows.map(({ name, zero, moved }) => [
      name,
      zero === null
        ? `moved ${moved.map((each) => each.name).join(' ')}`
        : `${zero.code}: ${zero.text}`,
    ]),
  );

describe('why nothing moved', () => {
  let poe1: Ranked;
  let poe2: Ranked;
  beforeAll(async () => {
    [poe1, poe2] = await withPob(async (pob) => [await askPoe1(pob), await askPoe2(pob)] as const);
  }, POB_MS);

  it('gives the reason of each, by the order of T4', () => {
    expect(zeros(poe1)).toEqual({
      'as it is': 'same-as-now: The same as now: the build holds exactly this already',
      'not read':
        'not-read: PoB does not read "Birds sing" of Trial Piece, Cobalt Jewel, so it counts for nothing here. What it is worth is not known',
      'no model':
        'no-model: PoB has no model for "Projectiles Return to you" of Trial Piece, Cobalt Jewel (projectiles that come back and hit again). What it is worth is not known',
      'the other weapon set':
        'slot-gives-nothing: Trial Piece, Imbued Wand in Weapon 1 Swap gives nothing, it belongs to the weapon set the main skill does not run on',
      // A resistance above its cap is an output of its own, so this row is no zero.
      'at the cap': 'moved ColdResistOverCap ColdResistTotal',
      'on low life':
        'condition-off: "30% increased Spell Damage while on Low Life" of Trial Piece, Cobalt Jewel counts only under a condition: Low Life. The config does not count that as true',
      'a requirement met':
        'requirement-met: "25% reduced Attribute Requirements" of Trial Piece, Cobalt Jewel helps with requirements that are met already, to spare: Strength 52, Dexterity 24, Intelligence 242',
      'for axes': 'no-reason-found: No reason found: PoB answers the same for every output',
    });
    expect(zeros(poe2)).toEqual({
      'a support that fits nothing':
        'slot-gives-nothing: Pierce I supports no skill of the skill group 2 (Whirling Slash): it needs a skill of the type Projectile',
    });
  });
});
