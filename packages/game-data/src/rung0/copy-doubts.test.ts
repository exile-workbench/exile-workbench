// @layer unit. S23 R37, AC31: a copy of the other game or one that ends early is named, a whole copy of its own game never.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { copyDoubts } from './copy-doubts.ts';

const copy = (file: string): string => readFixture(`packages/game-data/test/fixtures/${file}`);
const WRONG_GAME = 'This looks like a Path of Exile 2 item, so the price may be wrong.';
const CUT = 'The copy of this item ends early, so its price may be wrong: check the item again.';

describe('copyDoubts', () => {
  it('names a copy of the other game, both ways', () => {
    expect(copyDoubts(copy('poe2/tfx/ring-rare.txt'), 'poe1')).toEqual([WRONG_GAME]);
    expect(copyDoubts(copy('poe1/items/11-rare.txt'), 'poe2')).toEqual([
      'This looks like a Path of Exile 1 item, so the price may be wrong.',
    ]);
  });

  it('names a copy that ends inside or right after a heading, or on a section line', () => {
    const boots = copy('poe1/items/11-rare.txt');
    const heading = boots.indexOf('{ Suffix Modifier "of the Magma"');
    expect(copyDoubts(boots.slice(0, heading + 20), 'poe1')).toEqual([CUT]);
    expect(copyDoubts(boots.slice(0, boots.indexOf('+45% to Fire')), 'poe1')).toEqual([CUT]);
    expect(copyDoubts(boots.slice(0, boots.indexOf('{ Prefix')), 'poe1')).toEqual([CUT]);
  });

  it('names a last line cut inside a known one, and not one further up', () => {
    const boots = copy('poe1/items/11-rare.txt');
    const cut = boots.slice(0, boots.indexOf('+45% to Fire') + 10);
    expect(copyDoubts(cut, 'poe1', ['+45% to Fi'])).toEqual([
      'The last line of this copy could not be read, so the copy may be cut short: check the item again.',
    ]);
    expect(copyDoubts(boots, 'poe1', ['+45% to Fire Resistance'])).toEqual([]);
  });

  it.each([
    'poe1/items/01-chaos-orb-stack.txt',
    'poe1/items/05-unid-rare.txt',
    'poe1/items/08-gem.txt',
    'poe1/items/10-captured-beast.txt',
    'poe1/items/11-rare.txt',
    'poe1/items/12-identified-unique.txt',
    'poe1/items/13-normal-base.txt',
    'poe1/items/16-viscera.txt',
    'poe2/tfx/ring-rare.txt',
    'poe2/tfx/amulet-rare.txt',
    'poe2/tfx/body-armour-rare.txt',
    'poe2/tfx/exchange-currency-alchemy.txt',
    'poe2/tfx/uncut-skill-gem.txt',
  ])('a whole copy has none: %s', (file) => {
    expect(copyDoubts(copy(file), file.startsWith('poe1/') ? 'poe1' : 'poe2')).toEqual([]);
  });
});
