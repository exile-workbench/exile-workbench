// @layer unit. S40 R29 / AC58: the modifier lines of a PoE2 waystone copy, whole, and nothing else of the copy.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { modifierLinesOf } from './waystone-item.ts';

const copied = (name: string): string =>
  readFixture(`packages/game-data/test/fixtures/poe2/tfx/${name}.txt`);

describe('the modifier lines of a waystone', () => {
  it("are the game's own words, each line of a two-line modifier included", () => {
    expect(modifierLinesOf(copied('waystone-rare'))).toEqual([
      'Area has patches of Shocked Ground — Unscalable Value',
      '28(26-30)% increased Monster Damage',
      'Monsters fire 2 additional Projectiles',
      'Monsters have 293(260-300)% increased Critical Hit Chance',
      '+26(26-30)% to Monster Critical Damage Bonus',
    ]);
  });

  it('are read from a copy with Windows line ends, and a corrupted map keeps its enchantment', () => {
    const text = copied('waystone-magic')
      .replaceAll('\r\n', '\n')
      .replace(
        'Item Level: 76\n--------\n',
        'Item Level: 76\n--------\nPlayers in Area are 20% Delirious (enchant)\n--------\n',
      )
      .replace('Can be used', 'Corrupted\n--------\nCan be used');

    expect(modifierLinesOf(text.replaceAll('\n', '\r\n'))).toEqual([
      'Players in Area are 20% Delirious (enchant)',
      '27(26-30)% increased Monster Damage',
      'Monsters fire 2 additional Projectiles',
    ]);
  });

  it("leave out the item's states and its price note", () => {
    const states = ['Unmodifiable', 'Twice Corrupted', 'Fractured Item', 'Note: ~b/o 5 exalted'];
    const text = `${copied('waystone-magic').trimEnd()}\n--------\n${states.join('\n--------\n')}\n`;

    expect(modifierLinesOf(text)).toEqual(modifierLinesOf(copied('waystone-magic')));
  });

  it('start with the effectiveness of the monsters, which stands among the properties', () => {
    expect(modifierLinesOf(copied('waystone-rare-insane-expedition'))).toEqual([
      'Monster Effectiveness: +26% (augmented)',
      'Monsters have 7(5-10)% chance to inflict Bleeding on Hit',
      'Monsters have 59(50-60)% increased Stun Buildup',
      '-4(-4--3)% maximum Player Resistances',
      'Players have 29(29-20)% less Recovery Rate of Life and Energy Shield',
    ]);
  });

  it('are none for a normal one, and unknown for an unidentified one', () => {
    expect(modifierLinesOf(copied('waystone-normal'))).toEqual([]);
    expect(modifierLinesOf(copied('waystone-rare-unidentified'))).toBeNull();
    expect(modifierLinesOf(copied('waystone-rare-unidentified-t1'))).toBeNull();
  });
});
