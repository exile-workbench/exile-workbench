// @layer unit. What no set may cost unasked: the state of the build with its banner down, and the movement speed.
import { describe, expect, it } from 'vitest';
import { idsIn, nowIn, outfit, textOf, valueIn, type Shop } from './outfit.testkit.ts';

/** The ring with the best score costs 20 fire resistance: with the banner up 35 are to spare, with it down only 10. */
const RINGS = {
  'accessory.ring': {
    bright: { divine: 1, gain: 0.4, fire: -20 },
    brighter: { divine: 2, gain: 0.5, fire: -30 },
    plain: { divine: 1, gain: 0.2, fire: -5 },
  },
} as const satisfies Shop;
const ASKED = {
  ...{ shop: RINGS, banner: true, fire: { total: 110, down: 25 } },
} as const;

describe('a build that counts a planted banner', () => {
  it('has its sets held with the banner down without being asked, and the search goes round those that fall there', async () => {
    const { answer, world } = await outfit({ ...ASKED, ask: { slots: ['Ring 1'], alsoIn: null } });
    const value = valueIn(answer);

    expect(idsIn(value)).toEqual(['best: plain']);
    expect(value.sets[0]?.states[0]?.figures[0]).toEqual({
      what: 'FireResist',
      now: 75,
      after: 75,
    });
    expect(
      world.engine
        .asked()
        .filter((text) => text.startsWith('config'))
        .slice(0, 2),
    ).toEqual([...['config', 'config & plain']]);
    expect(textOf(value)).toContain(
      'This build counts a planted banner (bannerPlanted), so the sets are held in the state with it down too, without being asked. States in `also_in` stand in its place, and an empty list switches it off',
    );
  });

  it('is not held there when the list of states is empty, or names another one', async () => {
    const off = await outfit({ ...ASKED, ask: { slots: ['Ring 1'], alsoIn: [] } });
    const down = { kind: 'config', option: 'other', value: false } as const;
    const other = await outfit({
      ...{ shop: RINGS, banner: true, fire: { total: 110, down: 0 } },
      ask: { slots: ['Ring 1'], alsoIn: [{ name: 'another state', changes: [down] }] },
    });

    expect(idsIn(valueIn(off.answer))[0]).toBe('best: brighter');
    expect(off.world.engine.asked().filter((text) => text.startsWith('config'))).toEqual([]);
    expect(idsIn(valueIn(other.answer))[0]).toBe('best: brighter');
    expect(valueIn(other.answer).inStates.names).toEqual(['another state']);
  });

  it('is answered and says so when that state came back with no numbers', async () => {
    const { answer } = await outfit({
      ...{ ...ASKED, late: (_, name) => name === 'bannerPlanted = false' },
      ask: { slots: ['Ring 1'], alsoIn: null },
    });

    expect(idsIn(valueIn(answer))[0]).toBe('best: brighter');
    expect(textOf(valueIn(answer))).toContain(
      'The build could not be measured with it down, so no set was held there',
    );
  });

  it('has no other state without the banner', async () => {
    const { answer } = await outfit({ shop: RINGS, ask: { slots: ['Ring 1'], alsoIn: null } });

    expect(valueIn(answer).inStates.names).toEqual([]);
    expect(textOf(valueIn(answer))).not.toContain('planted banner');
  });
});

describe('the movement speed', () => {
  const boots = {
    'armour.boots': {
      slow: { divine: 1, gain: 0.4, speed: -0.1 },
      quick: { divine: 1, gain: 0.2 },
    },
  } as const satisfies Shop;
  const by = [{ stat: 'damage', weight: 1 }];

  it.each([
    ['without `by`', {}],
    ['with it', { by }],
  ])('is kept %s', async (_, more) => {
    const value = valueIn(
      (await outfit({ shop: boots, ask: { slots: ['Boots'], ...more } })).answer,
    );

    expect(idsIn(value)).toEqual(['best: quick']);
    expect(textOf(value)).toMatch(
      /Every set keeps: .*movement speed, EffectiveMovementSpeedMod at least [\d.]+ \(`hold` with a lower `least` for it stands in its place\)/u,
    );
  });

  it('gives way to a floor of the caller for it', async () => {
    const stat = 'EffectiveMovementSpeedMod';
    const hold = [{ stat, least: 0.8 * nowIn(stat) }];

    const value = valueIn((await outfit({ shop: boots, ask: { slots: ['Boots'], hold } })).answer);

    expect(idsIn(value)[0]).toBe('best: slow');
  });
});
