// @layer unit. S39 R10: the names of an items table: one entry per kind and name, a unique's bases together, no area and no nameless record.
import { describe, expect, it } from 'vitest';
import { itemNamesOf } from './item-names.ts';

const record = (name: string, namespace: string, more: object = {}) => ({
  name,
  refName: name,
  namespace,
  icon: '',
  ...more,
});

describe('itemNamesOf', () => {
  it('keeps items, uniques, gems and cards with their trade tag, a unique once with all its bases', () => {
    const names = itemNamesOf([
      record('Chaos Orb', 'ITEM', { tradeTag: 'chaos' }),
      record('Ab Aeterno', 'UNIQUE', { unique: { base: 'Grand Cuisses' } }),
      record('Ab Aeterno', 'UNIQUE', { unique: { base: 'Runemastered Grand Cuisses' } }),
      record('Abiding Hex', 'GEM'),
      record('The Doctor', 'DIVINATION_CARD'),
      record('Academy', 'AREA'),
      { refName: 'nameless', namespace: 'UNIQUE', unique: { base: 'Ring' } },
    ]);

    expect(names.map(({ name, kind, tradeTag, bases }) => [name, kind, tradeTag, bases])).toEqual([
      ['Chaos Orb', 'item', 'chaos', []],
      ['Ab Aeterno', 'unique', null, ['Grand Cuisses', 'Runemastered Grand Cuisses']],
      ['Abiding Hex', 'gem', null, []],
      ['The Doctor', 'card', null, []],
    ]);
  });

  it('keeps a gem and a unique of one name apart, and the price name of a name shown otherwise', () => {
    const names = itemNamesOf([
      record('Briarpatch', 'GEM'),
      record('Briarpatch', 'UNIQUE', { unique: { base: 'Wrapped Quarterstaff' } }),
      { ...record('Byrnabas', 'UNIQUE', { unique: { base: 'Wide Belt' } }), refName: 'Brynabas' },
    ]);

    expect(names.map(({ name, refName, kind }) => [name, refName, kind])).toEqual([
      ['Briarpatch', 'Briarpatch', 'gem'],
      ['Briarpatch', 'Briarpatch', 'unique'],
      ['Byrnabas', 'Brynabas', 'unique'],
    ]);
  });

  it('names a gem’s kinds, a meta gem a skill, one name of both once with both', () => {
    const gem = (name: string, category: string) =>
      record(name, 'GEM', { craftable: { category } });
    const names = itemNamesOf([
      gem('Rain of Blades', 'Active Skill Gem'),
      gem('Animus Splinters', 'MetaSkillGem'),
      gem('Runic Infusion', 'Support Skill Gem'),
      gem('Unleash', 'Active Skill Gem'),
      gem('Unleash', 'Support Skill Gem'),
      gem('Unleash', 'Active Skill Gem'),
      record('Adaptive Alloy', 'ITEM', { craftable: { category: 'Currency' } }),
    ]);

    expect(names.map(({ name, gem: kinds }) => [name, kinds])).toEqual([
      ['Rain of Blades', ['skill']],
      ['Animus Splinters', ['skill']],
      ['Runic Infusion', ['support']],
      ['Unleash', ['skill', 'support']],
      ['Adaptive Alloy', undefined],
    ]);
  });

  it('marks a unique whose lines differ from copy to copy, with some fixed lines or with none', () => {
    const names = itemNamesOf([
      record('Prism of Belief', 'UNIQUE', { unique: { base: 'Diamond', fixedStats: [] } }),
      record('Morior Invictus', 'UNIQUE', {
        unique: { base: 'Grand Regalia', fixedStats: ['#% increased Armour'] },
      }),
      record('Headhunter', 'UNIQUE', { unique: { base: 'Heavy Belt' } }),
    ]);

    expect(names.map(({ name, linesVary }) => [name, linesVary])).toEqual([
      ['Prism of Belief', true],
      ['Morior Invictus', true],
      ['Headhunter', undefined],
    ]);
  });
});
