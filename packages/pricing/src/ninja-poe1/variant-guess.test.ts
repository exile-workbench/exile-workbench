// @layer unit. The variant guess (#337, `old: Stash/StashPricer.cs` GuessVariant): the item's own lines elect ONE of the
// lines the unique rules could not tell apart, or nothing. Cases: the agent-ninja-prices.json pools and the old rule's edges.
import { describe, expect, it } from 'vitest';
import { guessVariant } from './variant-guess.ts';

const pool = (...variants: string[]) => variants.map((variant) => ({ variant }));

describe('guessVariant', () => {
  it.each([
    {
      why: 'fixture Belt: the text names one flask count',
      variants: [
        '2 Flasks, Heavy Belt',
        '3 Flasks, Heavy Belt',
        '4 Flasks, Heavy Belt',
        '5 Flasks, Heavy Belt',
      ],
      base: 'Heavy Belt',
      text: ['Leftmost 4 Magic Utility Flasks constantly apply their Flask Effects to you'],
      want: '4 Flasks, Heavy Belt',
    },
    {
      why: 'fixture Offhand: a mutated line, words compared case-insensitively',
      variants: ['No Requirements, Elegant Round Shield', 'Gem Level, Elegant Round Shield'],
      base: 'Elegant Round Shield',
      text: ['Has no Attribute Requirements'],
      want: 'No Requirements, Elegant Round Shield',
    },
    {
      why: 'fixture Boots: a mod-less line is never elected, so the named charge wins',
      variants: [
        'Frenzy, Riveted Boots',
        'Power, Riveted Boots',
        'Riveted Boots',
        'Endurance, Riveted Boots',
      ],
      base: 'Riveted Boots',
      text: ['+24 to Dexterity', 'You have Onslaught while you have at least one Endurance Charge'],
      want: 'Endurance, Riveted Boots',
    },
    {
      why: 'fixture Amulet: no line fits',
      variants: ['Chaos Resist, Onyx Amulet', 'Onyx Amulet'],
      base: 'Onyx Amulet',
      text: ['+118 to all Attributes'],
      want: null,
    },
    {
      why: 'the subset pool: a line that did not match names the winner and more',
      variants: [
        'Int Accuracy, Imperial Claw',
        'Strength, Imperial Claw',
        'Strength, Int Accuracy, Imperial Claw',
      ],
      base: 'Imperial Claw',
      text: ['+20 to Strength'],
      want: null,
    },
    {
      why: 'two lines fit: no coin toss',
      variants: ['Fire, Onyx Amulet', 'Lightning, Onyx Amulet'],
      base: 'Onyx Amulet',
      text: ['Fire and Lightning'],
      want: null,
    },
    {
      why: 'every word of a token must stand in ONE line',
      variants: ['Int Accuracy, Imperial Claw', 'Strength, Imperial Claw'],
      base: 'Imperial Claw',
      text: ['+10 Int', 'Accuracy Rating'],
      want: null,
    },
    {
      why: 'the link token is not mod text',
      variants: ['Despot Axe, 6L', 'Fire, Despot Axe, 6L'],
      base: 'Despot Axe',
      text: ['Adds Fire Damage'],
      want: 'Fire, Despot Axe, 6L',
    },
    {
      why: 'a word ending in punctuation still matches',
      variants: ['Frenzy, Riveted Boots', 'Power, Riveted Boots'],
      base: 'Riveted Boots',
      text: ['gain a Frenzy, then'],
      want: 'Frenzy, Riveted Boots',
    },
    {
      why: 'a pool of one decides nothing',
      variants: ['Fire, Onyx Amulet'],
      base: 'Onyx Amulet',
      text: ['Fire'],
      want: null,
    },
    {
      why: 'blank text decides nothing',
      variants: ['Fire, Onyx Amulet', 'Lightning, Onyx Amulet'],
      base: 'Onyx Amulet',
      text: ['  ', ''],
      want: null,
    },
  ])('$why', ({ variants, base, text, want }) => {
    expect(guessVariant(pool(...variants), base, text)?.variant ?? null).toBe(want);
  });
});
